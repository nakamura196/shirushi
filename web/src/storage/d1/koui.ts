/**
 * 校異の確認のプロジェクトの進み具合と、直しの表の形での書き出し (docs/notes/koui-review.md)。
 *
 * 書くのは頁の「作業中」の札 (koui_claims、migrations/0023) だけ。数えるのは「確かめた行」(provenance が fixed / rejected)。
 * **入口・帖の画面は字の表を読まない。** 字を書き換えるたびに控えた数 (migrations/0030、./kouiTally.ts) を読む:
 * 行の総数・確かめた行・直した行はコマの n_chars / n_checked / n_changed、日 × 人の件数は koui_tally。
 * 字の表 (全帖で約 38 万行) を読むのは、直しの表の書き出し (kouiFixes) だけ。
 */

import type { D1Database } from '@cloudflare/workers-types';

import {
  KOUI_CLAIM_MINUTES,
  type KouiBuddyMember,
  type KouiClaim,
  type KouiMyLevel,
  type KouiNextInVolume,
  type KouiFix,
  type KouiPageProgress,
  type KouiProgress,
  type KouiRepo,
} from '../types';
import { levelOf } from '@/domain/koui-level';
import { publicNameSql } from './shared';

const CHECKED = "ch.provenance IN ('fixed', 'rejected')";
const CHANGED = "(ch.text <> COALESCE(ch.shown_text, ch.auto_text, ch.text) OR ch.provenance = 'rejected')";

/** これより新しい札が生きている。 */
const claimFresh = () => new Date(Date.now() - KOUI_CLAIM_MINUTES * 60_000).toISOString();

const toClaim = (r: any): KouiClaim => ({
  canvasId: r.canvas_id,
  userId: r.user_id,
  name: r.name ?? '',
  picture: r.picture ?? null,
  claimedAt: r.claimed_at,
});

