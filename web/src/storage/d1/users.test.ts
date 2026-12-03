/**
 * ユーザーと API キーのスライスのテスト。
 *
 * 同一性の鍵は Google の `sub` であってメールアドレスではない。
 * ここを取り違えると、勤務先を変えてアドレスが変わった人が**別人になり**、
 * それまでの校訂履歴 (activity の user_id) から切り離されてしまう。
 */

import { beforeEach, describe, expect, it } from 'vitest';

import type { Repository } from '../types';
import { createTestRepo, seedUser } from '../testing/harness';

let repo: Repository;

beforeEach(() => {
  repo = createTestRepo().repo;
});

describe('Google ログイン', () => {
  it('二度目のログインは同じ人として扱い、名前とアドレスだけ更新する', async () => {
    const first = await repo.upsertGoogleUser({
      googleSub: 'sub-1',
      email: 'Mori@Example.Invalid',
      name: '森',
      picture: null,
    });
    const second = await repo.upsertGoogleUser({
      googleSub: 'sub-1',
      email: 'new@example.invalid',
      name: '森 (改姓)',
      picture: 'https://example.invalid/p.png',
    });

    expect(second.id).toBe(first.id); // ここが変わると履歴が切れる
    expect(second).toMatchObject({
      email: 'new@example.invalid',
      name: '森 (改姓)',
      picture: 'https://example.invalid/p.png',
    });
  });

  it('アドレスは小文字で持つ (招待の引き当てが大文字小文字で外れないように)', async () => {
    const u = await repo.upsertGoogleUser({
      googleSub: 'sub-2',
      email: 'MORI@Example.Invalid',
      name: '森',
      picture: null,
    });
    expect(u.email).toBe('mori@example.invalid');
  });

  it('sub が違えば別人', async () => {
    const a = await seedUser(repo, 'sub-a');
    const b = await seedUser(repo, 'sub-b');
    expect(a.id).not.toBe(b.id);
    expect(await repo.findUser(a.id)).toMatchObject({ googleSub: 'sub-a' });
  });

  it('無い ID は null', async () => {
    expect(await repo.findUser('no-such-user')).toBeNull();
  });
});

describe('API キー', () => {
  it('ハッシュから本人を引ける (平文は保存しない)', async () => {
    const user = await seedUser(repo, 'sub-key');
    const key = await repo.createApiKey(user.id, 'CLI 用', 'ks_abcd', 'hash-1');

    expect(key).toMatchObject({ userId: user.id, name: 'CLI 用', prefix: 'ks_abcd', lastUsedAt: null });
    expect(await repo.findUserByApiKeyHash('hash-1')).toMatchObject({ id: user.id });
    expect(await repo.findUserByApiKeyHash('hash-none')).toBeNull();
  });

  it('使うたびに最終利用日時が動く', async () => {
    const user = await seedUser(repo, 'sub-key2');
    await repo.createApiKey(user.id, '', 'ks_x', 'hash-2');
    expect((await repo.listApiKeys(user.id))[0].lastUsedAt).toBeNull();

    await repo.touchApiKey('hash-2');
    expect((await repo.listApiKeys(user.id))[0].lastUsedAt).not.toBeNull();
  });

  it('他人のキーは消せない (id を知っていても)', async () => {
    const mine = await seedUser(repo, 'sub-mine');
    const other = await seedUser(repo, 'sub-other');
    const key = await repo.createApiKey(other.id, '', 'ks_o', 'hash-3');

    await repo.deleteApiKey(mine.id, key.id);
    expect((await repo.listApiKeys(other.id)).length).toBe(1);

    await repo.deleteApiKey(other.id, key.id);
    expect((await repo.listApiKeys(other.id)).length).toBe(0);
  });
});

describe('メールのログインリンク', () => {
  it('初めての人は仮の鍵 (firebase:<uid>) で作る。名前はアドレスの @ の前だけ', async () => {
    const u = await repo.upsertEmailUser({ firebaseUid: 'fb-1', email: 'Hanako@Example.Invalid' });
    expect(u).toMatchObject({
      googleSub: 'firebase:fb-1',
      email: 'hanako@example.invalid',
      name: 'hanako',
    });
  });

  it('二度目は同じ人', async () => {
    const a = await repo.upsertEmailUser({ firebaseUid: 'fb-1', email: 'hanako@example.invalid' });
    const b = await repo.upsertEmailUser({ firebaseUid: 'fb-1', email: 'hanako@example.invalid' });
    expect(b.id).toBe(a.id);
  });

  it('Google で登録済みの人は、同じアドレスならその人として入る (名前は変えない)', async () => {
    const g = await repo.upsertGoogleUser({
      googleSub: 'sub-1',
      email: 'hanako@example.invalid',
      name: '佐藤',
      picture: null,
    });
    const e = await repo.upsertEmailUser({ firebaseUid: 'fb-1', email: 'HANAKO@example.invalid' });
    expect(e.id).toBe(g.id);
    expect(e).toMatchObject({ googleSub: 'sub-1', name: '佐藤' });
  });

  it('メールで先に入った人が後から Google で入ると、同じ人のまま本物の sub に付け替わる', async () => {
    const e = await repo.upsertEmailUser({ firebaseUid: 'fb-1', email: 'hanako@example.invalid' });
    const g = await repo.upsertGoogleUser({
      googleSub: 'sub-1',
      email: 'hanako@example.invalid',
      name: '佐藤',
      picture: null,
    });
    expect(g.id).toBe(e.id); // ここが変わると、メールで入っていた間の履歴が切れる
    expect(g).toMatchObject({ googleSub: 'sub-1', name: '佐藤' });
  });

  it('Google の sub を持つ人は、同じアドレスの別の Google アカウントに乗っ取られない', async () => {
    const a = await repo.upsertGoogleUser({ googleSub: 'sub-a', email: 'x@example.invalid', name: 'A', picture: null });
    const b = await repo.upsertGoogleUser({ googleSub: 'sub-b', email: 'x@example.invalid', name: 'B', picture: null });
    expect(b.id).not.toBe(a.id);
    expect(await repo.findUser(a.id)).toMatchObject({ googleSub: 'sub-a' });
  });
});

describe('importLegacyApiKey', () => {
  it('stores the hash verbatim (no prefix), finds the user, and is idempotent by hash', async () => {
    const { repo } = createTestRepo();
    const user = await seedUser(repo, 'legacy');
    const hash = 'ab'.repeat(32);
    const a = await repo.importLegacyApiKey({ userId: user.id, hash, label: 'anno', createdAt: '2026-01-01T00:00:00.000Z' });
    const b = await repo.importLegacyApiKey({ userId: user.id, hash, label: 'anno again' });
    expect(b.id).toBe(a.id);
    expect(a.createdAt).toBe('2026-01-01T00:00:00.000Z');
    expect((await repo.listApiKeys(user.id)).length).toBe(1);
    expect(await repo.findUserByApiKeyHash(hash)).toMatchObject({ id: user.id });
  });
  it('refuses a malformed hash and a hash owned by someone else', async () => {
    const { repo } = createTestRepo();
    const u1 = await seedUser(repo, 'l1');
    const u2 = await seedUser(repo, 'l2');
    await expect(repo.importLegacyApiKey({ userId: u1.id, hash: 'nothex', label: '' })).rejects.toThrow();
    const hash = 'cd'.repeat(32);
    await repo.importLegacyApiKey({ userId: u1.id, hash, label: '' });
    await expect(repo.importLegacyApiKey({ userId: u2.id, hash, label: '' })).rejects.toThrow();
  });
});
