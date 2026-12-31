/**
 * プロジェクト・メンバー・招待のスライス (`ProjectsRepo` の D1 実装)。
 *
 * `d1.ts` 本体から切り出してある。**機能ごとにファイルを分けておくと、
 * 別々の機能を同時に足しても同じファイルを奪い合わない**
 * (docs/PARALLEL_WORK.md)。共通の行マッパと小道具は `./shared` にある。
 */

import type { D1Database } from '@cloudflare/workers-types';

import type {
  ActivityKind,
  AdminProjectSummary,
  Invite,
  Member,
  Project,
  ProjectLastActivity,
  ProjectSummary,
  PublicProjectSummary,
  Role,
  ProjectsRepo,
} from '../types';
import { serializeExportProfiles } from '@/domain/exportProfile';
import { serializeFields } from '@/domain/fields';

import { HUMAN_KIND } from './notifications';
import { projectTallyStatements } from './kouiTally';
import { now, publicNameSql, toProject, uid } from './shared';

/**
 * 一覧の各行に「いちばん新しい人の作業」を 1 件つなぐ。
 *
 * 1 プロジェクトにつき索引を 1 回引くだけ (idx_activity_human_at は
 * (project_id, at) の部分索引で、条件は HUMAN_KIND と一字一句同じ)。
 * activity を全件読むことはない。
 */
export const LAST_ACTIVITY_COLUMNS = `la.id AS la_id, la.at AS la_at, la.kind AS la_kind, la.user_id AS la_user_id,
                ${publicNameSql('lu')} AS la_user_name, la.canvas_id AS la_canvas_id, lc.label AS la_canvas_label`;
export const LAST_ACTIVITY_JOIN = `
           LEFT JOIN activity la ON la.id = (
                SELECT id FROM activity
                 WHERE project_id = p.id AND ${HUMAN_KIND}
                 ORDER BY at DESC, id DESC LIMIT 1)
           LEFT JOIN users lu ON lu.id = la.user_id
           LEFT JOIN canvases lc ON lc.id = la.canvas_id`;


/**
 * 一覧の札に添える、承認したコマの数と代表の画像 1 枚。どちらも相関副問い合わせで、問い合わせは 1 本のまま
 * (プロジェクトごとに引き直さない)。承認の数は idx_canvases_project (project_id, status) で数える。
 * 代表の画像は、並びの先頭の史料の先頭のコマ (プロジェクト画面の先頭と同じ並び)。
 * 画像は thumb_url、無ければ image_url (数十 KB の thumb_data は一覧に載せない)。
 */
const COVER_COLUMNS = `(SELECT COUNT(*) FROM canvases c WHERE c.project_id = p.id AND c.status = 'approved') AS n_approved,
                (SELECT COALESCE(cc.thumb_url, cc.image_url) FROM canvases cc JOIN sources cs ON cs.id = cc.source_id
                  WHERE cc.project_id = p.id ORDER BY cs.sort_order, cs.title, cc.sort_order, cc.label LIMIT 1) AS cover_url`;

export function toLastActivity(r: any): ProjectLastActivity | null {
  if (r.la_id == null) return null;
  return {
    id: r.la_id,
    at: r.la_at,
    kind: r.la_kind as ActivityKind,
    userId: r.la_user_id,
    userName: r.la_user_name ?? '',
    canvasId: r.la_canvas_id ?? null,
    canvasLabel: r.la_canvas_label ?? null,
  };
}