export function createKouiRepo(db: D1Database): KouiRepo {
  /**
   * 次に開く頁。「未確認の行があるか」はコマに控えた数で見る (確かめた行 < 行の総数)。
   * 自分の札がある頁を先にし (続きに戻れる)、他の人の生きた札がある頁は飛ばす (作業がぶつからない)。
   */
  const nextStmt = (projectId: string, fresh: string, me: string, sourceId: string | null = null) =>
    db
      .prepare(
        `SELECT cv.id FROM canvases cv JOIN sources s ON s.id = cv.source_id
                LEFT JOIN koui_claims k ON k.canvas_id = cv.id AND k.claimed_at >= ?2
          WHERE cv.project_id = ?1
            AND (?4 IS NULL OR cv.source_id = ?4)
            AND (k.user_id IS NULL OR k.user_id = ?3)
            AND cv.n_checked < cv.n_chars
          ORDER BY (k.user_id IS NOT NULL) DESC, s.sort_order, s.title, cv.sort_order LIMIT 1`,
      )
      .bind(projectId, fresh, me, sourceId);

  async function kouiProgress(
    projectId: string,
    days: number,
    userId?: string | null,
  ): Promise<KouiProgress> {
    // koui_tally の day は日本時間の日付。`days` 日前の日本時間の日付から数える。
    const since = new Date(Date.now() + 9 * 3_600_000 - days * 86_400_000).toISOString().slice(0, 10);
    const fresh = claimFresh();
    const me = userId ?? '';
    const [totals, daily, workers, next, active] = await db.batch([
      db
        .prepare(
          `SELECT s.id, s.title, COUNT(cv.id) AS pages, COALESCE(SUM(cv.n_chars), 0) AS rows,
                  COALESCE(SUM(cv.n_checked), 0) AS n, COALESCE(SUM(cv.n_changed), 0) AS c
             FROM sources s LEFT JOIN canvases cv ON cv.source_id = s.id
            WHERE s.project_id = ?
            GROUP BY s.id ORDER BY s.sort_order, s.title`,
        )
        .bind(projectId),
      db
        .prepare(
          `SELECT day, user_id AS u, SUM(checked) AS n, SUM(changed) AS c
             FROM koui_tally
            WHERE project_id = ? AND day >= ?
            GROUP BY day, u ORDER BY day`,
        )
        .bind(projectId, since),
      db
        .prepare(
          `SELECT t.user_id AS u, ${publicNameSql('u')} AS name, u.picture, SUM(t.checked) AS n, SUM(t.changed) AS c,
                  MAX(t.last_at) AS last
             FROM koui_tally t JOIN users u ON u.id = t.user_id
            WHERE t.project_id = ?
            GROUP BY t.user_id ORDER BY last DESC`,
        )
        .bind(projectId),
      nextStmt(projectId, fresh, me),
      db
        .prepare(
          `SELECT k.canvas_id, k.user_id, k.claimed_at, ${publicNameSql('u')} AS name, u.picture
             FROM koui_claims k JOIN users u ON u.id = k.user_id
            WHERE k.project_id = ? AND k.claimed_at >= ?
            ORDER BY k.claimed_at DESC`,
        )
        .bind(projectId, fresh),
    ]);
    return {
      sources: (totals.results as any[]).map((r) => ({
        sourceId: r.id,
        title: r.title,
        pages: r.pages,
        rows: r.rows,
        checked: r.n,
        changed: r.c,
      })),
      daily: (daily.results as any[]).map((r) => ({
        day: r.day,
        userId: r.u,
        checked: r.n,
        changed: r.c ?? 0,
      })),
      workers: (workers.results as any[]).map((r) => ({
        userId: r.u,
        name: r.name,
        picture: r.picture ?? null,
        checked: r.n,
        changed: r.c ?? 0,
        lastAt: r.last,
      })),
      nextCanvasId: ((next.results as any[])[0]?.id as string | undefined) ?? null,
      active: (active.results as any[]).map(toClaim),
    };
  }

  async function claimKouiPage(
    canvasId: string,
    projectId: string,
    userId: string,
    force: boolean,
    retry = true,
  ): Promise<{ mine: boolean; holder: KouiClaim }> {
    const t = new Date().toISOString();
    // 1 文で「空いている・切れている・自分の札・force」のときだけ書く。2 人が同時に開いても、
    // 先に書いた 1 人だけが札を取る (読んでから書く形だと、両方が「空いている」と見て取り合う)。
    await db
      .prepare(
        `INSERT INTO koui_claims (canvas_id, project_id, user_id, claimed_at) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT (canvas_id) DO UPDATE SET user_id = excluded.user_id, claimed_at = excluded.claimed_at
          WHERE koui_claims.user_id = excluded.user_id OR koui_claims.claimed_at < ?5 OR ?6 = 1`,
      )
      .bind(canvasId, projectId, userId, t, claimFresh(), force ? 1 : 0)
      .run();
    const r = await db
      .prepare(
        `SELECT k.canvas_id, k.user_id, k.claimed_at, ${publicNameSql('u')} AS name, u.picture
           FROM koui_claims k LEFT JOIN users u ON u.id = k.user_id WHERE k.canvas_id = ?`,
      )
      .bind(canvasId)
      .first();
    // 書いてから読むまでの間に札が外れることがある。同じ人が頁を読み込み直すと、
    // 前の画面が閉じるときの「札を外す」(DELETE) が、新しい画面の札取りと前後する (2026-11-15)。
    // そのときは 1 回だけ取り直す。以前は null を読んで 500 になっていた。
    // 2 回目も無ければ、頁は空いている (誰も札を持っていない) ので自分の札として返す。
    // 札は画面が数分おきに書き直すので、次の書き直しで表にも残る。
    if (!r) {
      if (retry) return claimKouiPage(canvasId, projectId, userId, force, false);
      return { mine: true, holder: { canvasId, userId, name: '', picture: null, claimedAt: t } };
    }
    const holder = toClaim(r);
    return { mine: holder.userId === userId, holder };
  }

  /**
   * 「続きから始める」を押した瞬間に、次の頁を選んで札を取る。入口を開いた時点の行き先を使うと、
   * 同じ時刻に入口を開いた人が同じ頁に集まる。札を取り損ねたら (一瞬先に誰かが取った) 選び直す。
   */
  async function startNextKouiPage(
    projectId: string,
    userId: string,
    sourceId: string | null = null,
  ): Promise<string | null> {
    for (let k = 0; k < 5; k++) {
      const r = await nextStmt(projectId, claimFresh(), userId, sourceId).first();
      const id = (r as any)?.id as string | undefined;
      if (!id) return null;
      const c = await claimKouiPage(id, projectId, userId, false);
      if (c.mine) return id;
    }
    return null;
  }

  async function nextKouiPageInVolume(
    projectId: string,
    userId: string,
    afterCanvasId: string,
    claim: boolean,
  ): Promise<KouiNextInVolume | null> {
    const cur = (await db
      .prepare('SELECT source_id, sort_order, label FROM canvases WHERE id = ? AND project_id = ?')
      .bind(afterCanvasId, projectId)
      .first()) as any;
    if (!cur?.source_id) return null;
    // 頁の並びは帖の画面と同じ (sort_order, label)。同じ帖の、いまの頁より後ろだけを 1 回で読む。
    const { results } = await db
      .prepare(
        `SELECT cv.id, cv.label, cv.n_chars, cv.n_checked, k.user_id AS holder_id,
                ${publicNameSql('u')} AS holder_name
           FROM canvases cv
           LEFT JOIN koui_claims k ON k.canvas_id = cv.id AND k.claimed_at >= ?2
           LEFT JOIN users u ON u.id = k.user_id
          WHERE cv.source_id = ?1 AND (cv.sort_order > ?3 OR (cv.sort_order = ?3 AND cv.label > ?4))
          ORDER BY cv.sort_order, cv.label`,
      )
      .bind(cur.source_id, claimFresh(), cur.sort_order, cur.label)
      .all();
    const rows = results as any[];
    let skipped: KouiNextInVolume['skipped'] = null;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const done = (r.n_checked ?? 0) >= (r.n_chars ?? 0);
      const heldByOther = !!r.holder_id && r.holder_id !== userId;
      if (done || heldByOther) {
        if (i === 0) {
          skipped = {
            canvasId: r.id,
            label: r.label,
            reason: done ? 'done' : 'claimed',
            holderName: done ? '' : (r.holder_name ?? ''),
          };
        }
        continue;
      }
      if (claim && !(await claimKouiPage(r.id, projectId, userId, false)).mine) {
        if (i === 0) {
          skipped = { canvasId: r.id, label: r.label, reason: 'claimed', holderName: '' };
        }
        continue;
      }
      return { canvasId: r.id, label: r.label, skipped };
    }
    return { canvasId: null, label: null, skipped };
  }

  async function kouiSourcePages(sourceId: string): Promise<KouiPageProgress[]> {
    const [pages, claims] = await db.batch([
      db
        .prepare(
          `SELECT id, label, image_url, thumb_url, n_chars, n_checked, n_changed, status FROM canvases
            WHERE source_id = ? ORDER BY sort_order, label`,
        )
        .bind(sourceId),
      db
        .prepare(
          `SELECT k.canvas_id, k.user_id, k.claimed_at, ${publicNameSql('u')} AS name, u.picture
             FROM koui_claims k JOIN canvases cv ON cv.id = k.canvas_id LEFT JOIN users u ON u.id = k.user_id
            WHERE cv.source_id = ? AND k.claimed_at >= ?`,
        )
        .bind(sourceId, claimFresh()),
    ]);
    const held = new Map<string, KouiClaim>();
    for (const r of claims.results as any[]) held.set(r.canvas_id, toClaim(r));
    return (pages.results as any[]).map((r) => ({
      canvasId: r.id,
      label: r.label,
      imageUrl: r.image_url,
      thumbUrl: r.thumb_url ?? null,
      rows: r.n_chars ?? 0,
      checked: r.n_checked ?? 0,
      changed: r.n_changed ?? 0,
      status: r.status,
      claim: held.get(r.id) ?? null,
    }));
  }

  async function releaseKouiPage(canvasId: string, userId: string) {
    await db
      .prepare('DELETE FROM koui_claims WHERE canvas_id = ? AND user_id = ?')
      .bind(canvasId, userId)
      .run();
  }

  async function kouiFixes(projectId: string): Promise<KouiFix[]> {
    const { results } = await db
      .prepare(
        `SELECT cv.label, s.title, ch.attrs, ch.auto_text, ch.shown_text, ch.text, ch.provenance, cv.id AS canvas_id,
                ch.updated_by, ch.updated_at
           FROM chars ch JOIN canvases cv ON cv.id = ch.canvas_id JOIN sources s ON s.id = cv.source_id
          WHERE ch.project_id = ? AND ${CHECKED} AND ${CHANGED}
          ORDER BY s.sort_order, s.title, cv.sort_order, ch.reading_order`,
      )
      .bind(projectId)
      .all();
    return (results as any[]).map((r) => {
      let a: Record<string, string> = {};
      try {
        a = r.attrs ? JSON.parse(r.attrs) : {};
      } catch {
        a = {};
      }
      return {
        page: String(r.label).replace(/^p\./, ''),
        sourceTitle: r.title,
        group: a['群'] ?? '',
        line: a['行'] ?? '',
        before: r.shown_text ?? r.auto_text ?? '',
        after: r.provenance === 'rejected' ? '' : r.text,
        canvasId: r.canvas_id,
        updatedBy: r.updated_by ?? null,
        updatedAt: r.updated_at,
      };
    });
  }

  const toCharacter = (v: unknown) => (v === 'sumi' || v === 'fude' || v === 'shu' ? v : null);

  async function kouiMyLevel(projectId: string, userId: string): Promise<KouiMyLevel> {
    const r = (await db
      .prepare(
        'SELECT best_checked, best_level, hidden, character FROM koui_level WHERE project_id = ? AND user_id = ?',
      )
      .bind(projectId, userId)
      .first()) as any;
    const bestChecked = r?.best_checked ?? 0;
    return {
      bestChecked,
      // The stored level wins if the thresholds were raised later; the computed one wins if they were lowered.
      level: Math.max(r?.best_level ?? 1, levelOf(bestChecked)),
      hidden: (r?.hidden ?? 0) === 1,
      character: toCharacter(r?.character),
    };
  }

  async function kouiBuddyMembers(projectId: string): Promise<KouiBuddyMember[]> {
    const { results } = await db
      .prepare(
        `SELECT l.user_id, ${publicNameSql('u')} AS name, u.picture, l.best_checked, l.best_level, l.character
           FROM koui_level l
           JOIN project_members pm ON pm.project_id = l.project_id AND pm.user_id = l.user_id
           JOIN users u ON u.id = l.user_id
          WHERE l.project_id = ? AND l.hidden = 0 AND l.best_checked > 0
          ORDER BY name, l.user_id`,
      )
      .bind(projectId)
      .all();
    return (results as any[]).map((r) => ({
      userId: r.user_id,
      name: r.name ?? '',
      picture: r.picture ?? null,
      stage: Math.max(r.best_level ?? 1, levelOf(r.best_checked ?? 0)),
      character: toCharacter(r.character),
    }));
  }

  async function setKouiBuddy(
    projectId: string,
    userId: string,
    patch: { hidden?: boolean; character?: 'sumi' | 'fude' | 'shu' | null },
  ): Promise<void> {
    await db
      .prepare(
        `INSERT INTO koui_level (project_id, user_id, hidden, character, updated_at)
         VALUES (?1, ?2, COALESCE(?3, 0), ?4, ?6)
         ON CONFLICT (project_id, user_id) DO UPDATE SET
           hidden = COALESCE(?3, koui_level.hidden),
           character = CASE WHEN ?5 = 1 THEN ?4 ELSE koui_level.character END`,
      )
      .bind(
        projectId,
        userId,
        patch.hidden === undefined ? null : patch.hidden ? 1 : 0,
        patch.character ?? null,
        patch.character === undefined ? 0 : 1,
        new Date().toISOString(),
      )
      .run();
  }

  return { kouiMyLevel, kouiBuddyMembers, setKouiBuddy, kouiProgress, kouiFixes, claimKouiPage, startNextKouiPage, nextKouiPageInVolume, releaseKouiPage, kouiSourcePages };
}
