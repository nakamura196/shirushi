/**
 * Place-point review (workflow 'geo') handlers, shared by the route files (docs/design/geo-review.md).
 * Access: members with editor or above work on items; only the owner imports. Non-members get 404 (requireProjectRole).
 */
import { geoChanged, geoProgress, GEO_ACTIONS, GEO_STATUSES, applyGeoAction, GeoInputError, parseGeoImportRow, type GeoAction, type GeoSaveInput } from '@/domain/geo';
import { HttpError, jsonResponse, readJson, requireProjectRole, type ApiContext } from '@/lib/api-core';

async function requireGeoProject(ctx: ApiContext, projectId: string, min: 'editor' | 'owner') {
  const r = await requireProjectRole(ctx, projectId, min);
  if (r.project.workflow !== 'geo') throw new HttpError(400, 'Not a place-point review project');
  return r;
}

async function requireGeoItem(ctx: ApiContext, id: string) {
  const item = await ctx.repo.findGeoItem(id);
  if (!item) throw new HttpError(404, 'Item not found');
  const { project } = await requireGeoProject(ctx, item.projectId, 'editor');
  return { item, project };
}

function statusParam(req: Request): string | null {
  const s = new URL(req.url).searchParams.get('status');
  if (!s || s === 'all') return null;
  if (!(GEO_STATUSES as readonly string[]).includes(s)) throw new HttpError(400, `status must be all or one of ${GEO_STATUSES.join(' / ')}`);
  return s;
}

/** POST /projects/{id}/geo-items: JSONL (one object per line) or JSON { rows: [...] }. Owner only. All rows are checked before any is written. */
export async function importGeoItems(req: Request, ctx: ApiContext, projectId: string): Promise<Response> {
  await requireGeoProject(ctx, projectId, 'owner');
  let raws: unknown[];
  if ((req.headers.get('content-type') ?? '').includes('application/json')) {
    const body = await readJson(req);
    if (!Array.isArray(body.rows)) throw new HttpError(400, 'rows must be an array');
    raws = body.rows;
  } else {
    const text = await req.text();
    raws = [];
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (!lines[i].trim()) continue;
      try {
        raws.push(JSON.parse(lines[i]));
      } catch {
        throw new HttpError(400, `line ${i + 1}: not valid JSON`);
      }
    }
  }
  if (raws.length === 0) throw new HttpError(400, 'no rows');
  const rows = raws.map((raw, i) => {
    try {
      return parseGeoImportRow(raw);
    } catch (e) {
      if (e instanceof GeoInputError) throw new HttpError(400, `row ${i + 1}: ${e.message}`);
      throw e;
    }
  });
  const keys = new Set<string>();
  for (const r of rows) {
    if (keys.has(r.itemKey)) throw new HttpError(400, `duplicate item_key ${r.itemKey}`);
    keys.add(r.itemKey);
  }
  return jsonResponse(await ctx.repo.importGeoItems(projectId, rows));
}

export async function listGeoItems(req: Request, ctx: ApiContext, projectId: string): Promise<Response> {
  await requireGeoProject(ctx, projectId, 'editor');
  const grp = new URL(req.url).searchParams.get('grp') || null;
  return jsonResponse({ items: await ctx.repo.listGeoItems(projectId, { status: statusParam(req), grp }) });
}

export async function getGeoItem(_req: Request, ctx: ApiContext, id: string): Promise<Response> {
  const { item } = await requireGeoItem(ctx, id);
  return jsonResponse({ item, claim: await ctx.repo.geoClaimOf(id) });
}

/**
 * PATCH /geo-items/{id}  { expect: { revision }, action, n?, lat?, lon?, site?, note? }
 * A different stored revision writes nothing and answers 409 with the current item and who changed it.
 */