export function createProjectsRepo(db: D1Database): ProjectsRepo {
  async function listProjectsForUser(userId: string): Promise<ProjectSummary[]> {
    const { results } = await db
      .prepare(
        `SELECT p.*, m.role,
                (SELECT COUNT(*) FROM canvases c WHERE c.project_id = p.id) AS n_canvases,
                (SELECT COUNT(*) FROM chars ch WHERE ch.project_id = p.id)  AS n_chars,
                ${COVER_COLUMNS},
                ${LAST_ACTIVITY_COLUMNS}
           FROM projects p
           JOIN project_members m ON m.project_id = p.id${LAST_ACTIVITY_JOIN}
          WHERE m.user_id = ?
          ORDER BY p.updated_at DESC`,
      )
      .bind(userId)
      .all();
    return (results as any[]).map((r) => ({
      ...toProject(r),
      role: r.role as Role,
      nCanvases: r.n_canvases,
      nChars: r.n_chars,
      nApproved: r.n_approved,
      coverUrl: r.cover_url ?? null,
      lastActivity: toLastActivity(r),
    }));
  }

  async function listAllProjects(viewerId: string): Promise<AdminProjectSummary[]> {
    const { results } = await db
      .prepare(
        `SELECT p.*, m.role, u.name AS owner_name, u.email AS owner_email,
                (SELECT COUNT(*) FROM canvases c WHERE c.project_id = p.id) AS n_canvases,
                (SELECT COUNT(*) FROM chars ch WHERE ch.project_id = p.id)  AS n_chars,
                ${COVER_COLUMNS},
                ${LAST_ACTIVITY_COLUMNS}
           FROM projects p
           LEFT JOIN project_members m ON m.project_id = p.id AND m.user_id = ?
           LEFT JOIN users u ON u.id = p.owner_id${LAST_ACTIVITY_JOIN}
          ORDER BY p.updated_at DESC`,
      )
      .bind(viewerId)
      .all();
    return (results as any[]).map((r) => ({
      ...toProject(r),
      role: (r.role ?? null) as Role | null,
      nCanvases: r.n_canvases,
      nChars: r.n_chars,
      nApproved: r.n_approved,
      coverUrl: r.cover_url ?? null,
      lastActivity: toLastActivity(r),
      ownerName: r.owner_name ?? '',
      ownerEmail: r.owner_email ?? '',
    }));
  }

  /**
   * 公開プロジェクトの一覧。未ログインの訪問者がトップから辿り着けるようにする
   * (2026-09 ペルソナ評価 S-12)。以前は URL を知っている人しか開けなかった。
   */
  async function listPublicProjects(): Promise<PublicProjectSummary[]> {
    const { results } = await db
      .prepare(
        `SELECT p.*,
                (SELECT COUNT(*) FROM canvases c WHERE c.project_id = p.id) AS n_canvases
           FROM projects p
          WHERE p.visibility = 'public'
          ORDER BY p.updated_at DESC`,
      )
      .all();
    return (results as any[]).map((r) => ({ ...toProject(r), nCanvases: r.n_canvases }));
  }

  async function findProject(id: string): Promise<Project | null> {
    const r = await db.prepare('SELECT * FROM projects WHERE id = ?').bind(id).first();
    return r ? toProject(r) : null;
  }

  async function createProject(ownerId: string, title: string, description: string): Promise<Project> {
    const id = uid();
    const t = now();
    await db.batch([
      db
        .prepare(
          `INSERT INTO projects (id, title, description, owner_id, visibility, attribution, license, revision, created_at, updated_at)
           VALUES (?,?,?,?, 'private', '', 'CC-BY-4.0', 0, ?, ?)`,
        )
        .bind(id, title, description, ownerId, t, t),
      db
        .prepare('INSERT INTO project_members (project_id, user_id, role, added_at) VALUES (?,?,?,?)')
        .bind(id, ownerId, 'owner', t),
    ]);
    return (await findProject(id))!;
  }

  /** Inserts a private project with its owner row; `extra` sets the migration 0033 columns. */
  async function insertPrivateProject(
    ownerId: string,
    title: string,
    extra: { personalOf?: string; collectionUrl?: string },
  ): Promise<void> {
    const id = uid();
    const t = now();
    await db.batch([
      db
        .prepare(
          `INSERT INTO projects (id, title, description, owner_id, visibility, attribution, license, revision, created_at, updated_at, personal_of, collection_url)
           VALUES (?,?,'',?, 'private', '', 'CC-BY-4.0', 0, ?, ?, ?, ?)`,
        )
        .bind(id, title, ownerId, t, t, extra.personalOf ?? null, extra.collectionUrl ?? null),
      db
        .prepare('INSERT INTO project_members (project_id, user_id, role, added_at) VALUES (?,?,?,?)')
        .bind(id, ownerId, 'owner', t),
    ]);
  }

  /** Find-or-insert on a partial unique index: a lost race re-reads the winner's row. */
  async function findOrCreate(
    find: () => Promise<Project | null>,
    insert: () => Promise<void>,
  ): Promise<Project> {
    const hit = await find();
    if (hit) return hit;
    try {
      await insert();
    } catch (e) {
      const raced = await find();
      if (raced) return raced;
      throw e;
    }
    return (await find())!;
  }

  async function getOrCreatePersonalProject(userId: string, title = 'My project'): Promise<Project> {
    return findOrCreate(
      async () => {
        const r = await db.prepare('SELECT * FROM projects WHERE personal_of = ?').bind(userId).first();
        return r ? toProject(r) : null;
      },
      () => insertPrivateProject(userId, title, { personalOf: userId }),
    );
  }

  async function getOrCreateCollectionProject(userId: string, collectionUrl: string, title: string): Promise<Project> {
    return findOrCreate(
      async () => {
        const r = await db
          .prepare('SELECT * FROM projects WHERE owner_id = ? AND collection_url = ?')
          .bind(userId, collectionUrl)
          .first();
        return r ? toProject(r) : null;
      },
      () => insertPrivateProject(userId, title, { collectionUrl }),
    );
  }

  async function updateProject(
    id: string,
    patch: Partial<
      Pick<
        Project,
        | 'title'
        | 'description'
        | 'visibility'
        | 'attribution'
        | 'license'
        | 'guidelines'
        | 'facets'
        | 'objectLabel'
        | 'personLabel'
        | 'personPlaceholder'
        | 'rejectReasons'
        | 'layers'
        | 'regionClasses'
        | 'detectors'
        | 'workflow'
        | 'fields'
        | 'exportProfiles'
      >
    >,
  ): Promise<void> {
    const cols: string[] = [];
    const vals: unknown[] = [];
    const map: Record<string, string> = {
      title: 'title',
      description: 'description',
      visibility: 'visibility',
      attribution: 'attribution',
      license: 'license',
      guidelines: 'guidelines',
    };
    if (patch.facets !== undefined) {
      cols.push('facets = ?');
      vals.push(JSON.stringify(patch.facets));
    }
    // kaos 層の語彙 (migrations/0015)。`null` を渡すと NULL (未設定 = 花押の従来文言) に戻す。
    // 2026-09 の使いやすさ評価 S-11。
    if (patch.objectLabel !== undefined) {
      cols.push('object_label = ?');
      vals.push(patch.objectLabel === null ? null : JSON.stringify(patch.objectLabel));
    }
    if (patch.personLabel !== undefined) {
      cols.push('person_label = ?');
      vals.push(patch.personLabel === null ? null : JSON.stringify(patch.personLabel));
    }
    if (patch.personPlaceholder !== undefined) {
      cols.push('person_placeholder = ?');
      vals.push(patch.personPlaceholder === null ? null : JSON.stringify(patch.personPlaceholder));
    }
    if (patch.rejectReasons !== undefined) {
      cols.push('reject_reasons = ?');
      vals.push(patch.rejectReasons === null ? null : JSON.stringify(patch.rejectReasons));
    }
    // プロジェクトのタスク定義 (migrations/0016)。ここも `null` = 未設定に戻す。
    // 未設定の間は「文字と領域の両方の層 / 単一クラス / ブラウザ任せの検出器」= 今日までの挙動。
    if (patch.layers !== undefined) {
      cols.push('layers = ?');
      vals.push(patch.layers === null ? null : JSON.stringify(patch.layers));
    }
    if (patch.regionClasses !== undefined) {
      cols.push('region_classes = ?');
      vals.push(patch.regionClasses === null ? null : JSON.stringify(patch.regionClasses));
    }
    if (patch.workflow !== undefined) {
      cols.push('workflow = ?');
      vals.push(patch.workflow);
    }
    if (patch.detectors !== undefined) {
      cols.push('detectors = ?');
      vals.push(patch.detectors === null ? null : JSON.stringify(patch.detectors));
    }
    // 項目定義 (migrations/0018)。項目が 1 つも無ければ NULL = 未設定に戻す。
    if (patch.fields !== undefined) {
      cols.push('fields = ?');
      vals.push(serializeFields(patch.fields));
    }
    // 書き出しの形式 (migrations/0026)。形式が 1 つも無ければ NULL = なしに戻す。
    if (patch.exportProfiles !== undefined) {
      cols.push('export_profiles = ?');
      vals.push(serializeExportProfiles(patch.exportProfiles));
    }
    for (const [k, col] of Object.entries(map)) {
      const v = (patch as Record<string, unknown>)[k];
      if (v !== undefined) {
        cols.push(`${col} = ?`);
        vals.push(v);
      }
    }
    if (!cols.length) return;
    cols.push('updated_at = ?', 'revision = revision + 1');
    vals.push(now(), id);
    const update = db.prepare(`UPDATE projects SET ${cols.join(', ')} WHERE id = ?`).bind(...vals);
    // 校異に切り替えたときだけ、進み具合を数え入れる (migrations/0030)。字を 1 回なめるので、
    // 既に校異のプロジェクトを保存し直したときは数えない (設定の画面は保存のたびに workflow も送る)。
    if (patch.workflow === 'koui') {
      const cur = await db.prepare('SELECT workflow FROM projects WHERE id = ?').bind(id).first<{ workflow: string | null }>();
      if (cur && cur.workflow !== 'koui') {
        await db.batch([update, ...projectTallyStatements(db, id)]);
        return;
      }
    }
    await update.run();
  }

  async function deleteProject(id: string): Promise<void> {
    // 外部キーの ON DELETE CASCADE に頼らず明示的に消す
    // (D1 では PRAGMA foreign_keys の状態に依存させたくないため)。
    await db.batch([
      db.prepare('DELETE FROM chars WHERE project_id = ?').bind(id),
      db.prepare('DELETE FROM koui_tally WHERE project_id = ?').bind(id),
      db.prepare('DELETE FROM koui_level WHERE project_id = ?').bind(id),
      db.prepare('DELETE FROM kaos WHERE project_id = ?').bind(id),
      db.prepare('DELETE FROM notes WHERE project_id = ?').bind(id),
      db.prepare('DELETE FROM canvas_views WHERE project_id = ?').bind(id),
      db.prepare('DELETE FROM canvas_snapshots WHERE project_id = ?').bind(id),
      db.prepare('DELETE FROM canvases WHERE project_id = ?').bind(id),
      // コマの削除はトリガが記録を残す (0027)。プロジェクトごと消すなら誰も読まないので消す。
      db.prepare('DELETE FROM canvas_tombstones WHERE project_id = ?').bind(id),
      db.prepare('DELETE FROM sources WHERE project_id = ?').bind(id),
      db.prepare('DELETE FROM project_members WHERE project_id = ?').bind(id),
      db.prepare('DELETE FROM project_invites WHERE project_id = ?').bind(id),
      db.prepare('DELETE FROM project_api_keys WHERE project_id = ?').bind(id),
      db.prepare('DELETE FROM activity WHERE project_id = ?').bind(id),
      db.prepare('DELETE FROM projects WHERE id = ?').bind(id),
    ]);
  }



  async function roleOf(projectId: string, userId: string): Promise<Role | null> {
    const r = await db
      .prepare('SELECT role FROM project_members WHERE project_id = ? AND user_id = ?')
      .bind(projectId, userId)
      .first<{ role: Role }>();
    return r ? r.role : null;
  }

  async function listMembers(projectId: string): Promise<Member[]> {
    const { results } = await db
      .prepare(
        `SELECT m.user_id, m.role, u.name, u.email, u.picture
           FROM project_members m JOIN users u ON u.id = m.user_id
          WHERE m.project_id = ? ORDER BY m.added_at`,
      )
      .bind(projectId)
      .all();
    return (results as any[]).map((r) => ({
      userId: r.user_id,
      role: r.role,
      name: r.name,
      email: r.email,
      picture: r.picture,
    }));
  }

  async function setMemberRole(projectId: string, userId: string, role: Role): Promise<void> {
    await db
      .prepare(
        `INSERT INTO project_members (project_id, user_id, role, added_at) VALUES (?,?,?,?)
         ON CONFLICT(project_id, user_id) DO UPDATE SET role = excluded.role`,
      )
      .bind(projectId, userId, role, now())
      .run();
  }

  async function removeMember(projectId: string, userId: string): Promise<void> {
    await db
      .prepare('DELETE FROM project_members WHERE project_id = ? AND user_id = ?')
      .bind(projectId, userId)
      .run();
  }

  async function listInvites(projectId: string): Promise<Invite[]> {
    const { results } = await db
      .prepare('SELECT email, role, created_at FROM project_invites WHERE project_id = ? ORDER BY created_at')
      .bind(projectId)
      .all();
    return (results as any[]).map((r) => ({ email: r.email, role: r.role, createdAt: r.created_at }));
  }

  async function invite(projectId: string, email: string, role: Role, invitedBy: string): Promise<void> {
    await db
      .prepare(
        `INSERT INTO project_invites (project_id, email, role, invited_by, created_at) VALUES (?,?,?,?,?)
         ON CONFLICT(project_id, email) DO UPDATE SET role = excluded.role`,
      )
      .bind(projectId, email.trim().toLowerCase(), role, invitedBy, now())
      .run();
  }

  async function revokeInvite(projectId: string, email: string): Promise<void> {
    await db
      .prepare('DELETE FROM project_invites WHERE project_id = ? AND email = ?')
      .bind(projectId, email.trim().toLowerCase())
      .run();
  }

  async function claimInvites(email: string, userId: string): Promise<number> {
    const e = email.trim().toLowerCase();
    const { results } = await db
      .prepare('SELECT project_id, role FROM project_invites WHERE email = ?')
      .bind(e)
      .all();
    const rows = results as any[];
    if (!rows.length) return 0;
    const t = now();
    await db.batch([
      ...rows.map((r) =>
        db
          .prepare(
            `INSERT INTO project_members (project_id, user_id, role, added_at) VALUES (?,?,?,?)
             ON CONFLICT(project_id, user_id) DO NOTHING`,
          )
          .bind(r.project_id, userId, r.role, t),
      ),
      db.prepare('DELETE FROM project_invites WHERE email = ?').bind(e),
    ]);
    return rows.length;
  }

  return { listProjectsForUser, listAllProjects, listPublicProjects, findProject, createProject, getOrCreatePersonalProject, getOrCreateCollectionProject, updateProject, deleteProject, roleOf, listMembers, setMemberRole, removeMember, listInvites, invite, revokeInvite, claimInvites };
}
