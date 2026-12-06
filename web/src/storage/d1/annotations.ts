/**
 * 文字・花押の注記のスライス (`AnnotationsRepo` の D1 実装)。
 *
 * `d1.ts` 本体から切り出してある。**機能ごとにファイルを分けておくと、
 * 別々の機能を同時に足しても同じファイルを奪い合わない**
 * (docs/PARALLEL_WORK.md)。共通の行マッパと小道具は `./shared` にある。
 */

import type { D1Database, D1PreparedStatement } from '@cloudflare/workers-types';

import { mergeCharAttrs, normalizeCharAttrs, sameCharAttrs, serializeCharAttrs } from '@/domain/charAttrs';
import type { CharAttrsPatch } from '@/domain/charAttrs';
import type { FieldDef } from '@/domain/fields';
import type {
  BBox,
  CharAnnotation,
  CharInput,
  InferenceMeta,
  KaoAnnotation,
  KaoInput,
  Provenance,
  AnnotationsRepo,
} from '../types';
import { INSERT_CHUNK, box, chunk, now, score3, toChar, toKao, uid } from './shared';
import { CANVAS_TALLY_SET, canvasTallyStatements } from './kouiTally';

/**
 * その行に残す「モデルが出した読み」(`chars.auto_text`)。
 *
 * 機械が入れた行 (`auto` / `imported`) は、その時点の `text` がそのまま機械の値。
 * 人が手で足した行には機械の出力が存在しないので null にする — 空文字にしてしまうと
 * 「モデルが読みを出さなかった」と区別がつかなくなる (migration 0006)。
 *
 * 呼び出し側が `autoText` を明示した時はそれを優先する。書き出した対をそのまま
 * 再インポートする経路で、対を失わないため。
 */
function autoTextOf(input: CharInput, provenance: Provenance): string | null {
  if (input.autoText !== undefined) return input.autoText;
  return provenance === 'auto' || provenance === 'imported' ? (input.text ?? '') : null;
}

/**
 * その行に残す「モデル/インポート元が出した人物名」(`kaos.auto_person`)。
 *
 * `autoTextOf` と同じ規則を花押に当てたもの (migration 0007)。機械が入れた行の
 * `person` はその時点の機械の値で、人が手で足した行には機械の出力が存在しないので null。
 * 検出器だけを回した場合は '' が入る — 「人物名を出さなかった」と「機械由来ではない」は別物。
 */
function autoPersonOf(input: KaoInput, provenance: Provenance): string | null {
  if (input.autoPerson !== undefined) return input.autoPerson;
  return provenance === 'auto' || provenance === 'imported' ? (input.person ?? '') : null;
}

/**
 * 矩形を動かす UPDATE に足す「動かす前の位置を一度だけ控える」句。
 *
 * - `COALESCE` があるので**二度目以降の移動では書き換わらない** — 最初の値、つまり
 *   モデルが出した位置が残る。ここが対を守る要。
 * - SQLite / D1 は SET の右辺を**更新前の行**で評価するので、同じ文の中で `x1` を読んでよい。
 * - `guard IS NULL` の行 (人が手で足した注記) には残さない。機械の出力が無いのだから、
 *   人が置いた最初の位置を機械の値として記録してしまうと嘘になる。
 *
 * @param guard 機械の出力があるかを表す列。chars は `auto_text`、kaos は `auto_person`。
 *   **規則が 1 つなのを見えるようにするため**、表ごとに書き写さず番人の列だけ差し替える。
 */
const autoBoxKeep = (guard: string) =>
  (['x1', 'y1', 'x2', 'y2'] as const).map(
    (c) => `auto_${c} = COALESCE(auto_${c}, CASE WHEN ${guard} IS NULL THEN NULL ELSE ${c} END)`,
  );

const AUTO_BOX_KEEP = autoBoxKeep('auto_text');
/** 花押も同じ規則 (migration 0007)。番人は auto_person。 */
const KAO_AUTO_BOX_KEEP = autoBoxKeep('auto_person');

/** 並びを保ったままコマごとに分ける。字も領域も無いコマはキーを持たない。 */
function groupByCanvas<T>(rows: any[], convert: (row: any) => T): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const row of rows) {
    const list = out.get(row.canvas_id);
    if (list) list.push(convert(row));
    else out.set(row.canvas_id, [convert(row)]);
  }
  return out;
}

