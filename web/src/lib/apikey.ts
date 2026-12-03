/**
 * API keys for programmatic access. A key is a high-entropy random string shown
 * once at creation; only its SHA-256 is stored. Because the key carries ~128
 * bits of entropy, a fast hash (SHA-256) is safe — there is nothing to brute
 * force — and it keys a unique index for O(1) lookup on every API request.
 */

import { createHash } from 'node:crypto';

const PREFIX = 'sh_';
/** プロジェクトの連携用キー (migrations/0028)。頭で人のキーと見分け、引く表を 1 つに絞る。 */
export const PROJECT_KEY_PREFIX = 'shp_';
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

/** A fresh key plus what to persist. The plaintext `key` is never stored. */
export function newApiKey(head: string = PREFIX): { key: string; hash: string; prefix: string } {
  const bytes = new Uint32Array(28);
  crypto.getRandomValues(bytes);
  let body = '';
  for (let i = 0; i < bytes.length; i++) body += ALPHABET[bytes[i] % ALPHABET.length];
  const key = head + body;
  return { key, hash: hashApiKey(key), prefix: key.slice(0, head.length + 4) };
}

export function isProjectKey(key: string): boolean {
  return key.startsWith(PROJECT_KEY_PREFIX);
}

export function hashApiKey(key: string): string {
  return createHash('sha256').update(key).digest('hex');
}

/** Extracts the key from an Authorization: Bearer or X-API-Key header. */
export function keyFromRequest(headers: Headers): string | null {
  const auth = headers.get('authorization');
  if (auth && /^Bearer\s+/i.test(auth)) return auth.replace(/^Bearer\s+/i, '').trim();
  const x = headers.get('x-api-key');
  return x ? x.trim() : null;
}
