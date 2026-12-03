/**
 * ユーザーと API キーのスライス (`UsersRepo` の D1 実装)。
 *
 * `d1.ts` 本体から切り出してある。**機能ごとにファイルを分けておくと、
 * 別々の機能を同時に足しても同じファイルを奪い合わない**
 * (docs/PARALLEL_WORK.md)。共通の行マッパと小道具は `./shared` にある。
 */

import type { D1Database } from '@cloudflare/workers-types';

import { EMAIL_LINK_PREFIX } from '../types';
import type {
  ApiKeyRow,
  User,
  UsersRepo,
} from '../types';
import { now, toUser, uid } from './shared';

const toApiKeyRow = (r: any): ApiKeyRow => ({
  id: r.id,
  userId: r.user_id,
  name: r.name,
  prefix: r.prefix,
  createdAt: r.created_at,
  lastUsedAt: r.last_used_at ?? null,
});

export function createUsersRepo(db: D1Database): UsersRepo {
  async function upsertGoogleUser(input: {
    googleSub: string;
    email: string;
    name: string;
    picture: string | null;
  }): Promise<User> {
    const t = now();
    const email = input.email.toLowerCase();

    /**
     * 先にメールのリンクで入っていた人が、初めて Google で入った場合。
     * sub で引けないので、そのままだと同じアドレスの別人が 1 人増える。
     * 仮の鍵 (`firebase:…`) を本物の sub に付け替えて、同じ人として続ける。
     * 付け替えるのは仮の鍵の行だけ — Google の sub を持つ人をアドレスで乗っ取らない。
     */
    const known = await db
      .prepare('SELECT id FROM users WHERE google_sub = ?')
      .bind(input.googleSub)
      .first();
    if (!known) {
      const byEmail = await db
        .prepare(
          `SELECT id FROM users WHERE email = ? AND google_sub LIKE '${EMAIL_LINK_PREFIX}%'
           ORDER BY created_at LIMIT 1`,
        )
        .bind(email)
        .first<{ id: string }>();
      if (byEmail) {
        await db
          .prepare('UPDATE users SET google_sub = ? WHERE id = ?')
          .bind(input.googleSub, byEmail.id)
          .run();
      }
    }

    await db
      .prepare(
        `INSERT INTO users (id, google_sub, email, name, picture, created_at, last_seen_at)
         VALUES (?,?,?,?,?,?,?)
         ON CONFLICT(google_sub) DO UPDATE SET
           email = excluded.email,
           name = excluded.name,
           picture = excluded.picture,
           last_seen_at = excluded.last_seen_at`,
      )
      .bind(uid(), input.googleSub, email, input.name, input.picture, t, t)
      .run();
    const row = await db
      .prepare('SELECT * FROM users WHERE google_sub = ?')
      .bind(input.googleSub)
      .first();
    return toUser(row);
  }

  /**
   * メールのリンクで入った人。**同一性はメールアドレスで見る** (リンクを受け取れた = そのアドレスの持ち主)。
   * 同じアドレスの人がいれば、Google で登録した人でもその人として入る。
   * いなければ `google_sub` に仮の鍵 `firebase:<uid>` を入れて作る (列は NOT NULL のため)。
   * 名前の欄は他の人にも見えるので、アドレスをそのまま入れず `@` の前だけにする。
   * 名前と画像は Google 側の値を壊さないよう、ここでは更新しない。
   */
  async function upsertEmailUser(input: { firebaseUid: string; email: string }): Promise<User> {
    const t = now();
    const email = input.email.toLowerCase();
    const existing = await db
      .prepare('SELECT * FROM users WHERE email = ? ORDER BY created_at LIMIT 1')
      .bind(email)
      .first<{ id: string }>();
    if (existing) {
      await db.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').bind(t, existing.id).run();
      return toUser({ ...existing, last_seen_at: t });
    }
    const id = uid();
    await db
      .prepare(
        `INSERT INTO users (id, google_sub, email, name, picture, created_at, last_seen_at)
         VALUES (?,?,?,?,?,?,?)`,
      )
      .bind(id, `${EMAIL_LINK_PREFIX}${input.firebaseUid}`, email, email.slice(0, email.indexOf('@')), null, t, t)
      .run();
    return toUser(await db.prepare('SELECT * FROM users WHERE id = ?').bind(id).first());
  }

  async function findUser(id: string): Promise<User | null> {
    const r = await db.prepare('SELECT * FROM users WHERE id = ?').bind(id).first();
    return r ? toUser(r) : null;
  }

  async function findUserByApiKeyHash(hash: string): Promise<User | null> {
    const r = await db
      .prepare('SELECT u.* FROM users u JOIN api_keys k ON k.user_id = u.id WHERE k.key_hash = ?')
      .bind(hash)
      .first();
    return r ? toUser(r) : null;
  }

  async function revokeSessions(userId: string): Promise<void> {
    await db
      .prepare('UPDATE users SET session_version = session_version + 1 WHERE id = ?')
      .bind(userId)
      .run();
  }

  async function touchApiKey(hash: string): Promise<void> {
    await db
      .prepare('UPDATE api_keys SET last_used_at = ? WHERE key_hash = ?')
      .bind(now(), hash)
      .run();
  }

  async function createApiKey(userId: string, name: string, prefix: string, hash: string): Promise<ApiKeyRow> {
    const id = uid();
    const t = now();
    await db
      .prepare(
        'INSERT INTO api_keys (id, user_id, name, prefix, key_hash, created_at) VALUES (?,?,?,?,?,?)',
      )
      .bind(id, userId, name, prefix, hash, t)
      .run();
    return { id, userId, name, prefix, createdAt: t, lastUsedAt: null };
  }

  async function importLegacyApiKey(input: {
    userId: string;
    hash: string;
    label: string;
    createdAt?: string;
  }): Promise<ApiKeyRow> {
    if (!/^[0-9a-f]{64}$/.test(input.hash)) throw new Error('hash must be a SHA-256 hex string');
    const existing = await db.prepare('SELECT * FROM api_keys WHERE key_hash = ?').bind(input.hash).first<any>();
    if (existing) {
      if (existing.user_id !== input.userId) throw new Error('this key hash belongs to a different user');
      return toApiKeyRow(existing);
    }
    const id = uid();
    // 'anno' is shown in the key list instead of the plaintext head (which an imported key does not have).
    const row = { id, user_id: input.userId, name: input.label, prefix: 'anno', created_at: input.createdAt ?? now(), last_used_at: null };
    await db
      .prepare('INSERT INTO api_keys (id, user_id, name, prefix, key_hash, created_at) VALUES (?,?,?,?,?,?)')
      .bind(id, row.user_id, row.name, row.prefix, input.hash, row.created_at)
      .run();
    return toApiKeyRow(row);
  }

  async function listApiKeys(userId: string): Promise<ApiKeyRow[]> {
    const { results } = await db
      .prepare('SELECT * FROM api_keys WHERE user_id = ? ORDER BY created_at DESC')
      .bind(userId)
      .all();
    return (results as any[]).map(toApiKeyRow);
  }

  async function deleteApiKey(userId: string, id: string): Promise<void> {
    await db.prepare('DELETE FROM api_keys WHERE id = ? AND user_id = ?').bind(id, userId).run();
  }

  return { upsertGoogleUser, upsertEmailUser, findUser, findUserByApiKeyHash, revokeSessions, touchApiKey, createApiKey, importLegacyApiKey, listApiKeys, deleteApiKey };
}
