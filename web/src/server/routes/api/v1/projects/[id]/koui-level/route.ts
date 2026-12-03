import {
  HttpError,
  jsonResponse,
  readJson,
  requireProjectRole,
  withAuth,
} from '@/lib/api-route';
import { KOUI_CHARACTERS, nextThreshold } from '@/domain/koui-level';

/**
 * The viewer's own level in a koui project (migrations/0031). Only the viewer's own numbers are
 * ever returned here; other people's stages reach the project page through projectView (members only).
 *
 *   GET   → { bestChecked, level, next, hidden, character }   (next = rows needed for the next level, null at the top)
 *   PATCH { hidden?: boolean, character?: 'sumi' | 'fude' | 'shu' | null }
 *           → project-page settings: hide from the "who is working" panel, and the character drawn there
 */
async function kouiProject(ctx: Parameters<Parameters<typeof withAuth>[0]>[1], id: string) {
  const { project } = await requireProjectRole(ctx, id, 'editor');
  if (project.workflow !== 'koui') throw new HttpError(400, '校異の確認のプロジェクトではありません');
}

export const GET = withAuth(async (_req, ctx, route) => {
  const { id } = await route.params;
  await kouiProject(ctx, id);
  const me = await ctx.repo.kouiMyLevel(id, ctx.user.id);
  return jsonResponse({ ...me, next: nextThreshold(me.level) });
});

export const PATCH = withAuth(async (req, ctx, route) => {
  const { id } = await route.params;
  await kouiProject(ctx, id);
  const body = (await readJson(req)) as Record<string, unknown>;
  const patch: { hidden?: boolean; character?: 'sumi' | 'fude' | 'shu' | null } = {};
  if (body.hidden !== undefined) {
    if (typeof body.hidden !== 'boolean') throw new HttpError(400, 'hidden は true / false です');
    patch.hidden = body.hidden;
  }
  if (body.character !== undefined) {
    if (body.character !== null && !(KOUI_CHARACTERS as readonly unknown[]).includes(body.character))
      throw new HttpError(400, 'character は sumi / fude / shu / null のいずれかです');
    patch.character = body.character as 'sumi' | 'fude' | 'shu' | null;
  }
  if (patch.hidden === undefined && patch.character === undefined)
    throw new HttpError(400, 'hidden か character が必要です');
  await ctx.repo.setKouiBuddy(id, ctx.user.id, patch);
  const me = await ctx.repo.kouiMyLevel(id, ctx.user.id);
  return jsonResponse({ ...me, next: nextThreshold(me.level) });
});
