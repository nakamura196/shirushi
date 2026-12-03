/**
 * 通知のスライス (docs/COLLABORATION.md §5-5)。
 *
 * **通知を行として持たない。** 持つのは既読位置だけで、中身は `activity` と
 * `comments` から毎回導く。書き込み時にばら撒く方式だと、注記の編集・承認・
 * コメントのすべての経路に配布処理が要るうえ、後から種類を増やしても過去のぶんは
 * 二度と作れない。読み手はプロジェクトのメンバーだけなので、読む時に引く方が素直。
 *
 * 「自分に関係する」の定義は **自分が関わったコマ** (編集した / コメントした)。
 * 注記 1 件の単位まで絞ると activity の自己結合が要るうえ、
 * 「自分が直した字を誰かが直した」以外 (承認・差し戻し・コメント) を拾えない。
 *
 * `IN (...)` にコマ id を並べない。**D1 は 1 クエリのバインド変数を 100 個まで**
 * しか受け付けないので、関わったコマが 100 枚を超えた瞬間に壊れる。副問い合わせにする。
 */

import type { D1Database } from '@cloudflare/workers-types';

import { workKindOf } from '@/domain/activity';
import type { Notification, NotificationsRepo } from '../types';
import { publicNameSql } from './shared';

const now = (): string => new Date().toISOString();


/**
 * 通知に数えない、機械がまとめて書いた記録 (一括投入・その直前の控え・推論)。
 *
 * 一括投入はコマ 1 枚ごとに canvas.snapshot と canvas.import を残すので、数えると
 * (1) 投入した人は全コマに「関わった」ことになり、(2) 他の人には投入の全件が未読として届く。
 * 人の作業 (確認・修正・却下・コメント・承認) は届くのが通知の意味なので、それだけを数える
 * (「最近の作業」も canvas.import を除いている。2026-10-04、中村の判断)。
 *
 * **この文字列は 0019 の部分索引の条件と一字一句同じにする。** SQLite は問い合わせの条件が
 * 索引の条件を含むときだけ部分索引を使う。変えるならマイグレーションも足す。
 */
export const HUMAN_KIND = `kind NOT IN ('canvas.import', 'canvas.snapshot', 'canvas.infer')`;

/** 自分が関わったコマ。編集の跡 (activity) と、書いたコメントの両方から。 */
const MY_CANVASES = `
  SELECT canvas_id FROM activity
   WHERE project_id = ? AND user_id = ? AND canvas_id IS NOT NULL AND ${HUMAN_KIND}
  UNION
  SELECT canvas_id FROM comments WHERE project_id = ? AND user_id = ?`;

/**
 * 既読の起点。
 *
 * 一度も読んでいない人には**メンバーになった日時**を使う。参加前の履歴が
 * 未読として大量に降ってくるのを防ぐため。それも無ければ現在時刻
 * (= 未読ゼロから始める)。
 *
 * 比較は「起点より後」。時刻の分解能は ms なので、**起点と同じミリ秒に起きた動きは
 * 未読にならない**。人の操作が相手なので実害は無いが、テストで秒以下に詰めて
 * 並べると再現するため、テスト側は起点を明示的に置いている。
 */
async function readCursor(db: D1Database, projectId: string, userId: string): Promise<string> {
  const r = await db
    .prepare(
      `SELECT COALESCE(
                (SELECT last_read_at FROM notification_reads WHERE user_id = ? AND project_id = ?),
                (SELECT added_at FROM project_members WHERE user_id = ? AND project_id = ?)
              ) AS at`,
    )
    .bind(userId, projectId, userId, projectId)
    .first();
  return ((r as any)?.at as string) ?? now();
}

/**
 * 通知に出す種類。位置も種類も変えずに確定した edit は `<層>.confirm` にする
 * (履歴と同じ見分け、domain/activity.ts)。記録上は edit なので、そのままだと
 * 確かめただけの作業が「修正」と出る。
 */
