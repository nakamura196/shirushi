/**
 * コメントとあっぱれのスライス (docs/COLLABORATION.md §5-5)。
 *
 * **`activity` には載せない。** あちらは再学習の教師データを選別するための記録で、
 * 会話とは別物。混ぜると「誰がどれだけ直したか」の集計に会話が混ざる。
 * コメント自体が記録なので、後から読む用途はこの表で足りる。
 *
 * あっぱれは **点にならない** (§3.3)。`contributions()` はこの表を一切見ない。
 * 点にすると相互に押し合う談合が発生し、ランキングが機能しなくなる。
 */

import type { D1Database } from '@cloudflare/workers-types';

import type {
  Comment,
  HelpRequest,
  MarkCount,
  MarkKind,
  MarkTarget,
  HoldStatus,
  HoldDetail,
  HoldSummary,
  HoldThread,
  SocialRepo,
  UnreadThread,
} from '../types';
import { publicNameSql } from './shared';

const now = (): string => new Date().toISOString();
const uid = (): string => crypto.randomUUID();


const toComment = (r: any): Comment => ({
  id: r.id,
  projectId: r.project_id,
  canvasId: r.canvas_id,
  targetKind: r.target_kind,
  targetId: r.target_id,
  userId: r.user_id,
  userName: r.user_name ?? '',
  body: r.body,
  asksHelp: r.asks_help === 1,
  resolvedAt: r.resolved_at,
  resolvedBy: r.resolved_by,
  parentId: r.parent_id ?? null,
  resolution: r.resolution ?? null,
  createdAt: r.created_at,
});

/** 名前を引くために毎回 users を JOIN する。件数が小さいので素直に。 */
const SELECT = `SELECT c.*, ${publicNameSql('u')} AS user_name
                  FROM comments c LEFT JOIN users u ON u.id = c.user_id`;

/** Holds (root comments that ask for help) with where they are: page, source, row. */
const HOLD_FROM = `FROM comments c
             JOIN canvases cv ON cv.id = c.canvas_id
             LEFT JOIN sources s ON s.id = cv.source_id
             LEFT JOIN chars ch ON ch.id = c.target_id AND c.target_kind = 'char'`;
/** By source, page, row; then oldest first. */
const HOLD_ORDER =
  'COALESCE(s.sort_order, 0), s.created_at, cv.sort_order, cv.id, ch.reading_order, c.created_at, c.rowid';

/** SELECT and WHERE for holds in one project (first bind parameter: the project id). */
function holdQuery(status: HoldStatus) {
  const statusSql =
    status === 'open' ? ' AND c.resolved_at IS NULL'
    : status === 'resolved' ? ' AND c.resolved_at IS NOT NULL'
    : '';
  return {
    where: `c.project_id = ? AND c.asks_help = 1 AND c.parent_id IS NULL${statusSql}`,
    select: `SELECT c.*, ${publicNameSql('u')} AS user_name, cv.label AS canvas_label, cv.source_id,
                    cv.image_url, cv.width AS image_width, cv.height AS image_height,
                    COALESCE(s.title, '') AS source_title,
                    ch.text AS row_text, ch.x1 AS row_x1, ch.y1 AS row_y1, ch.x2 AS row_x2, ch.y2 AS row_y2,
                    CASE WHEN ch.id IS NULL THEN NULL ELSE
                      (SELECT COUNT(*) FROM chars c2
                        WHERE c2.canvas_id = ch.canvas_id AND c2.reading_order < ch.reading_order) + 1
                    END AS row_number,
                    (SELECT COUNT(*) FROM comments r WHERE r.parent_id = c.id) AS reply_count,
                    MAX(c.created_at, COALESCE(c.resolved_at, ''),
                        COALESCE((SELECT MAX(r.created_at) FROM comments r WHERE r.parent_id = c.id), '')) AS last_activity_at
               ${HOLD_FROM}
               LEFT JOIN users u ON u.id = c.user_id`,
  };
}

