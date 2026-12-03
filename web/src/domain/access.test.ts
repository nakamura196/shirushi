import { describe, expect, it } from 'vitest';

import { canSeeMembers, denialStatus, satisfiesRole } from './access';
import type { Role } from '@/storage/types';

const ROLES: (Role | null)[] = [null, 'viewer', 'editor', 'reviewer', 'owner'];

describe('satisfiesRole', () => {
  it('管理者は限定プロジェクトも閲覧できるが、書き込みはできない', () => {
    expect(satisfiesRole(null, 'private', 'viewer', true)).toBe(true);
    expect(satisfiesRole(null, 'private', 'editor', true)).toBe(false);
    expect(satisfiesRole(null, 'private', 'owner', true)).toBe(false);
    expect(satisfiesRole('viewer', 'private', 'editor', true)).toBe(false);
  });

  it('公開プロジェクトは未ログインでも閲覧できる', () => {
    // ここが塞がっていたのが元の不具合。visibility='public' が
    // 何も意味しない状態になり、URL を渡しても相手に見えなかった。
    expect(satisfiesRole(null, 'public', 'viewer')).toBe(true);
  });

  it('限定プロジェクトは未ログインでは閲覧できない', () => {
    expect(satisfiesRole(null, 'private', 'viewer')).toBe(false);
  });

  it('公開でも書き込みはメンバーだけ', () => {
    // 「誰でも閲覧可」であって「誰でも編集可」ではない。
    expect(satisfiesRole(null, 'public', 'editor')).toBe(false);
    expect(satisfiesRole(null, 'public', 'reviewer')).toBe(false);
    expect(satisfiesRole(null, 'public', 'owner')).toBe(false);
  });

  it('順位どおりに満たす (viewer < editor < reviewer < owner)', () => {
    expect(satisfiesRole('editor', 'private', 'viewer')).toBe(true);
    expect(satisfiesRole('editor', 'private', 'editor')).toBe(true);
    expect(satisfiesRole('editor', 'private', 'reviewer')).toBe(false);
    expect(satisfiesRole('reviewer', 'private', 'editor')).toBe(true);
    expect(satisfiesRole('owner', 'private', 'reviewer')).toBe(true);
  });

  it('viewer は閲覧しかできない', () => {
    expect(satisfiesRole('viewer', 'private', 'viewer')).toBe(true);
    expect(satisfiesRole('viewer', 'private', 'editor')).toBe(false);
  });

  it('公開かどうかは書き込みの判定を変えない', () => {
    for (const role of ROLES) {
      for (const min of ['editor', 'reviewer', 'owner'] as Role[]) {
        expect(satisfiesRole(role, 'public', min), `${role}/${min}`).toBe(
          satisfiesRole(role, 'private', min),
        );
      }
    }
  });
});

describe('denialStatus', () => {
  it('メンバーでない相手には 404 (存在を漏らさない)', () => {
    expect(denialStatus(null)).toBe(404);
  });

  it('中にいる人の権限不足は 403 (隠す意味がない)', () => {
    expect(denialStatus('viewer')).toBe(403);
    expect(denialStatus('editor')).toBe(403);
  });
});

describe('canSeeMembers', () => {
  it('メンバーとサイト管理者は見られる', () => {
    expect(canSeeMembers('viewer')).toBe(true);
    expect(canSeeMembers(null, true)).toBe(true);
  });

  it('メンバーでない人は見られない (公開プロジェクトでも)', () => {
    expect(canSeeMembers(null)).toBe(false);
  });
});
