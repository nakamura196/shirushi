/**
 * プロジェクトの連携用キーのスライス (`ProjectKeysRepo` の D1 実装, migrations/0028)。
 *
 * 人のキー (users.ts の api_keys) と分けて持つ。人のキーはその人の全プロジェクトに、
 * その人の権限で効く。こちらは 1 つのプロジェクトを読むことしかできない。
 */

import type { D1Database } from '@cloudflare/workers-types';

import type { ProjectApiKeyRow, ProjectKeysRepo } from '../types';
import { now, uid } from './shared';

/** 最終利用の日時を書き直す間隔。取り込みはページ送りで何百回も呼ぶので、毎回は書かない。 */
const TOUCH_INTERVAL_MS = 60 * 60 * 1000;

export function createProjectKeysRepo(db: D1Database): ProjectKeysRepo {
  async function findProjectApiKeyByHash(hash: string) {
    const r = await db
      .prepare('SELECT id, project_id, last_used_at FROM project_api_keys WHERE key_hash = ?')
      .bind(hash)
      .first<{ id: string; project_id: string; last_used_at: string | null }>();
    return r ? { id: r.id, projectId: r.project_id, lastUsedAt: r.last_used_at } : null;
  }

  async function touchProjectApiKey(id: string, lastUsedAt: string | null): Promise<void> {
    const t = now();
    if (lastUsedAt && Date.parse(t) - Date.parse(lastUsedAt) < TOUCH_INTERVAL_MS) return;
    await db.prepare('UPDATE project_api_keys SET last_used_at = ? WHERE id = ?').bind(t, id).run();
  }

  async function createProjectApiKey(
    projectId: string,
    createdBy: string,
    name: string,
    prefix: string,
    hash: string,
  ): Promise<ProjectApiKeyRow> {
    const id = uid();
    const t = now();
    await db
      .prepare(
        `INSERT INTO project_api_keys (id, project_id, name, prefix, key_hash, created_by, created_at)
         VALUES (?,?,?,?,?,?,?)`,
      )
      .bind(id, projectId, name, prefix, hash, createdBy, t)
      .run();
    const u = await db.prepare('SELECT name FROM users WHERE id = ?').bind(createdBy).first<{ name: string }>();
    return { id, projectId, name, prefix, createdByName: u?.name ?? null, createdAt: t, lastUsedAt: null };
  }

  async function listProjectApiKeys(projectId: string): Promise<ProjectApiKeyRow[]> {
    const { results } = await db
      .prepare(
        `SELECT k.id, k.project_id, k.name, k.prefix, k.created_at, k.last_used_at, u.name AS created_by_name
           FROM project_api_keys k LEFT JOIN users u ON u.id = k.created_by
          WHERE k.project_id = ? ORDER BY k.created_at DESC`,
      )
      .bind(projectId)
      .all<{
        id: string;
        project_id: string;
        name: string;
        prefix: string;
        created_at: string;
        last_used_at: string | null;
        created_by_name: string | null;
      }>();
    return results.map((r) => ({
      id: r.id,
      projectId: r.project_id,
      name: r.name,
      prefix: r.prefix,
      createdByName: r.created_by_name,
      createdAt: r.created_at,
      lastUsedAt: r.last_used_at,
    }));
  }

  async function deleteProjectApiKey(projectId: string, id: string): Promise<void> {
    await db.prepare('DELETE FROM project_api_keys WHERE id = ? AND project_id = ?').bind(id, projectId).run();
  }

  return { findProjectApiKeyByHash, touchProjectApiKey, createProjectApiKey, listProjectApiKeys, deleteProjectApiKey };
}
