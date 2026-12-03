/**
 * 検索・集計のスライス (`SearchRepo` の D1 実装)。
 *
 * `d1.ts` 本体から切り出してある。**機能ごとにファイルを分けておくと、
 * 別々の機能を同時に足しても同じファイルを奪い合わない。**
 * この形が並行作業のための約束 (docs/PARALLEL_WORK.md)。
 *
 * 検索の設計そのものは docs/DATA_MODEL.md 「検索」の節を見ること。
 * 要点は 2 つ:
 *   - 字形検索は idx_chars_text (project_id, text) 1 本で引ける
 *   - 語句検索は SQL で候補コマを絞り、照合は domain/phrase.ts で行う
 */

import type { D1Database } from '@cloudflare/workers-types';

import {
  UNVERIFIED_SQL,
  charScore,
  charScoreSql,
  kaoScoreSql,
  normalizeThreshold,
} from '@/domain/confidence';
import { findPhrase } from '@/domain/phrase';
import type {
  BBox,
  MachineVerdict,
  CharShapeHit,
  HitCanvas,
  KaoShapeHit,
  LowConfidenceChar,
  LowConfidenceKao,
  LowConfidenceQuery,
  PhraseHit,
  Provenance,
  SearchRepo,
  ShapeQuery,
} from '../types';

/**
 * 語句検索で読む候補コマ数の上限。
 * 広げるほど遅くなるのに加えて、**D1 は 1 クエリのバインド変数を 100 個までしか
 * 受け付けない** (d1.ts の INSERT_CHUNK の注記と同じ制約)。コマ id を IN 句に
 * 並べるので、ここを 100 近くまで上げると `too many SQL variables` になる。
 */
const PHRASE_CANDIDATE_CANVASES = 50;
/** 候補コマから読む文字行の上限。Worker のメモリに載る範囲に抑える。 */
const PHRASE_MAX_ROWS = 40_000;
/** 候補コマを絞る時に使う字の種類数。長い語で IN 句が膨らむのを防ぐ。 */
const MAX_PHRASE_CODEPOINTS = 8;

/**
 * 並び順。**人が確認したものを先に出す。**
 * `ORDER BY provenance DESC` だと辞書順で rejected が先頭に来てしまう。
 */
const PROVENANCE_RANK = (alias: string): string =>
  `CASE ${alias}.provenance WHEN 'fixed' THEN 0 WHEN 'imported' THEN 1 WHEN 'auto' THEN 2 ELSE 3 END`;

/**
 * 検索の絞り込みを WHERE 句の断片にする。既定は「却下したもの以外すべて」。
 *
 * 承認 (`approved`) は**注記ではなくコマに付く**印なので、注記の出所とは別の条件として
 * `c.status` に掛ける。基準は書き出し (`export?approved=1`) と同じ `status = 'approved'` —
 * 揃えておかないと「検索で見た範囲」と「書き出した範囲」が食い違う。
 * どの呼び出しも `canvases` を `c` で結合しているので、別名は固定でよい。
 */
function filterFor(
  alias: string,
  q: {
    provenance?: Provenance | 'verified' | null;
    sourceId?: string | null;
    approved?: boolean | null;
    machineVerdict?: MachineVerdict | 'none' | null;
    unreviewedOnly?: boolean | null;
  },
): { sql: string; args: unknown[] } {
  const p: { sql: string; args: unknown[] } =
    q.provenance === 'verified'
      ? { sql: ` AND ${alias}.provenance = 'fixed'`, args: [] }
      : q.provenance
        ? { sql: ` AND ${alias}.provenance = ?`, args: [q.provenance] }
        : { sql: ` AND ${alias}.provenance <> 'rejected'`, args: [] };
  const s = q.sourceId ? { sql: `${p.sql} AND c.source_id = ?`, args: [...p.args, q.sourceId] } : p;
  const a = q.approved ? { sql: `${s.sql} AND c.status = 'approved'`, args: s.args } : s;

  // 生成 AI の再検証 (migration 0009)。**判定ではなく材料**なので出所とは独立に掛かる。
  // 'none' = まだ検証していないもの。
  const m = q.machineVerdict
    ? q.machineVerdict === 'none'
      ? { sql: `${a.sql} AND ${alias}.machine_verdict IS NULL`, args: a.args }
      : { sql: `${a.sql} AND ${alias}.machine_verdict = ?`, args: [...a.args, q.machineVerdict] }
    : a;

  // 「人がまだ結論を出していない」。machineVerdict='reject' と重ねると
  // **「機械が違うと言っているのに誰も見ていない」**行列になる = レビューの入口。
  return q.unreviewedOnly
    ? { sql: `${m.sql} AND ${alias}.provenance IN ('auto', 'imported')`, args: m.args }
    : m;
}