export async function patchGeoItem(req: Request, ctx: ApiContext, id: string): Promise<Response> {
  const { item } = await requireGeoItem(ctx, id);
  const body = await readJson(req);
  const expect = body.expect as { revision?: unknown } | undefined;
  if (!expect || typeof expect !== 'object' || !Number.isInteger(expect.revision)) {
    throw new HttpError(400, 'expect.revision (integer) is required');
  }
  const stale = async (cur: typeof item) => {
    const by = cur.updatedBy ? await ctx.repo.findUser(cur.updatedBy) : null;
    return jsonResponse({ error: 'Someone changed this item first', current: cur, updatedByName: by?.name ?? null }, 409);
  };
  if (expect.revision !== item.revision) return stale(item);
  if (typeof body.action !== 'string' || !(GEO_ACTIONS as readonly string[]).includes(body.action)) {
    throw new HttpError(400, `action must be one of ${GEO_ACTIONS.join(' / ')}`);
  }
  const input: GeoSaveInput = { action: body.action as GeoAction };
  if (body.n !== undefined) input.n = body.n as number;
  if (body.lat !== undefined) input.lat = body.lat as number;
  if (body.lon !== undefined) input.lon = body.lon as number;
  if (body.site !== undefined) input.site = body.site as 'former' | null;
  if (body.note !== undefined) input.note = body.note as string | null;
  let values;
  try {
    values = applyGeoAction(item, input);
  } catch (e) {
    if (e instanceof GeoInputError) throw new HttpError(400, e.message);
    throw e;
  }
  const r = await ctx.repo.saveGeoItem(id, expect.revision as number, values, ctx.user.id);
  if (!r.ok) return stale(r.item);
  return jsonResponse({ item: r.item });
}

export async function claimGeoItem(_req: Request, ctx: ApiContext, id: string): Promise<Response> {
  const { item } = await requireGeoItem(ctx, id);
  return jsonResponse(await ctx.repo.claimGeoItem(id, item.projectId, ctx.user.id));
}

export async function releaseGeoItem(_req: Request, ctx: ApiContext, id: string): Promise<Response> {
  await requireGeoItem(ctx, id);
  await ctx.repo.releaseGeoItem(id, ctx.user.id);
  return jsonResponse({ ok: true });
}

/** POST /projects/{id}/geo-next?status=&grp= -> { itemId | null } (the item is claimed for the caller). */
export async function geoNext(req: Request, ctx: ApiContext, projectId: string): Promise<Response> {
  await requireGeoProject(ctx, projectId, 'editor');
  const grp = new URL(req.url).searchParams.get('grp') || null;
  return jsonResponse({ itemId: await ctx.repo.startNextGeoItem(projectId, ctx.user.id, statusParam(req), grp) });
}

/** GET /projects/{id}/geo-progress -> counts for the entry page. */
export async function geoProgressOf(_req: Request, ctx: ApiContext, projectId: string): Promise<Response> {
  await requireGeoProject(ctx, projectId, 'editor');
  const today = new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10);
  const p = geoProgress(await ctx.repo.geoProgressRows(projectId), today, ctx.user.id);
  const names = await Promise.all(p.users.map(async (u) => ({ ...u, name: (await ctx.repo.findUser(u.userId))?.name ?? '' })));
  return jsonResponse({ ...p, users: names });
}

/** GET /projects/{id}/geo-export -> JSONL. */
export async function geoExport(_req: Request, ctx: ApiContext, projectId: string): Promise<Response> {
  await requireGeoProject(ctx, projectId, 'editor');
  const items = await ctx.repo.listGeoItems(projectId);
  const lines = items.map((i) =>
    JSON.stringify({
      item_key: i.itemKey,
      lat: i.lat,
      lon: i.lon,
      source: i.source,
      site: i.site,
      note: i.note,
      auto_status: i.autoStatus,
      auto_source: i.autoSource,
      changed: geoChanged(i),
      updated_by: i.updatedBy,
      updated_at: i.updatedAt,
    }),
  );
  return new Response(lines.join('\n') + (lines.length ? '\n' : ''), {
    headers: {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Content-Disposition': `attachment; filename="geo-review-${new Date().toISOString().slice(0, 10)}.jsonl"`,
      'Cache-Control': 'no-store',
    },
  });
}
