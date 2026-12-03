/**
 * レビューと履歴のスライス (docs/COLLABORATION.md §1・§2)。
 *
 * ここに置くのは **履歴の読み出しと承認** だけ。履歴の書き込み (`logActivity`) は
 * あらゆる操作から呼ばれるので中核 (d1.ts) に残してある。移すと結局 d1.ts 本体を
 * 触ることになり、スライスに割った意味が無くなるため。
 *
 * activity は追記のみ (UPDATE / DELETE をしない) なので、`id` の降順が
 * そのまま時系列の逆順になる。ページングにカーソル (before) を使えるのはこの性質のおかげ。
 */

import type { D1Database } from '@cloudflare/workers-types';

import {
  UNVERIFIED_SQL,
  charScoreSql,
  kaoScoreSql,
  normalizeThreshold,
} from '@/domain/confidence';

import type {
  ActivityEntry,
  ActivityKind,
  ActivityPage,
  Canvas,
  CanvasStatus,
  Contribution,
  RecentWork,
  ReviewQueueItem,
  ReviewQueueOrder,
  ReviewQueueQuery,
  ReviewRepo,
} from '../types';
import { publicNameSql } from './shared';

const now = (): string => new Date().toISOString();

const toEntry = (r: any): ActivityEntry => ({
  id: r.id,
  projectId: r.project_id,
  canvasId: r.canvas_id,
  userId: r.user_id,
  userName: r.user_name ?? '',
  kind: r.kind,
  refId: r.ref_id,
  before: r.before_json ? JSON.parse(r.before_json) : null,
  after: r.after_json ? JSON.parse(r.after_json) : null,
  at: r.at,
  canvasLabel: r.canvas_label ?? null,
});

const toCanvas = (r: any): Canvas => ({
  id: r.id,
  projectId: r.project_id,
  sourceId: r.source_id,
  label: r.label,
  sortOrder: r.sort_order,
  imageUrl: r.image_url,
  thumbUrl: r.thumb_url,
  thumbData: r.thumb_data,
  iiifCanvasId: r.iiif_canvas_id,
  width: r.width,
  height: r.height,
  iiifWidth: r.iiif_width ?? null,
  iiifHeight: r.iiif_height ?? null,
  sha256: r.sha256,
  status: r.status,
  nChars: r.n_chars,
  nKaos: r.n_kaos,
  detector: r.detector,
  recognizer: r.recognizer,
  inferMethod: r.infer_method,
  inferredAt: r.inferred_at,
  reviewedBy: r.reviewed_by ?? null,
  reviewedAt: r.reviewed_at ?? null,
  revision: r.revision,
  updatedAt: r.updated_at,
  updatedBy: r.updated_by,
});

/**
 * 貢献の重み付け (§3.2)。**ここがこの仕組みの肝なので、数え方を明示する。**
 *
 * `rejected` を作る操作 (kao.reject) を、直す操作と**同じ列で数えない**のは、
 * 表示側で「却下も同じだけ評価する」ことを忘れないようにするため。
 * ハードネガティブは学習データの片翼だが、普通のポイント設計だと
 * 「これは違う」と言う行為は無報酬になり、誰もやらなくなる。
 */
const EDIT_KINDS = new Set(['char.add', 'char.edit', 'char.move', 'kao.add', 'kao.edit']);
const REJECT_KINDS = new Set(['kao.reject']);
const REVIEW_KINDS = new Set(['canvas.approve', 'canvas.unapprove']);

/**
 * コマ 1 枚の「怪しさ」をどう出すか (docs/CONFIDENCE.md)。
 *
 * 採ったのは **「閾値以下の未確認注記の件数」を第 1 キー、「未確認注記の最低スコア」を
 * 第 2 キー**にする形。理由は消去法で、
 *
 *   - **平均は使えない。** 200 字のうち 3 字だけ危ういコマは平均がほとんど動かず、
 *     後ろに沈む。だがそのコマには確かめるべき 3 字がある。外れ値に弱いのではなく、
 *     **外れ値こそが見たいもの**なのに希釈されるのが致命的
 *   - **最低スコアだけでも足りない。** 1 件だけ低いコマと 100 件低いコマが同じ順位になり、
 *     どれだけ手間がかかるかが分からない。実データでは低いスコアの注記が
 *     どのコマにも 1 個はあるので、最低値はすぐ飽和して順位が付かなくなる
 *   - **件数は「このコマに確認作業が何件あるか」に直結する。** そして
 *     「低いほど誤りが多い」という単調性 (実データで唯一保証されている性質) だけに
 *     寄りかかっている。較正 (スコア = 正解確率) は仮定していない
 *
 * 件数が同じなら最低スコアの低い方を先に、それも同じなら古い申告から。
 * `COALESCE(min_score, 1.0)` は「未確認注記が 1 件も無い = 疑うものが無い」を
 * いちばん自信がある扱いにするため (NULL は SQLite の ASC で先頭に来てしまう)。
 *
 * 件数はコマの大きさに引きずられる (文字数の多いコマほど増える)。これは意図した挙動で、
 * 待ち行列は「誤りの多いコマ」ではなく「**確認の手間が多いコマ**」を前に出したいため。
 * 密度で見たい場合は `lowConfidence / nChars` を呼び出し側で割れば足りる
 * (どちらが要るか決まっていないので、こちらでは割らない)。
 */