/** 上と同じ判定を、SQL の外 (語句検索の照合後) で使う。 */
function provenanceOk(p: Provenance | undefined, filter?: Provenance | 'verified' | null): boolean {
  if (!p) return false;
  if (filter === 'verified') return p === 'fixed';
  if (filter) return p === filter;
  return p !== 'rejected';
}

/** 検索結果の行から、切り出し表示に要る画像の情報を取り出す。 */
const hitCanvas = (r: any): HitCanvas => ({
  canvasId: r.canvas_id,
  canvasLabel: r.canvas_label,
  sourceId: r.source_id,
  imageUrl: r.image_url,
  imageWidth: r.width,
  imageHeight: r.height,
});

export function createSearchRepo(db: D1Database): SearchRepo {
  return {
    /**
     * 文字形検索。idx_chars_text (project_id, text) が効く。
     * Firestore でいちばん苦手だった問い合わせが、ここでは 1 本のインデックスで済む。
     */
    async searchCharShapes(projectId: string, text: string, q: ShapeQuery): Promise<CharShapeHit[]> {
      const f = filterFor('ch', q);
      const { results } = await db
        .prepare(
          `SELECT ch.id AS char_id, ch.canvas_id, ch.x1, ch.y1, ch.x2, ch.y2, ch.text, ch.provenance,
                  ch.reading_order, c.label AS canvas_label, c.source_id, c.image_url, c.width, c.height
             FROM chars ch JOIN canvases c ON c.id = ch.canvas_id
            WHERE ch.project_id = ? AND ch.text = ?${f.sql}
            ORDER BY ${PROVENANCE_RANK('ch')}, ch.det_score DESC
            LIMIT ?`,
        )
        .bind(projectId, text, ...f.args, q.limit)
        .all();
      return (results as any[]).map((r) => ({
        ...hitCanvas(r),
        charId: r.char_id,
        b: [r.x1, r.y1, r.x2, r.y2] as BBox,
        text: r.text,
        provenance: r.provenance,
        readingOrder: r.reading_order,
      }));
    },

    /**
     * 語句検索。
     *
     * SQL でやるのは「語に含まれる字を持つコマ」を絞るところまで。そこから先の照合は
     * 読み順に並べた文字列に対して JS でやる (`findPhrase`)。読み順の自己結合で書くと
     * 欠番 (文字を消した跡) で静かに取りこぼすため。
     *
     * 候補コマを絞る条件は `text IN (語を構成する字)` で、これは idx_chars_text が効く。
     * 1 行に複数文字を入れている場合 (合字など) は、その行が語の途中にしか現れない
     * コマだと候補から漏れうる。実データでは 1 行 1 文字なので実害はない。
     */
    async searchPhrase(projectId: string, phrase: string, q: ShapeQuery): Promise<PhraseHit[]> {
      const cps = [...new Set([...phrase])].slice(0, MAX_PHRASE_CODEPOINTS);
      if (cps.length === 0) return [];

      // 候補コマを絞る段で承認と史料を掛ける。ここで落としたコマは 2 本目の
      // 問い合わせにも出てこないので、照合の後で数え直す必要はない。
      const f = filterFor('ch', { sourceId: q.sourceId, approved: q.approved });
      const { results: cand } = await db
        .prepare(
          `SELECT ch.canvas_id, COUNT(*) AS n
             FROM chars ch JOIN canvases c ON c.id = ch.canvas_id
            WHERE ch.project_id = ? AND ch.text IN (${cps.map(() => '?').join(',')})${f.sql}
            GROUP BY ch.canvas_id ORDER BY n DESC LIMIT ?`,
        )
        .bind(projectId, ...cps, ...f.args, PHRASE_CANDIDATE_CANVASES)
        .all();

      const ids = (cand as any[]).map((r) => r.canvas_id as string);
      if (ids.length === 0) return [];

      const { results: rows } = await db
        .prepare(
          `SELECT ch.id, ch.canvas_id, ch.text, ch.x1, ch.y1, ch.x2, ch.y2, ch.reading_order,
                  ch.provenance, c.label AS canvas_label, c.source_id, c.image_url, c.width, c.height
             FROM chars ch JOIN canvases c ON c.id = ch.canvas_id
            WHERE ch.canvas_id IN (${ids.map(() => '?').join(',')}) AND ch.provenance <> 'rejected'
            ORDER BY ch.canvas_id, ch.reading_order
            LIMIT ?`,
        )
        .bind(...ids, PHRASE_MAX_ROWS)
        .all();

      const byCanvas = new Map<string, any[]>();
      for (const r of rows as any[]) {
        const list = byCanvas.get(r.canvas_id);
        if (list) list.push(r);
        else byCanvas.set(r.canvas_id, [r]);
      }

      const out: PhraseHit[] = [];
      for (const id of ids) {
        const rs = byCanvas.get(id);
        if (!rs) continue;
        const prov = new Map<string, Provenance>(rs.map((r) => [r.id as string, r.provenance]));
        const matches = findPhrase(
          rs.map((r) => ({
            id: r.id,
            text: r.text ?? '',
            b: [r.x1, r.y1, r.x2, r.y2] as BBox,
            readingOrder: r.reading_order,
          })),
          phrase,
        );
        for (const m of matches) {
          // 絞り込みは一致した文字すべてに掛ける。「確認済だけ」で
          // 半分だけ直した語が出てくると、校訂の進み具合を数え違える。
          if (!m.charIds.every((cid) => provenanceOk(prov.get(cid), q.provenance))) continue;
          out.push({ ...hitCanvas(rs[0]), ...m });
          if (out.length >= q.limit) return out;
        }
      }
      return out;
    },

    /** 花押検索。idx_kaos_person (project_id, person) が効く。 */
    async searchKaoShapes(
      projectId: string,
      person: string | null,
      q: ShapeQuery,
    ): Promise<KaoShapeHit[]> {
      const f = filterFor('k', q);
      const { results } = await db
        .prepare(
          `SELECT k.id AS kao_id, k.canvas_id, k.x1, k.y1, k.x2, k.y2, k.person, k.provenance, k.note,
                  k.machine_verdict, k.machine_conf, k.machine_reason, k.machine_by, k.machine_at,
                  c.label AS canvas_label, c.source_id, c.image_url, c.width, c.height
             FROM kaos k JOIN canvases c ON c.id = k.canvas_id
            WHERE k.project_id = ?${person === null ? '' : ' AND k.person = ?'}${f.sql}
            ORDER BY ${PROVENANCE_RANK('k')}, k.det_score DESC
            LIMIT ?`,
        )
        .bind(projectId, ...(person === null ? [] : [person]), ...f.args, q.limit)
        .all();
      return (results as any[]).map((r) => ({
        ...hitCanvas(r),
        kaoId: r.kao_id,
        b: [r.x1, r.y1, r.x2, r.y2] as BBox,
        person: r.person,
        provenance: r.provenance,
        note: r.note,
        machine: r.machine_verdict
          ? {
              verdict: r.machine_verdict,
              conf: r.machine_conf ?? null,
              reason: r.machine_reason ?? null,
              by: r.machine_by ?? null,
              at: r.machine_at ?? null,
            }
          : null,
      }));
    },

    async charInventory(
      projectId: string,
      limit: number,
      q: Omit<ShapeQuery, 'limit'> = {},
    ): Promise<{ text: string; count: number }[]> {
      const f = filterFor('ch', q);
      const { results } = await db
        .prepare(
          `SELECT ch.text, COUNT(*) AS n
             FROM chars ch JOIN canvases c ON c.id = ch.canvas_id
            WHERE ch.project_id = ? AND ch.text <> ''${f.sql}
            GROUP BY ch.text ORDER BY n DESC LIMIT ?`,
        )
        .bind(projectId, ...f.args, limit)
        .all();
      return (results as any[]).map((r) => ({ text: r.text, count: r.n }));
    },

    /**
     * 自信度の低い注記を低い順に返す (docs/CONFIDENCE.md)。
     *
     * **`ShapeQuery` の絞り込みに足すのではなく、別のメソッドにした。** 既存の検索は
     * どれも「何を探すか」(字・語・人物) が起点で、並びは出所順 (`PROVENANCE_RANK`) に
     * 固定されている。こちらの用途「このコマの中の怪しい注記だけを怪しい順に見る」は
     * 探す語を持たず、並びも別なので、同じ入口に相乗りさせると
     * 「q を省いた時だけ意味が変わる検索」になって読めなくなる。
     *
     * 文字と花押を別の配列で返すのは、見る画面が違う (字は読みを直す、花押は人物を当てる)
     * ため。混ぜて 1 本の順にしたい呼び出しは `score` で併合すれば足りる。
     */
    async listLowConfidence(
      projectId: string,
      q: LowConfidenceQuery,
    ): Promise<{ chars: LowConfidenceChar[]; kaos: LowConfidenceKao[] }> {
      const max = normalizeThreshold(q.maxScore);
      // コマ指定と史料指定は重ねられる。どちらも無ければプロジェクト全体。
      const scope = (alias: string): { sql: string; args: unknown[] } => {
        const sql: string[] = [];
        const args: unknown[] = [];
        if (q.canvasId) {
          sql.push(` AND ${alias}.canvas_id = ?`);
          args.push(q.canvasId);
        }
        if (q.sourceId) {
          sql.push(' AND c.source_id = ?');
          args.push(q.sourceId);
        }
        return { sql: sql.join(''), args };
      };

      const chScope = scope('ch');
      const { results: chars } = await db
        .prepare(
          `SELECT ch.id AS char_id, ch.canvas_id, ch.x1, ch.y1, ch.x2, ch.y2, ch.text, ch.provenance,
                  ch.reading_order, ch.det_score, ch.rec_score, ${charScoreSql('ch')} AS score,
                  c.label AS canvas_label, c.source_id, c.image_url, c.width, c.height
             FROM chars ch JOIN canvases c ON c.id = ch.canvas_id
            WHERE ch.project_id = ? AND ${UNVERIFIED_SQL('ch')}
                  AND ${charScoreSql('ch')} <= ?${chScope.sql}
            ORDER BY score, ch.canvas_id, ch.reading_order
            LIMIT ?`,
        )
        .bind(projectId, max, ...chScope.args, q.limit)
        .all();

      const kScope = scope('k');
      const { results: kaos } = await db
        .prepare(
          `SELECT k.id AS kao_id, k.canvas_id, k.x1, k.y1, k.x2, k.y2, k.person, k.provenance, k.note,
                  k.machine_verdict, k.machine_conf, k.machine_reason, k.machine_by, k.machine_at,
                  k.det_score, ${kaoScoreSql('k')} AS score,
                  c.label AS canvas_label, c.source_id, c.image_url, c.width, c.height
             FROM kaos k JOIN canvases c ON c.id = k.canvas_id
            WHERE k.project_id = ? AND ${UNVERIFIED_SQL('k')}
                  AND ${kaoScoreSql('k')} <= ?${kScope.sql}
            ORDER BY score, k.canvas_id
            LIMIT ?`,
        )
        .bind(projectId, max, ...kScope.args, q.limit)
        .all();

      return {
        chars: (chars as any[]).map((r) => ({
          ...hitCanvas(r),
          charId: r.char_id,
          b: [r.x1, r.y1, r.x2, r.y2] as BBox,
          text: r.text,
          provenance: r.provenance,
          readingOrder: r.reading_order,
          // 並べ替えは SQL 側の式 (charScoreSql)、返す値は同じ定義の純関数。
          // 片方だけ直したら並びと値が食い違い、テストがそこで落ちる。
          score: charScore(r.det_score, r.rec_score),
          detScore: r.det_score,
          recScore: r.rec_score ?? null,
        })),
        kaos: (kaos as any[]).map((r) => ({
          ...hitCanvas(r),
          kaoId: r.kao_id,
          b: [r.x1, r.y1, r.x2, r.y2] as BBox,
          person: r.person,
          provenance: r.provenance,
          note: r.note,
          // 「機械が怪しいと言っている」と「機械が違うと言っている」は別の合図なので並べて出す
          machine: r.machine_verdict
            ? {
                verdict: r.machine_verdict,
                conf: r.machine_conf ?? null,
                reason: r.machine_reason ?? null,
                by: r.machine_by ?? null,
                at: r.machine_at ?? null,
              }
            : null,
          score: r.score,
          detScore: r.det_score,
        })),
      };
    },

    async kaosByPerson(
      projectId: string,
      q: Omit<ShapeQuery, 'limit' | 'provenance'> = {},
    ): Promise<{ person: string; count: number }[]> {
      // 一覧なので出所は既定 (却下以外) 固定。史料・承認だけを受ける。
      const f = filterFor('k', q);
      const { results } = await db
        .prepare(
          `SELECT k.person, COUNT(*) AS n
             FROM kaos k JOIN canvases c ON c.id = k.canvas_id
            WHERE k.project_id = ? AND k.person <> ''${f.sql}
            GROUP BY k.person ORDER BY n DESC`,
        )
        .bind(projectId, ...f.args)
        .all();
      return (results as any[]).map((r) => ({ person: r.person, count: r.n }));
    },
  };
}