function whatOf(r: { kind: string; before_json: string | null; after_json: string | null }): string {
  const before = r.before_json ? JSON.parse(r.before_json) : null;
  const after = r.after_json ? JSON.parse(r.after_json) : null;
  return workKindOf(r.kind, before, after) === 'confirm' ? `${r.kind.split('.')[0]}.confirm` : r.kind;
}

export function createNotificationsRepo(db: D1Database): NotificationsRepo {
  return {
    async listNotifications(projectId, userId, limit): Promise<Notification[]> {
      const cursor = await readCursor(db, projectId, userId);

      // activity 側: 自分が関わったコマへの、他の人の動き
      const acts = await db
        .prepare(
          `SELECT a.id, a.canvas_id, a.user_id, a.kind, a.at, a.before_json, a.after_json,
                  ${publicNameSql('u')} AS user_name, c.label AS canvas_label
             FROM activity a
             LEFT JOIN users u ON u.id = a.user_id
             JOIN canvases c ON c.id = a.canvas_id
            WHERE a.project_id = ? AND a.user_id <> ? AND a.${HUMAN_KIND}
                  AND a.canvas_id IN (${MY_CANVASES})
            ORDER BY a.id DESC LIMIT ?`,
        )
        .bind(projectId, userId, projectId, userId, projectId, userId, limit)
        .all();

      // comments 側: 同じコマへの、他の人のコメント
      const comments = await db
        .prepare(
          `SELECT cm.id, cm.canvas_id, cm.user_id, cm.body, cm.asks_help, cm.created_at AS at,
                  ${publicNameSql('u')} AS user_name, c.label AS canvas_label
             FROM comments cm
             LEFT JOIN users u ON u.id = cm.user_id
             JOIN canvases c ON c.id = cm.canvas_id
            WHERE cm.project_id = ? AND cm.user_id <> ?
                  AND cm.canvas_id IN (${MY_CANVASES})
            ORDER BY cm.created_at DESC, cm.rowid DESC LIMIT ?`,
        )
        .bind(projectId, userId, projectId, userId, projectId, userId, limit)
        .all();

      const rows: Notification[] = [
        ...(acts.results as any[]).map((r) => ({
          id: `activity:${r.id}`,
          kind: 'activity' as const,
          canvasId: r.canvas_id,
          canvasLabel: r.canvas_label,
          userId: r.user_id,
          userName: r.user_name,
          what: whatOf(r),
          body: null,
          at: r.at,
          unread: r.at > cursor,
        })),
        ...(comments.results as any[]).map((r) => ({
          id: `comment:${r.id}`,
          kind: 'comment' as const,
          canvasId: r.canvas_id,
          canvasLabel: r.canvas_label,
          userId: r.user_id,
          userName: r.user_name,
          what: r.asks_help === 1 ? 'comment.help' : 'comment',
          body: r.body as string,
          at: r.at,
          unread: r.at > cursor,
        })),
      ];

      // 2 本の結果を時刻で混ぜ直す。片方だけで limit に達していることもあるが、
      // 上から limit 件見せる分にはこれで足りる。
      return rows.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0)).slice(0, limit);
    },

    async countUnreadNotifications(projectId, userId): Promise<number> {
      const cursor = await readCursor(db, projectId, userId);
      const r = await db
        .prepare(
          `SELECT
             (SELECT COUNT(*) FROM activity a
               WHERE a.project_id = ? AND a.user_id <> ? AND a.at > ? AND a.${HUMAN_KIND}
                     AND a.canvas_id IN (${MY_CANVASES}))
           + (SELECT COUNT(*) FROM comments cm
               WHERE cm.project_id = ? AND cm.user_id <> ? AND cm.created_at > ?
                     AND cm.canvas_id IN (${MY_CANVASES})) AS n`,
        )
        .bind(
          projectId, userId, cursor, projectId, userId, projectId, userId,
          projectId, userId, cursor, projectId, userId, projectId, userId,
        )
        .first();
      return ((r as any)?.n as number) ?? 0;
    },

    /**
     * 参加している全プロジェクトの未読数を 1 本の問い合わせで数える。
     *
     * 既読の起点は `readCursor` と同じ規則 (既読位置 → 無ければ参加日時) を SQL で書いた。
     * **プロジェクトごとに呼び直さない**のが要点で、ヘッダは全画面に出るので
     * 参加数だけ問い合わせが増えると「目に入る」ための表示が全画面を重くする。
     *
     * バインド変数は `?1` (自分の id) 1 つだけ。プロジェクト id を並べる形にすると
     * 参加数が増えた時に D1 の 100 個制限に当たる。
     */
    async countUnreadByProject(userId): Promise<{ projectId: string; unread: number }[]> {
      // **既読位置より後の、他の人の動きだけを読み、コマごとに束ねてから**「自分が関わったコマか」を確かめる。
      //
      // 経緯 (2026-10-04〜05): 最初は「関わったコマ」の副問い合わせが外側の行ごとに作り直され、
      // 一括投入後の本番で 1 回 約 220 万行を読んで D1 無料枠 (読み取り 1 日 500 万行) を超えた。
      // 次に「未読の候補 1 件ごとに、そのコマの記録を確かめる」形にしたが、既読位置が古い owner では
      // 候補 1,331 件 × コマの記録 約 23 行で 約 3 万行になった。いまは候補をコマで束ね (113 枚)、
      // 確かめるのは 0020 の部分索引 idx_activity_human_canvas_user で 1 コマ 1 行ほど。
      // 時刻の絞り込みには 0019 の部分索引 idx_activity_human_at を使う。
      // EXISTS に project_id を足さないのは、足すと comments が project の索引で全件を引くため
      // (コマ id はプロジェクトをまたいで重ならない。canvases の登録が衝突を弾いている)。
      const touched = (canvas: string) => `(
        EXISTS (SELECT 1 FROM activity m WHERE m.canvas_id = ${canvas} AND m.user_id = ?1 AND m.${HUMAN_KIND})
        OR EXISTS (SELECT 1 FROM comments mc WHERE mc.canvas_id = ${canvas} AND mc.user_id = ?1))`;

      const { results } = await db
        .prepare(
          `WITH cur AS (
             SELECT m.project_id AS pid, COALESCE(r.last_read_at, m.added_at) AS at
               FROM project_members m
               LEFT JOIN notification_reads r
                 ON r.user_id = m.user_id AND r.project_id = m.project_id
              WHERE m.user_id = ?1
           ),
           cand AS (
             SELECT cur.pid AS pid, a.canvas_id AS cid, COUNT(*) AS k
               FROM cur JOIN activity a ON a.project_id = cur.pid AND a.at > cur.at
              WHERE a.${HUMAN_KIND} AND a.user_id <> ?1 AND a.canvas_id IS NOT NULL
              GROUP BY cur.pid, a.canvas_id
             UNION ALL
             SELECT cur.pid, cm.canvas_id, COUNT(*)
               FROM cur JOIN comments cm ON cm.project_id = cur.pid AND cm.created_at > cur.at
              WHERE cm.user_id <> ?1
              GROUP BY cur.pid, cm.canvas_id
           )
           SELECT pid AS project_id, SUM(k) AS n
             FROM cand
            WHERE ${touched('cid')}
            GROUP BY pid`,
        )
        .bind(userId)
        .all();

      // 0 件のプロジェクトは返さない。呼び出し側は「あれば出す」だけで済む。
      return (results as any[])
        .map((r) => ({ projectId: r.project_id as string, unread: (r.n as number) ?? 0 }))
        .filter((r) => r.unread > 0);
    },

    async markNotificationsRead(projectId, userId, at): Promise<void> {
      await db
        .prepare(
          `INSERT INTO notification_reads (user_id, project_id, last_read_at)
           VALUES (?,?,?)
           ON CONFLICT(user_id, project_id) DO UPDATE SET last_read_at = excluded.last_read_at`,
        )
        .bind(userId, projectId, at ?? now())
        .run();
    },
  };
}