const QUEUE_ORDER: Record<ReviewQueueOrder, string> = {
  // 先入れ先出し。**既定はこれのまま**で、いきなり運用を変えない。
  updated_at: 'c.updated_at',
  confidence: 'n_low DESC, COALESCE(min_score, 1.0), c.updated_at',
};

export function createReviewRepo(db: D1Database): ReviewRepo {
  /**
   * 承認待ちのコマを、並び順を選んで返す。
   *
   * 文字と花押を `UNION ALL` で 1 本にしてから数えているのは、確認の手間が
   * どちらでも同じ 1 件だから。コマあたりの集計を副問い合わせで先に作って
   * `LEFT JOIN` するので、注記が 1 件も無いコマも落ちない。
   */
  async function reviewQueue(projectId: string, q: ReviewQueueQuery): Promise<ReviewQueueItem[]> {
    // 並び順は SQL に文字列で埋まるので、必ず既知の値に落としてから使う。
    const orderBy = QUEUE_ORDER[q.order as ReviewQueueOrder] ?? QUEUE_ORDER.updated_at;
    const threshold = normalizeThreshold(q.threshold);

    const { results } = await db
      .prepare(
        `SELECT c.*, COALESCE(s.n_low, 0) AS n_low, s.min_score, COALESCE(v.n_verified, 0) AS n_verified
           FROM canvases c
           LEFT JOIN (
                SELECT canvas_id,
                       SUM(CASE WHEN score <= ? THEN 1 ELSE 0 END) AS n_low,
                       MIN(score) AS min_score
                  FROM (SELECT ch.canvas_id, ${charScoreSql('ch')} AS score
                          FROM chars ch
                         WHERE ch.project_id = ? AND ${UNVERIFIED_SQL('ch')}
                        UNION ALL
                        SELECT k.canvas_id, ${kaoScoreSql('k')} AS score
                          FROM kaos k
                         WHERE k.project_id = ? AND ${UNVERIFIED_SQL('k')})
                 GROUP BY canvas_id
              ) s ON s.canvas_id = c.id
           -- 人が結論を出した注記の数 (fixed / rejected)。**承認の条件ではなく進捗**。
           -- 承認 = 「レビュアがコマ全体に目を通した」宣言なので、ここが 0 でも承認できる。
           -- ただし何件見られているかが分からないと、レビュアが判断材料を持てない。
           LEFT JOIN (
                SELECT canvas_id, COUNT(*) AS n_verified
                  FROM (SELECT ch.canvas_id FROM chars ch
                         WHERE ch.project_id = ? AND NOT (${UNVERIFIED_SQL('ch')})
                        UNION ALL
                        SELECT k.canvas_id FROM kaos k
                         WHERE k.project_id = ? AND NOT (${UNVERIFIED_SQL('k')}))
                 GROUP BY canvas_id
              ) v ON v.canvas_id = c.id
          WHERE c.project_id = ? AND c.status = 'needs_review'
          ORDER BY ${orderBy}
          LIMIT ?`,
      )
      .bind(threshold, projectId, projectId, projectId, projectId, projectId, q.limit)
      .all();

    return (results as any[]).map((r) => ({
      ...toCanvas(r),
      lowConfidence: r.n_low ?? 0,
      minScore: r.min_score ?? null,
      verified: r.n_verified ?? 0,
    }));
  }

  return {
    async setCanvasReview(
      canvasId: string,
      status: CanvasStatus,
      reviewerId: string | null,
      userId: string,
    ): Promise<void> {
      // 承認した時だけ承認印を押す。それ以外 (差し戻し) では必ず落とす。
      const stamp = status === 'approved' ? reviewerId : null;
      await db
        .prepare(
          `UPDATE canvases
              SET status = ?, reviewed_by = ?, reviewed_at = ?,
                  revision = revision + 1, updated_at = ?, updated_by = ?
            WHERE id = ?`,
        )
        .bind(status, stamp, stamp ? now() : null, now(), userId, canvasId)
        .run();
    },

    async listActivityPage(
      projectId: string,
      canvasId: string | null,
      limit: number,
      before: number | null,
      refId: string | null = null,
      excludeKinds: readonly ActivityKind[] = [],
    ): Promise<ActivityPage> {
      // limit + 1 件取って、余ったら「次がある」と判断する。
      // COUNT(*) を別に打たずに済ませるための定石。
      const take = limit + 1;
      const where = ['a.project_id = ?'];
      const binds: unknown[] = [projectId];
      if (canvasId) {
        where.push('a.canvas_id = ?');
        binds.push(canvasId);
      }
      // 選んだ枠 1 つの履歴 (2026-09-28)。コマで絞った上で見るので、コマの索引がそのまま効く。
      if (refId) {
        where.push('a.ref_id = ?');
        binds.push(refId);
      }
      // 一括投入は 1 写真 1 行で数百件続き、人の作業を押し出す (2026-09-29、本番で確認)。
      // 読んだ後で捨てると 1 ページが丸ごと空になるので、SQL の段階で除く。
      if (excludeKinds.length) {
        where.push(`a.kind NOT IN (${excludeKinds.map(() => '?').join(', ')})`);
        binds.push(...excludeKinds);
      }
      if (before !== null) {
        where.push('a.id < ?');
        binds.push(before);
      }
      binds.push(take);

      const { results } = await db
        .prepare(
          `SELECT a.*, ${publicNameSql('u')} AS user_name, c.label AS canvas_label
             FROM activity a LEFT JOIN users u ON u.id = a.user_id
                  LEFT JOIN canvases c ON c.id = a.canvas_id
            WHERE ${where.join(' AND ')}
            ORDER BY a.id DESC LIMIT ?`,
        )
        .bind(...binds)
        .all();

      const rows = results as any[];
      const hasMore = rows.length > limit;
      const entries = rows.slice(0, limit).map(toEntry);
      return {
        entries,
        nextBefore: hasMore && entries.length ? entries[entries.length - 1].id : null,
      };
    },

    async contributions(projectId: string, since: string | null): Promise<Contribution[]> {
      // idx_activity_user (project_id, user_id, id DESC) が効く。
      // 期間を切れるようにしてあるのは、通算だけだと新規参加者が
      // 永久に上位へ届かず、ランキングが「古株の一覧」になってしまうため (§3.3)。
      const sql = `SELECT a.user_id, ${publicNameSql('u')} AS user_name, a.kind,
                          COUNT(*) AS n, MAX(a.at) AS last_at
                     FROM activity a LEFT JOIN users u ON u.id = a.user_id
                    WHERE a.project_id = ?${since ? ' AND a.at >= ?' : ''}
                    GROUP BY a.user_id, a.kind`;
      const { results } = await (since
        ? db.prepare(sql).bind(projectId, since)
        : db.prepare(sql).bind(projectId)
      ).all();

      const byUser = new Map<string, Contribution>();
      for (const r of results as any[]) {
        let c = byUser.get(r.user_id);
        if (!c) {
          c = {
            userId: r.user_id,
            userName: r.user_name,
            counts: {},
            edits: 0,
            rejects: 0,
            reviews: 0,
            approvedEdits: 0,
            lastAt: r.last_at,
          };
          byUser.set(r.user_id, c);
        }
        c.counts[r.kind] = (c.counts[r.kind] ?? 0) + r.n;
        if (EDIT_KINDS.has(r.kind)) c.edits += r.n;
        if (REJECT_KINDS.has(r.kind)) c.rejects += r.n;
        if (REVIEW_KINDS.has(r.kind)) c.reviews += r.n;
        if (r.last_at > c.lastAt) c.lastAt = r.last_at;
      }
      // §3.2-1: **点は「承認された時点」で入る。** editor が fixed にした時点ではなく、
      // レビュアがそのコマを approved にして初めて数える。量を稼いでも、雑なら承認
      // されないので点にならない。
      //
      // 「承認されたコマに対する自分の作業」を数えるので、**差し戻されると点が減る**。
      // 承認イベントを加点として積むのではなく、現在の状態から毎回引き直しているため。
      // これは意図した挙動 — 承認が取り消されたのに点が残る方がおかしい。
      const approvedSql = `SELECT a.user_id, a.kind, COUNT(*) AS n
                             FROM activity a JOIN canvases c ON c.id = a.canvas_id
                            WHERE a.project_id = ? AND c.status = 'approved'
                                  ${since ? 'AND a.at >= ?' : ''}
                            GROUP BY a.user_id, a.kind`;
      const approved = await (since
        ? db.prepare(approvedSql).bind(projectId, since)
        : db.prepare(approvedSql).bind(projectId)
      ).all();
      for (const r of approved.results as any[]) {
        const c = byUser.get(r.user_id);
        if (!c) continue;
        // §3.2-2: 却下も同額。ハードネガティブは学習データの片翼で、
        // 無報酬にすると誰も「これは違う」と言わなくなる。
        if (EDIT_KINDS.has(r.kind) || REJECT_KINDS.has(r.kind)) c.approvedEdits += r.n;
      }

      return [...byUser.values()].sort(
        (a, b) => b.edits + b.rejects + b.reviews - (a.edits + a.rejects + a.reviews),
      );
    },

    async recentWork(
      projectId: string,
      since: string,
      cap: number,
    ): Promise<{ users: RecentWork[]; capped: boolean }> {
      // 新しい方から cap 件だけを読み (idx_activity_project)、その中で since 以降を数える。
      // プロジェクトの画面は開かれる回数が多いので、contributions() のように
      // プロジェクトの履歴を全部なめると読み出しの無料枠 (1 日 500 万行) を食う。
      // 「確認」の判定は domain/activity.ts の workKindOf と同じ。変えるときは両方直す。
      const same = (k: string) => `IFNULL(json_extract(before_json, '$.${k}'), '') = IFNULL(json_extract(after_json, '$.${k}'), '')`;
      const { results } = await db
        .prepare(
          `SELECT w.user_id, ${publicNameSql('u')} AS user_name, w.confirmed, w.edits, w.added, w.rejected,
                  w.canvases, w.last_at, w.n
             FROM (
               SELECT user_id,
                      SUM(CASE WHEN kind IN ('kao.edit', 'char.edit', 'char.move')
                                AND json_extract(after_json, '$.st') = 'fixed'
                                AND IFNULL(json_extract(before_json, '$.st'), '') <> 'fixed'
                                AND ${same('b')} AND ${same('p')} AND ${same('t')}
                               THEN 1 ELSE 0 END) AS confirmed,
                      SUM(kind IN ('kao.edit', 'char.edit', 'char.move')) AS edits,
                      SUM(kind IN ('kao.add', 'char.add')) AS added,
                      SUM(kind = 'kao.reject') AS rejected,
                      -- 一括投入したコマまで数えると、投入した人が「1,166 コマに手を入れた」に
                      -- なった (2026-09-29、本番のカイロ)。作業したコマだけを数える。
                      COUNT(DISTINCT CASE WHEN kind IN ('kao.edit', 'char.edit', 'char.move',
                                                        'kao.add', 'char.add', 'kao.reject')
                                          THEN canvas_id END) AS canvases,
                      MAX(at) AS last_at,
                      COUNT(*) AS n
                 FROM (SELECT * FROM activity WHERE project_id = ? ORDER BY id DESC LIMIT ?)
                WHERE at >= ?
                GROUP BY user_id
             ) w LEFT JOIN users u ON u.id = w.user_id`,
        )
        .bind(projectId, cap, since)
        .all();
      const rows = results as any[];
      const total = rows.reduce((a, r) => a + Number(r.n), 0);
      const users = rows
        .map(
          (r): RecentWork => ({
            userId: r.user_id,
            userName: r.user_name,
            confirmed: Number(r.confirmed),
            fixed: Number(r.edits) - Number(r.confirmed),
            added: Number(r.added),
            rejected: Number(r.rejected),
            canvases: Number(r.canvases),
            lastAt: r.last_at,
          }),
        )
        // 取り込みだけの人 (一括投入した owner など) は作業に数えない。
        .filter((u) => u.confirmed + u.fixed + u.added + u.rejected > 0)
        .sort(
          (a, b) =>
            b.confirmed + b.fixed + b.added + b.rejected - (a.confirmed + a.fixed + a.added + a.rejected),
        );
      return { users, capped: total >= cap };
    },

    /**
     * 承認待ちのコマ (古い申告から順)。**既定の並びは変えていない。**
     * 並べ替えたい呼び出しは `listReviewQueue` を使うこと。
     */
    async listNeedsReview(projectId: string, limit: number): Promise<Canvas[]> {
      return reviewQueue(projectId, { limit });
    },

    listReviewQueue: reviewQueue,
  };
}