const toHoldSummary = (r: any): HoldSummary => ({
  ...toComment(r),
  canvasLabel: r.canvas_label,
  sourceTitle: r.source_title,
  sourceId: r.source_id ?? null,
  replyCount: r.reply_count ?? 0,
  rowText: r.row_text ?? null,
  rowNumber: r.row_number ?? null,
  lastActivityAt: r.last_activity_at,
});

export function createSocialRepo(db: D1Database): SocialRepo {
  const find = async (id: string): Promise<Comment | null> => {
    const r = await db.prepare(`${SELECT} WHERE c.id = ?`).bind(id).first();
    return r ? toComment(r) : null;
  };

  return {
    async listComments(canvasId: string): Promise<Comment[]> {
      // 古い順。会話は上から読む。
      // **同着は rowid (挿入順) で解く。** id は UUID なので、同じミリ秒に付いた
      // 2 件を id で並べると順序が毎回変わり、会話が入れ替わって見える。
      const { results } = await db
        .prepare(`${SELECT} WHERE c.canvas_id = ? ORDER BY c.created_at, c.rowid`)
        .bind(canvasId)
        .all();
      return (results as any[]).map(toComment);
    },

    findComment: find,

    async addComment(input): Promise<Comment> {
      const id = uid();
      await db
        .prepare(
          `INSERT INTO comments
             (id, project_id, canvas_id, target_kind, target_id, user_id, body, asks_help, parent_id, created_at)
           VALUES (?,?,?,?,?,?,?,?,?,?)`,
        )
        .bind(
          id,
          input.projectId,
          input.canvasId,
          input.targetKind ?? null,
          input.targetId ?? null,
          input.userId,
          input.body,
          input.asksHelp ? 1 : 0,
          input.parentId ?? null,
          now(),
        )
        .run();
      return (await find(id))!;
    },

    async setCommentResolved(id, resolved, userId, resolution): Promise<Comment | null> {
      await db
        .prepare('UPDATE comments SET resolved_at = ?, resolved_by = ?, resolution = ? WHERE id = ?')
        .bind(resolved ? now() : null, resolved ? userId : null, resolved ? (resolution || null) : null, id)
        .run();
      return find(id);
    },

    async deleteComment(id: string): Promise<Comment | null> {
      const before = await find(id);
      if (!before) return null;
      await db.batch([
        db.prepare('DELETE FROM comments WHERE parent_id = ?').bind(id),
        db.prepare('DELETE FROM comments WHERE id = ?').bind(id),
        db.prepare('DELETE FROM comment_reads WHERE comment_id = ?').bind(id),
      ]);
      return before;
    },

    async countRepliesFromOthers(rootId, userId): Promise<number> {
      const r = await db
        .prepare('SELECT COUNT(*) AS n FROM comments WHERE parent_id = ? AND user_id <> ?')
        .bind(rootId, userId)
        .first();
      return (r as any)?.n ?? 0;
    },

    async markCommentRead(userId, rootId): Promise<void> {
      await db
        .prepare(
          `INSERT INTO comment_reads (user_id, comment_id, read_at) VALUES (?,?,?)
           ON CONFLICT(user_id, comment_id) DO UPDATE SET read_at = excluded.read_at`,
        )
        .bind(userId, rootId, now())
        .run();
    },

    async listUnreadThreads(userId, projectId, opts = {}): Promise<UnreadThread[]> {
      // Unread rule: the user took part (wrote the hold, or replied in it) and there is a
      // reply by someone else newer than max(read position, own latest message in the thread).
      // Subqueries only, no bound id lists (D1/Turso cap bind parameters at 100).
      const mine = `(SELECT MAX(m.created_at) FROM comments m
                      WHERE m.user_id = ? AND (m.id = h.id OR m.parent_id = h.id))`;
      const readPos = `(SELECT read_at FROM comment_reads WHERE user_id = ? AND comment_id = h.id)`;
      const { results } = await db
        .prepare(
          `SELECT h.id, h.canvas_id, h.target_id, h.body,
                  cv.label AS canvas_label, COALESCE(s.title, '') AS source_title,
                  lr.created_at AS last_at, ${publicNameSql('lu')} AS last_name
             FROM comments h
             JOIN canvases cv ON cv.id = h.canvas_id
             LEFT JOIN sources s ON s.id = cv.source_id
             JOIN comments lr ON lr.rowid = (
                  SELECT r.rowid FROM comments r
                   WHERE r.parent_id = h.id AND r.user_id <> ?
                   ORDER BY r.created_at DESC, r.rowid DESC LIMIT 1)
             LEFT JOIN users lu ON lu.id = lr.user_id
            WHERE h.project_id = ? AND h.parent_id IS NULL AND h.asks_help = 1
              ${opts.canvasId ? 'AND h.canvas_id = ?' : ''}
              AND (h.user_id = ? OR EXISTS (
                     SELECT 1 FROM comments p WHERE p.parent_id = h.id AND p.user_id = ?))
              AND lr.created_at > MAX(COALESCE(${readPos}, ''), COALESCE(${mine}, ''))
            ORDER BY lr.created_at DESC, lr.rowid DESC LIMIT ?`,
        )
        .bind(
          userId,
          projectId,
          ...(opts.canvasId ? [opts.canvasId] : []),
          userId,
          userId,
          userId,
          userId,
          opts.limit ?? 100,
        )
        .all();
      return (results as any[]).map((r) => ({
        holdId: r.id,
        canvasId: r.canvas_id,
        targetId: r.target_id,
        canvasLabel: r.canvas_label,
        sourceTitle: r.source_title,
        body: r.body,
        lastReplierName: r.last_name ?? '',
        lastReplyAt: r.last_at,
      }));
    },

    async listHelpRequests(projectId: string, limit: number): Promise<HelpRequest[]> {
      // idx_comments_help (project_id, asks_help, resolved_at) が効く。
      // 古い順 = 待たせている順。レビューの行列と同じ並べ方。
      const { results } = await db
        .prepare(
          `SELECT c.*, ${publicNameSql('u')} AS user_name, cv.label AS canvas_label,
                  COALESCE(s.title, '') AS source_title,
                  (SELECT COUNT(*) FROM comments r WHERE r.parent_id = c.id) AS reply_count
             FROM comments c
             LEFT JOIN users u ON u.id = c.user_id
             JOIN canvases cv ON cv.id = c.canvas_id
             LEFT JOIN sources s ON s.id = cv.source_id
            WHERE c.project_id = ? AND c.asks_help = 1 AND c.resolved_at IS NULL
              AND c.parent_id IS NULL
            ORDER BY c.created_at, c.rowid LIMIT ?`,
        )
        .bind(projectId, limit)
        .all();
      return (results as any[]).map((r) => ({
        ...toComment(r),
        canvasLabel: r.canvas_label,
        sourceTitle: r.source_title,
        replyCount: r.reply_count ?? 0,
      }));
    },

    async listHoldThreads(projectId: string, opts: { status: HoldStatus; limit: number }): Promise<HoldThread[]> {
      // The same WHERE picks the holds and (as a subquery) their replies, so no id list is bound
      // (D1 / Turso allow at most 100 bind parameters).
      const q = holdQuery(opts.status);
      const [holds, replies] = await db.batch([
        db.prepare(`${q.select} WHERE ${q.where} ORDER BY ${HOLD_ORDER} LIMIT ?`).bind(projectId, opts.limit),
        db
          .prepare(
            `${SELECT}
              WHERE c.parent_id IN (SELECT c.id ${HOLD_FROM} WHERE ${q.where} ORDER BY ${HOLD_ORDER} LIMIT ?)
              ORDER BY c.created_at, c.rowid`,
          )
          .bind(projectId, opts.limit),
      ]);
      const repliesOf = new Map<string, Comment[]>();
      for (const r of (replies.results ?? []) as any[]) {
        const c = toComment(r);
        const list = repliesOf.get(c.parentId!) ?? [];
        list.push(c);
        repliesOf.set(c.parentId!, list);
      }
      return ((holds.results ?? []) as any[]).map((r) => ({
        ...toHoldSummary(r),
        replies: repliesOf.get(r.id) ?? [],
      }));
    },

    async listHoldSummaries(projectId: string, opts: { status: HoldStatus; limit: number }): Promise<HoldSummary[]> {
      const q = holdQuery(opts.status);
      const { results } = await db
        .prepare(`${q.select} WHERE ${q.where} ORDER BY ${HOLD_ORDER} LIMIT ?`)
        .bind(projectId, opts.limit)
        .all();
      return ((results ?? []) as any[]).map(toHoldSummary);
    },

    async getHoldDetail(projectId: string, holdId: string): Promise<HoldDetail | null> {
      const q = holdQuery('all');
      const [hold, replies] = await db.batch([
        db.prepare(`${q.select} WHERE ${q.where} AND c.id = ?`).bind(projectId, holdId),
        db.prepare(`${SELECT} WHERE c.parent_id = ? ORDER BY c.created_at, c.rowid`).bind(holdId),
      ]);
      const r = ((hold.results ?? []) as any[])[0];
      if (!r) return null;
      return {
        ...toHoldSummary(r),
        replies: ((replies.results ?? []) as any[]).map(toComment),
        rowBox: r.row_x1 === null || r.row_x1 === undefined ? null : [r.row_x1, r.row_y1, r.row_x2, r.row_y2],
        imageUrl: r.image_url,
        imageWidth: r.image_width,
        imageHeight: r.image_height,
      };
    },

    async toggleMark(input): Promise<{ marked: boolean; count: number }> {
      const { targetKind, targetId, kind, userId } = input;
      // **印の種類ごとに 1 人 1 回。** 手本と追認は意味が違うので、同じ注記に両方付けられる。
      const where = 'target_kind = ? AND target_id = ? AND kind = ? AND user_id = ?';
      const existing = await db
        .prepare(`SELECT 1 AS x FROM marks WHERE ${where}`)
        .bind(targetKind, targetId, kind, userId)
        .first();

      if (existing) {
        await db.prepare(`DELETE FROM marks WHERE ${where}`).bind(targetKind, targetId, kind, userId).run();
      } else {
        await db
          .prepare(
            `INSERT INTO marks (project_id, canvas_id, target_kind, target_id, kind, user_id, created_at)
             VALUES (?,?,?,?,?,?,?)`,
          )
          .bind(input.projectId, input.canvasId, targetKind, targetId, kind, userId, now())
          .run();
      }

      const c = await db
        .prepare('SELECT COUNT(*) AS n FROM marks WHERE target_kind = ? AND target_id = ? AND kind = ?')
        .bind(targetKind, targetId, kind)
        .first();
      return { marked: !existing, count: (c as any)?.n ?? 0 };
    },

    async listMarks(canvasId: string, userId: string | null): Promise<MarkCount[]> {
      const { results } = await db
        .prepare(
          `SELECT target_kind, target_id, kind, COUNT(*) AS n,
                  MAX(CASE WHEN user_id = ? THEN 1 ELSE 0 END) AS mine
             FROM marks WHERE canvas_id = ?
            GROUP BY target_kind, target_id, kind`,
        )
        .bind(userId ?? '', canvasId)
        .all();
      return (results as any[]).map((r) => ({
        targetKind: r.target_kind as MarkTarget,
        targetId: r.target_id,
        kind: r.kind as MarkKind,
        count: r.n,
        mine: r.mine === 1,
      }));
    },
  };
}