export function createAnnotationsRepo(db: D1Database): AnnotationsRepo {
  /**
   * 注記を入れる時に要るのは所属プロジェクトだけ。コマのスライスの findCanvas を
   * 呼ぶとスライス同士が絡むので、ここでは最小限の 1 列だけを引く。
   */
  async function canvasProjectId(canvasId: string): Promise<string> {
    const r = await db
      .prepare('SELECT project_id FROM canvases WHERE id = ?')
      .bind(canvasId)
      .first<{ project_id: string }>();
    if (!r) throw new Error('canvas not found');
    return r.project_id;
  }

  async function listChars(canvasId: string): Promise<CharAnnotation[]> {
    const { results } = await db
      .prepare('SELECT * FROM chars WHERE canvas_id = ? ORDER BY reading_order')
      .bind(canvasId)
      .all();
    return (results as any[]).map(toChar);
  }

  async function listKaos(canvasId: string): Promise<KaoAnnotation[]> {
    const { results } = await db
      .prepare('SELECT * FROM kaos WHERE canvas_id = ? ORDER BY y1, x1')
      .bind(canvasId)
      .all();
    return (results as any[]).map(toKao);
  }

  /** ページ分のコマの字を 1 回の問い合わせで引く。json_each なのでコマ数がバインド変数の上限に触れない。 */
  async function listCharsByCanvases(canvasIds: string[]): Promise<Map<string, CharAnnotation[]>> {
    if (canvasIds.length === 0) return new Map();
    const { results } = await db
      .prepare(
        'SELECT * FROM chars WHERE canvas_id IN (SELECT value FROM json_each(?)) ORDER BY canvas_id, reading_order',
      )
      .bind(JSON.stringify(canvasIds))
      .all();
    return groupByCanvas(results as any[], toChar);
  }

  async function listKaosByCanvases(canvasIds: string[]): Promise<Map<string, KaoAnnotation[]>> {
    if (canvasIds.length === 0) return new Map();
    const { results } = await db
      .prepare('SELECT * FROM kaos WHERE canvas_id IN (SELECT value FROM json_each(?)) ORDER BY canvas_id, y1, x1')
      .bind(JSON.stringify(canvasIds))
      .all();
    return groupByCanvas(results as any[], toKao);
  }

  async function findChar(id: string): Promise<CharAnnotation | null> {
    const r = await db.prepare('SELECT * FROM chars WHERE id = ?').bind(id).first();
    return r ? toChar(r) : null;
  }

  async function findKao(id: string): Promise<KaoAnnotation | null> {
    const r = await db.prepare('SELECT * FROM kaos WHERE id = ?').bind(id).first();
    return r ? toKao(r) : null;
  }

  /**
   * chars の一括 INSERT。行データは JSON 1 個として渡し `json_each()` で展開する。
   * バインド変数は行数によらず 4 個なので、D1 の 100 個制限に触れない。
   */
  function charInserts(
    canvasId: string,
    projectId: string,
    chars: CharInput[],
    userId: string,
    t: string,
  ): D1PreparedStatement[] {
    return chunk(chars, INSERT_CHUNK).map((group) => {
      const rows = group.map((c) => {
        const b = box(c.b);
        const p = c.provenance ?? 'auto';
        return {
          id: uid(),
          x1: b[0],
          y1: b[1],
          x2: b[2],
          y2: b[3],
          t: c.text ?? '',
          s: score3(c.detScore ?? 1),
          r: c.recScore == null ? null : score3(c.recScore),
          o: c.readingOrder ?? 0,
          p,
          // 入れた時点で機械の値を確定させる。後から人が直しても、ここは動かない。
          at: autoTextOf(c, p),
          // 1 字ごとの項目 (migration 0021)。無ければ null (行に何も書かない)。
          a: serializeCharAttrs(normalizeCharAttrs(c.attrs, [])),
        };
      });
      return db
        .prepare(
          `INSERT INTO chars (id, canvas_id, project_id, x1, y1, x2, y2, text, det_score, rec_score,
                              reading_order, provenance, auto_text, attrs, updated_by, updated_at)
           SELECT json_extract(value, '$.id'), ?2, ?3,
                  json_extract(value, '$.x1'), json_extract(value, '$.y1'),
                  json_extract(value, '$.x2'), json_extract(value, '$.y2'),
                  json_extract(value, '$.t'),  json_extract(value, '$.s'),
                  json_extract(value, '$.r'),  json_extract(value, '$.o'),
                  json_extract(value, '$.p'),  json_extract(value, '$.at'),
                  json_extract(value, '$.a'), ?4, ?5
             FROM json_each(?1)`,
        )
        .bind(JSON.stringify(rows), canvasId, projectId, userId, t);
    });
  }

  /** kaos の一括 INSERT。charInserts と同じ理由で JSON 展開にする。 */
  function kaoInserts(
    canvasId: string,
    projectId: string,
    kaos: KaoInput[],
    userId: string,
    t: string,
  ): D1PreparedStatement[] {
    return chunk(kaos, INSERT_CHUNK).map((group) => {
      const rows = group.map((k) => {
        const b = box(k.b);
        const p = k.provenance ?? 'auto';
        return {
          id: uid(),
          x1: b[0],
          y1: b[1],
          x2: b[2],
          y2: b[3],
          person: k.person ?? '',
          pid: k.personId ?? null,
          s: score3(k.detScore ?? 1),
          p,
          nt: k.note ?? null,
          // 入れた時点で機械の値を確定させる。後から人が直しても、ここは動かない。
          ap: autoPersonOf(k, p),
          // 生成 AI の再検証 (migration 0009)。**判定ではなく材料**なので provenance は動かさない。
          mv: k.machine?.verdict ?? null,
          mc: k.machine?.conf ?? null,
          mr: k.machine?.reason ?? null,
          mb: k.machine?.by ?? null,
          mt: k.machine?.at ?? null,
          // 領域ごとの項目 (migration 0026)。無ければ null (行に何も書かない)。
          a: serializeCharAttrs(normalizeCharAttrs(k.attrs, [])),
        };
      });
      return db
        .prepare(
          `INSERT INTO kaos (id, canvas_id, project_id, x1, y1, x2, y2, person, person_id, det_score,
                             provenance, note, auto_person, updated_by, updated_at,
                             machine_verdict, machine_conf, machine_reason, machine_by, machine_at, attrs)
           SELECT json_extract(value, '$.id'),     ?2, ?3,
                  json_extract(value, '$.x1'),     json_extract(value, '$.y1'),
                  json_extract(value, '$.x2'),     json_extract(value, '$.y2'),
                  json_extract(value, '$.person'), json_extract(value, '$.pid'),
                  json_extract(value, '$.s'),      json_extract(value, '$.p'),
                  json_extract(value, '$.nt'),     json_extract(value, '$.ap'), ?4, ?5,
                  json_extract(value, '$.mv'),     json_extract(value, '$.mc'),
                  json_extract(value, '$.mr'),     json_extract(value, '$.mb'),
                  json_extract(value, '$.mt'),     json_extract(value, '$.a')
             FROM json_each(?1)`,
        )
        .bind(JSON.stringify(rows), canvasId, projectId, userId, t);
    });
  }

  /**
   * 注記が変わった時に、コマ側を追随させる。**注記を書く経路は全部ここを通る**ので、
   * 「コマの状態は注記の状態に遅れない」をここ 1 か所で守れる。
   *
   * ## 段階を戻す (docs/TODO.md「承認後の編集」)
   *
   *   - `untouched` → `in_progress`  … 1 件でも注記が入れば作業中。
   *     **Only for human edits (`by: 'human'`).** Machine writes (re-inference, bulk
   *     import, clearing machine chars) leave `untouched` as is: "in progress" means a
   *     person has started on the page. Before 2026-11-16 machine writes also moved
   *     pages to `in_progress`, so after a bulk run every page showed 作業中.
   *   - `approved` → `in_progress` … **編集したら承認が外れる**
   *   - `needs_review` はそのまま … **編集しても確認の依頼は取り下げない** (2026-09-28)。
   *     以前は取り下げていたが、依頼した本人が直後に 1 か所直しただけで依頼が消え、
   *     しかも画面にそれが出ないので、依頼したはずの写真が確認待ちに出なかった
   *     (本番の 0097-03、依頼から 43 秒後の本人の編集で消えた)。依頼は「見てほしい」
   *     という申告で、中身の時点に結びつくのは承認のほうだけ
   *
   * ロックにしなかったのは、行き止まりを作らないため（プルリクエストと同じ考え方）。
   * 承認済みのコマを直せなくすると、間違いに気づいた人が手を出せない。
   * 一方で承認を残したままにすると、**承認が「いつの中身に対する承認か」分からなくなる**。
   * 承認の意味は「レビュアがその時点の中身に目を通した」なので、中身が変われば外す。
   *
   * `reviewed_by` / `reviewed_at` も一緒に落とす。承認印だけ残ると
   * 「誰も見ていない中身に承認者名がついている」状態になる。
   *
   * SQLite / D1 は SET の右辺を**更新前の行**で評価するので、後続の CASE でも
   * 元の `status` が読める（`auto_x1` の COALESCE と同じ性質）。
   *
   * **`activity` はここでは書かない。** 履歴を書くのは API ルートだけという分担に
   * しているため（docs/TODO.md H）。段階が戻ったことは `canvases.status` に出る。
   */
  function countStatements(
    canvasId: string,
    t: string,
    userId: string,
    by: 'human' | 'machine' = 'human',
  ): D1PreparedStatement[] {
    // Machine writes still drop an approval (the content changed), but never start work.
    const fromStatuses = by === 'human' ? "'untouched', 'approved'" : "'approved'";
    return [
      db
        .prepare(
          `UPDATE canvases SET
             n_chars = (SELECT COUNT(*) FROM chars WHERE canvas_id = ?),
             n_kaos  = (SELECT COUNT(*) FROM kaos  WHERE canvas_id = ?),${CANVAS_TALLY_SET},
             status = CASE WHEN status IN (${fromStatuses})
                           THEN 'in_progress' ELSE status END,
             reviewed_by = CASE WHEN status = 'approved' THEN NULL ELSE reviewed_by END,
             reviewed_at = CASE WHEN status = 'approved' THEN NULL ELSE reviewed_at END,
             revision = revision + 1, updated_at = ?, updated_by = ?
           WHERE id = ?`,
        )
        .bind(canvasId, canvasId, canvasId, canvasId, t, userId, canvasId),
      // 校異の進み具合 (migrations/0030)。上の文と同じく、このコマの行だけを数え直す。
      ...canvasTallyStatements(db, canvasId),
    ];
  }

  async function replaceMachineChars(
    canvasId: string,
    chars: CharInput[],
    meta: InferenceMeta,
    userId: string,
  ): Promise<{ inserted: number; kept: number }> {
    const projectId = await canvasProjectId(canvasId);
    const t = now();

    const keptRow = await db
      .prepare(`SELECT COUNT(*) AS n FROM chars WHERE canvas_id = ? AND provenance IN ('fixed','rejected')`)
      .bind(canvasId)
      .first<{ n: number }>();

    await db.batch([
      // 人手で検証済みのものは残す。再推論で校訂結果を消さないため。
      db
        .prepare(`DELETE FROM chars WHERE canvas_id = ? AND provenance NOT IN ('fixed','rejected')`)
        .bind(canvasId),
      ...charInserts(canvasId, projectId, chars, userId, t),
      db
        .prepare(
          // 段階の追随は countStatements がまとめて見る (同じ batch の後ろに入る)。
          `UPDATE canvases SET detector = ?, recognizer = ?, infer_method = ?, inferred_at = ?, inferred_by = ?
             WHERE id = ?`,
        )
        .bind(meta.detector, meta.recognizer, meta.method, t, userId, canvasId),
      ...countStatements(canvasId, t, userId, 'machine'),
    ]);
    return { inserted: chars.length, kept: keptRow?.n ?? 0 };
  }

  async function clearMachineChars(
    canvasId: string,
    userId: string,
  ): Promise<{ deleted: number; kept: number }> {
    const t = now();
    const counts = await db
      .prepare(
        `SELECT SUM(provenance IN ('fixed','rejected')) AS kept,
                SUM(provenance NOT IN ('fixed','rejected')) AS deleted
           FROM chars WHERE canvas_id = ?`,
      )
      .bind(canvasId)
      .first<{ kept: number | null; deleted: number | null }>();
    await db.batch([
      db
        .prepare(`DELETE FROM chars WHERE canvas_id = ? AND provenance NOT IN ('fixed','rejected')`)
        .bind(canvasId),
      ...countStatements(canvasId, t, userId, 'machine'),
    ]);
    return { deleted: counts?.deleted ?? 0, kept: counts?.kept ?? 0 };
  }

  async function replaceMachineKaos(
    canvasId: string,
    kaos: KaoInput[],
    userId: string,
  ): Promise<{ inserted: number; kept: number }> {
    const projectId = await canvasProjectId(canvasId);
    const t = now();

    const keptRow = await db
      .prepare(`SELECT COUNT(*) AS n FROM kaos WHERE canvas_id = ? AND provenance IN ('fixed','rejected')`)
      .bind(canvasId)
      .first<{ n: number }>();

    await db.batch([
      // 人手で検証済みのものは残す。とくに rejected (草名・影字) は
      // 再学習のハードネガティブなので、再検出のたびに消してはいけない。
      db
        .prepare(`DELETE FROM kaos WHERE canvas_id = ? AND provenance NOT IN ('fixed','rejected')`)
        .bind(canvasId),
      ...kaoInserts(canvasId, projectId, kaos, userId, t),
      // 段階の追随は countStatements が見る。
      ...countStatements(canvasId, t, userId, 'machine'),
    ]);
    return { inserted: kaos.length, kept: keptRow?.n ?? 0 };
  }

  async function bulkInsertAnnotations(
    canvasId: string,
    chars: CharInput[],
    kaos: KaoInput[],
    userId: string,
  ): Promise<{ chars: number; kaos: number; kept: number }> {
    const projectId = await canvasProjectId(canvasId);
    const t = now();

    const keptRow = await db
      .prepare(
        `SELECT (SELECT COUNT(*) FROM chars WHERE canvas_id = ?1 AND provenance IN ('fixed','rejected'))
              + (SELECT COUNT(*) FROM kaos  WHERE canvas_id = ?1 AND provenance IN ('fixed','rejected')) AS n`,
      )
      .bind(canvasId)
      .first<{ n: number }>();

    await db.batch([
      db
        .prepare(`DELETE FROM chars WHERE canvas_id = ? AND provenance NOT IN ('fixed','rejected')`)
        .bind(canvasId),
      db
        .prepare(`DELETE FROM kaos WHERE canvas_id = ? AND provenance NOT IN ('fixed','rejected')`)
        .bind(canvasId),
      ...charInserts(canvasId, projectId, chars, userId, t),
      ...kaoInserts(canvasId, projectId, kaos, userId, t),
      ...countStatements(canvasId, t, userId, 'machine'),
    ]);
    return { chars: chars.length, kaos: kaos.length, kept: keptRow?.n ?? 0 };
  }

  async function addChar(canvasId: string, input: CharInput, userId: string): Promise<CharAnnotation> {
    const projectId = await canvasProjectId(canvasId);
    const id = uid();
    const t = now();
    const b = box(input.b);
    // 既定は fixed (人が手で足した)。その場合 auto_text は null — 機械の出力が存在しないため。
    const p = input.provenance ?? 'fixed';
    // 取り消し (C1) が消した文字を元の姿で戻す時だけ、動かす前の位置を明示して渡す。
    // 通常の手描き追加では input.autoB は無いので null のまま (COALESCE の出番は無い —
    // 単発挿入なので「二度目以降は動かさない」規則を気にする必要がない)。
    const ab = input.autoB ? box(input.autoB) : null;
    await db.batch([
      db
        .prepare(
          `INSERT INTO chars (id, canvas_id, project_id, x1, y1, x2, y2, text, det_score, rec_score,
                              reading_order, provenance, auto_text, auto_x1, auto_y1, auto_x2, auto_y2,
                              attrs, updated_by, updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        )
        .bind(
          id,
          canvasId,
          projectId,
          b[0],
          b[1],
          b[2],
          b[3],
          input.text ?? '',
          score3(input.detScore ?? 1),
          input.recScore == null ? null : score3(input.recScore),
          input.readingOrder ?? 0,
          p,
          autoTextOf(input, p),
          ab ? ab[0] : null,
          ab ? ab[1] : null,
          ab ? ab[2] : null,
          ab ? ab[3] : null,
          // 取り消しが消した字を戻す時に、項目の値も一緒に戻す (migration 0021)。
          serializeCharAttrs(normalizeCharAttrs(input.attrs, [])),
          userId,
          t,
        ),
      ...countStatements(canvasId, t, userId),
    ]);
    return (await db.prepare('SELECT * FROM chars WHERE id = ?').bind(id).first().then(toChar))!;
  }

  async function updateCharAttrs(
    canvasId: string,
    ids: string[],
    patch: CharAttrsPatch,
    charFields: readonly FieldDef[],
    userId: string,
  ): Promise<{ changed: { before: CharAnnotation; after: CharAnnotation }[] } | null> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return { changed: [] };
    // ID の数ぶんバインド変数を使うと 100 個の上限に触れるので、JSON 1 個で渡して json_each で展開する。
    const { results } = await db
      .prepare(
        `SELECT * FROM chars WHERE canvas_id = ?1 AND id IN (SELECT value FROM json_each(?2))`,
      )
      .bind(canvasId, JSON.stringify(unique))
      .all();
    // 別のコマの字が混ざっていたら (または存在しなければ) 何も書かない。
    if (results.length !== unique.length) return null;

    // 読んで、JS で重ねて、変わる字にだけ書く。同時に別の人が同じ字の別の項目を直すと
    // 後勝ちで片方が消えうるが、1 字の項目は同じ人が順に入れるのがふつうなので受け入れる。
    const t = now();
    const changed: { before: CharAnnotation; after: CharAnnotation }[] = [];
    const rows: { id: string; a: string | null }[] = [];
    for (const r of results as any[]) {
      const before = toChar(r);
      const next = mergeCharAttrs(before.attrs, patch, charFields);
      if (sameCharAttrs(before.attrs, next)) continue;
      changed.push({ before, after: { ...before, attrs: next } });
      rows.push({ id: before.id, a: serializeCharAttrs(next) });
    }
    if (changed.length === 0) return { changed };

    // 1 文で全部書く (字ごとに UPDATE を並べると、1 回の呼び出しで使える文の数を食う)。
    // **provenance は動かさない**: 区分や語彙を付けても読みを確かめたことにはならず、
    // fixed は再学習の正例の印だから。
    // **updated_by / updated_at も動かさない**: 校異の「確かめた行」は、確かめた人と日を
    // この 2 列から数える (kouiTally.ts)。項目を書いた人に付け替えると、他の人の確認が
    // 書いた人の分になり、日付も書いた日に移る。誰が項目を書いたかは activity (char.attrs) に残る。
    //
    // コマ側は countStatements を通さない。あれは承認済みを作業中へ戻すが、
    // 項目の入力は「読みの確認」の中身を変えないので承認は外さない。
    // 一方 revision は updateChar と同じく進める: 編集画面は自分の操作のたびに
    // 手元の revision も +1 しているので (bumpRevision)、自分の分は「他の人の変更」と
    // 誤検知されず、別の人が開いている画面には「変更あり」が出る。
    await db.batch([
      db
        .prepare(
          `WITH v AS (SELECT json_extract(value, '$.id') AS id, json_extract(value, '$.a') AS a
                        FROM json_each(?1))
           UPDATE chars SET attrs = (SELECT a FROM v WHERE v.id = chars.id)
            WHERE canvas_id = ?2 AND id IN (SELECT id FROM v)`,
        )
        .bind(JSON.stringify(rows), canvasId),
      db
        .prepare('UPDATE canvases SET revision = revision + 1, updated_at = ?, updated_by = ? WHERE id = ?')
        .bind(t, userId, canvasId),
    ]);
    return { changed };
  }

  /** `updateCharAttrs` の領域版（kaos.attrs, migration 0026）。規則は同じ。 */
  async function updateKaoAttrs(
    canvasId: string,
    ids: string[],
    patch: CharAttrsPatch,
    regionFields: readonly FieldDef[],
    userId: string,
  ): Promise<{ changed: { before: KaoAnnotation; after: KaoAnnotation }[] } | null> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return { changed: [] };
    const { results } = await db
      .prepare(`SELECT * FROM kaos WHERE canvas_id = ?1 AND id IN (SELECT value FROM json_each(?2))`)
      .bind(canvasId, JSON.stringify(unique))
      .all();
    if (results.length !== unique.length) return null;

    const t = now();
    const changed: { before: KaoAnnotation; after: KaoAnnotation }[] = [];
    const rows: { id: string; a: string | null }[] = [];
    for (const r of results as any[]) {
      const before = toKao(r);
      const next = mergeCharAttrs(before.attrs, patch, regionFields);
      if (sameCharAttrs(before.attrs, next)) continue;
      changed.push({ before, after: { ...before, attrs: next, updatedBy: userId, updatedAt: t } });
      rows.push({ id: before.id, a: serializeCharAttrs(next) });
    }
    if (changed.length === 0) return { changed };

    // provenance とコマの承認は動かさない（項目の入力は、枠や人物名の確認の中身を変えないため）。
    // revision は進める（他の人の画面に「変更あり」を出す）。
    await db.batch([
      db
        .prepare(
          `WITH v AS (SELECT json_extract(value, '$.id') AS id, json_extract(value, '$.a') AS a
                        FROM json_each(?1))
           UPDATE kaos SET attrs = (SELECT a FROM v WHERE v.id = kaos.id),
                           updated_by = ?2, updated_at = ?3
            WHERE canvas_id = ?4 AND id IN (SELECT id FROM v)`,
        )
        .bind(JSON.stringify(rows), userId, t, canvasId),
      db
        .prepare('UPDATE canvases SET revision = revision + 1, updated_at = ?, updated_by = ? WHERE id = ?')
        .bind(t, userId, canvasId),
    ]);
    return { changed };
  }

  async function updateChar(
    id: string,
    patch: { b?: BBox; text?: string; shownText?: string | null; provenance?: Provenance },
    userId: string,
  ): Promise<CharAnnotation | null> {
    const before = await db.prepare('SELECT * FROM chars WHERE id = ?').bind(id).first();
    if (!before) return null;
    const cols: string[] = [];
    const vals: unknown[] = [];
    if (patch.b) {
      const b = box(patch.b);
      cols.push('x1 = ?', 'y1 = ?', 'x2 = ?', 'y2 = ?');
      vals.push(b[0], b[1], b[2], b[3]);
      // 矩形を動かしたら認識スコアは意味を失う
      cols.push('rec_score = NULL');
      // 動かす前 = モデルが出した位置を控える (最初の 1 回だけ)
      cols.push(...AUTO_BOX_KEEP);
    }
    if (patch.text !== undefined) {
      cols.push('text = ?');
      vals.push(patch.text);
    }
    if (patch.shownText !== undefined) {
      cols.push('shown_text = ?');
      vals.push(patch.shownText);
    }
    // **auto_text はここで絶対に触らない。** 人が「侯」→「候」と直しても
    // モデルが出した「侯」を残すのがこの列の存在理由で、上書きした瞬間に
    // 再学習でいちばん効く「誤り → 正解」の対が失われる (migration 0006)。
    cols.push('provenance = ?', 'updated_by = ?', 'updated_at = ?');
    vals.push(patch.provenance ?? 'fixed', userId, now());
    vals.push(id);

    const t = now();
    await db.batch([
      db.prepare(`UPDATE chars SET ${cols.join(', ')} WHERE id = ?`).bind(...vals),
      ...countStatements((before as any).canvas_id, t, userId),
    ]);
    const after = await db.prepare('SELECT * FROM chars WHERE id = ?').bind(id).first();
    return after ? toChar(after) : null;
  }

  async function deleteChar(id: string): Promise<CharAnnotation | null> {
    const row = await db.prepare('SELECT * FROM chars WHERE id = ?').bind(id).first();
    if (!row) return null;
    const before = toChar(row);
    const t = now();
    await db.batch([
      db.prepare('DELETE FROM chars WHERE id = ?').bind(id),
      ...countStatements(before.canvasId, t, before.updatedBy ?? ''),
    ]);
    return before;
  }

  async function addKao(canvasId: string, input: KaoInput, userId: string): Promise<KaoAnnotation> {
    const projectId = await canvasProjectId(canvasId);
    const id = uid();
    const t = now();
    const b = box(input.b);
    // 既定は fixed (人が手で足した)。その場合 auto_person は null — 機械の出力が存在しないため。
    const p = input.provenance ?? 'fixed';
    // chars.addChar と同じ理由。取り消し (C1) の復元でだけ明示される。
    const ab = input.autoB ? box(input.autoB) : null;
    await db.batch([
      db
        .prepare(
          `INSERT INTO kaos (id, canvas_id, project_id, x1, y1, x2, y2, person, person_id, det_score,
                             provenance, note, auto_person, auto_x1, auto_y1, auto_x2, auto_y2,
                             updated_by, updated_at,
                             machine_verdict, machine_conf, machine_reason, machine_by, machine_at, attrs)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        )
        .bind(
          id,
          canvasId,
          projectId,
          b[0],
          b[1],
          b[2],
          b[3],
          input.person ?? '',
          input.personId ?? null,
          score3(input.detScore ?? 1),
          p,
          input.note ?? null,
          autoPersonOf(input, p),
          ab ? ab[0] : null,
          ab ? ab[1] : null,
          ab ? ab[2] : null,
          ab ? ab[3] : null,
          userId,
          t,
          input.machine?.verdict ?? null,
          input.machine?.conf ?? null,
          input.machine?.reason ?? null,
          input.machine?.by ?? null,
          input.machine?.at ?? null,
          serializeCharAttrs(normalizeCharAttrs(input.attrs, [])),
        ),
      ...countStatements(canvasId, t, userId),
    ]);
    return (await db.prepare('SELECT * FROM kaos WHERE id = ?').bind(id).first().then(toKao))!;
  }

  async function updateKao(
    id: string,
    patch: {
      b?: BBox;
      person?: string;
      personId?: string | null;
      provenance?: Provenance;
      note?: string | null;
    },
    userId: string,
  ): Promise<KaoAnnotation | null> {
    const before = await db.prepare('SELECT * FROM kaos WHERE id = ?').bind(id).first();
    if (!before) return null;
    const cols: string[] = [];
    const vals: unknown[] = [];
    if (patch.b) {
      const b = box(patch.b);
      cols.push('x1 = ?', 'y1 = ?', 'x2 = ?', 'y2 = ?');
      vals.push(b[0], b[1], b[2], b[3]);
      // 動かす前 = モデルが出した位置を控える (最初の 1 回だけ)
      cols.push(...KAO_AUTO_BOX_KEEP);
    }
    if (patch.person !== undefined) {
      cols.push('person = ?');
      vals.push(patch.person);
    }
    if (patch.personId !== undefined) {
      cols.push('person_id = ?');
      vals.push(patch.personId);
    }
    if (patch.note !== undefined) {
      cols.push('note = ?');
      vals.push(patch.note);
    }
    // **auto_person はここで絶対に触らない。** 人が人物名を直しても、モデルが出した
    // 名前を残すのがこの列の存在理由で、上書きした瞬間に対が失われる (migration 0007)。
    // **却下 (provenance = 'rejected') の時も同じ。** 草名・影字はハードネガティブとして
    // 残す設計なので、「モデルが誰の花押だと言って、人が違うと判定したか」まで残す。
    //
    // **machine_* も同じく触らない** (migration 0009)。生成 AI が何と言ったかは、
    // 人がそれに従ったか逆らったかを後から測るための記録。人の判断で上書きすると
    // 「AI は否定したが人は花押と確定した」という**いちばん価値のある食い違い**が消える。
    cols.push('provenance = ?', 'updated_by = ?', 'updated_at = ?');
    vals.push(patch.provenance ?? 'fixed', userId, now());
    vals.push(id);

    const t = now();
    await db.batch([
      db.prepare(`UPDATE kaos SET ${cols.join(', ')} WHERE id = ?`).bind(...vals),
      ...countStatements((before as any).canvas_id, t, userId),
    ]);
    const after = await db.prepare('SELECT * FROM kaos WHERE id = ?').bind(id).first();
    return after ? toKao(after) : null;
  }

  async function deleteKao(id: string): Promise<KaoAnnotation | null> {
    const row = await db.prepare('SELECT * FROM kaos WHERE id = ?').bind(id).first();
    if (!row) return null;
    const before = toKao(row);
    const t = now();
    await db.batch([
      db.prepare('DELETE FROM kaos WHERE id = ?').bind(id),
      ...countStatements(before.canvasId, t, before.updatedBy ?? ''),
    ]);
    return before;
  }

  return { listChars, listKaos, listCharsByCanvases, listKaosByCanvases, findChar, findKao, replaceMachineChars, clearMachineChars, replaceMachineKaos, bulkInsertAnnotations, addChar, updateChar, updateCharAttrs, updateKaoAttrs, deleteChar, addKao, updateKao, deleteKao };
}
