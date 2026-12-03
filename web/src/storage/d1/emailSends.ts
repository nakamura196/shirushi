/**
 * メールのログインリンクを送った回数 (email_send_counts、migrations/0036)。
 * 上限の値と、何を数えるかは auth/email-send-limit.ts が決める。
 */

import type { D1Database } from '@cloudflare/workers-types';

import type { EmailSendsRepo } from '../types';

export function createEmailSendsRepo(db: D1Database): EmailSendsRepo {
  async function takeEmailSendSlot(key: string, day: string, limit: number): Promise<boolean> {
    // 確かめると足すを 1 文で行う。別々にすると、同時に来た要求が上限をすり抜ける。
    // 上限に達していると UPDATE の WHERE が偽になり、RETURNING は 1 行も返さない。
    const row = await db
      .prepare(
        `INSERT INTO email_send_counts (key, day, count) VALUES (?, ?, 1)
         ON CONFLICT (key, day) DO UPDATE SET count = count + 1 WHERE count < ?
         RETURNING count`,
      )
      .bind(key, day, limit)
      .first<{ count: number }>();
    return row !== null;
  }

  async function pruneEmailSendCounts(beforeDay: string): Promise<void> {
    await db.prepare('DELETE FROM email_send_counts WHERE day < ?').bind(beforeDay).run();
  }

  return { takeEmailSendSlot, pruneEmailSendCounts };
}
