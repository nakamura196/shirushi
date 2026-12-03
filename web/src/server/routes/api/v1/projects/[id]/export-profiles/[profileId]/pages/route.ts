import { exportRows, needsReadings, profileHeader, type ExportSourceInfo } from '@/domain/exportRows';
import { HttpError, requireProjectRole, withProjectRead } from '@/lib/api-route';
import { buildExportItems } from '@/lib/export-page';
import { loadReadings } from '@/lib/readings';
import type { Canvas } from '@/storage/types';

const CURSOR_PROFILE = 'https://jsonapi.org/profiles/ethanresnick/cursor-pagination/';
const CONTENT_TYPE = `application/vnd.api+json; profile="${CURSOR_PROFILE}"`;
const DEFAULT_SIZE = 50;
const MAX_SIZE = 200;

/** JSON:API のエラー。cursor-pagination プロファイルが決めている type は `type` に入れる。 */
class ApiProblem extends HttpError {
  constructor(
    status: number,
    readonly title: string,
    detail: string,
    readonly extra: { type?: string; parameter?: string; meta?: Record<string, unknown> } = {},
  ) {
    super(status, detail);
  }
}

function errorResponse(status: number, title: string, detail: string, extra: ApiProblem['extra'] = {}): Response {
  const err = {
    status: String(status),
    title,
    detail,
    ...(extra.type ? { links: { type: [extra.type] } } : {}),
    ...(extra.parameter ? { source: { parameter: extra.parameter } } : {}),
    ...(extra.meta ? { meta: extra.meta } : {}),
  };
  return new Response(JSON.stringify({ errors: [err] }), { status, headers: { 'Content-Type': CONTENT_TYPE } });
}

const TITLES: Record<number, string> = {
  400: '要求が正しくありません',
  401: '認証が必要です',
  403: '許可されていません',
  404: '見つかりません',
  500: 'サーバの内部エラー',
};

/** 認証や想定外の失敗も JSON:API の形で返す（入口の外側 = withProjectRead が使う）。 */
const jsonApiErrors = (status: number, message: string) => errorResponse(status, TITLES[status] ?? 'エラー', message);

/** カーソルは (更新時刻, コマ ID) の組を base64url にしたもの。中身は呼び出し側に意味を持たせない。 */
function encodeCursor(t: string, id: string): string {
  const bytes = new TextEncoder().encode(JSON.stringify([t, id]));
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

function decodeCursor(v: string): { t: string; id: string } | null {
  try {
    const bin = atob(v.replaceAll('-', '+').replaceAll('_', '/'));
    const j = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))));
    return Array.isArray(j) && typeof j[0] === 'string' && typeof j[1] === 'string' ? { t: j[0], id: j[1] } : null;
  } catch {
    return null;
  }
}

const ALLOWED = new Set(['page[size]', 'page[after]', 'filter[updatedSince]', 'filter[approved]', 'sort']);

function readQuery(params: URLSearchParams) {
  for (const k of params.keys()) {
    if (k === 'page[before]' || k === 'page[last]') {
      throw new ApiProblem(400, '範囲指定のページ送りには対応していません', `${k} は使えません。page[after] で先へ進んでください`, {
        type: `${CURSOR_PROFILE}unsupported-pagination`,
        parameter: k,
      });
    }
    if (!ALLOWED.has(k)) throw new ApiProblem(400, '未対応のクエリです', `${k} は使えません`, { parameter: k });
  }

  let size = DEFAULT_SIZE;
  const rawSize = params.get('page[size]');
  if (rawSize !== null) {
    if (!/^[1-9]\d*$/.test(rawSize)) throw new ApiProblem(400, 'page[size] が正しくありません', '1 以上の整数にしてください', { parameter: 'page[size]' });
    size = Number(rawSize);
    if (size > MAX_SIZE) {
      throw new ApiProblem(400, 'ページの大きさが上限を超えています', `page[size] は ${MAX_SIZE} 以下にしてください`, {
        type: `${CURSOR_PROFILE}max-size-exceeded`,
        parameter: 'page[size]',
        meta: { page: { maxSize: MAX_SIZE } },
      });
    }
  }

  const rawAfter = params.get('page[after]');
  const after = rawAfter === null ? null : decodeCursor(rawAfter);
  if (rawAfter !== null && !after) throw new ApiProblem(400, 'page[after] が正しくありません', '前のページの meta.page.cursor をそのまま渡してください', { parameter: 'page[after]' });

  const rawSince = params.get('filter[updatedSince]');
  let since: string | null = null;
  if (rawSince !== null) {
    const d = new Date(rawSince);
    if (Number.isNaN(d.getTime())) throw new ApiProblem(400, 'filter[updatedSince] が正しくありません', 'ISO 8601 の日時にしてください（例: 2026-11-12T05:00:00Z）', { parameter: 'filter[updatedSince]' });
    // canvases.updated_at と同じ形にそろえる（文字列のまま大小を比べるため）
    since = d.toISOString();
  }

  const rawApproved = params.get('filter[approved]');
  if (rawApproved !== null && rawApproved !== 'true' && rawApproved !== 'false') {
    throw new ApiProblem(400, 'filter[approved] が正しくありません', 'true か false にしてください', { parameter: 'filter[approved]' });
  }

  const sort = params.get('sort');
  if (sort !== null && sort !== 'updatedAt') {
    throw new ApiProblem(400, '未対応の並びです', 'sort は updatedAt（更新の古い順）だけです', { parameter: 'sort' });
  }

  return { size, after, since, approved: rawApproved === 'true' };
}

/**
 * 書き出しの形式の行を、コマ（ページ）単位で取り出す。外部のシステムが、全件も差分も同じ形で取れる。
 *
 *   GET /api/v1/projects/{id}/export-profiles/{profileId}/pages?page[size]=50&page[after]=<cursor>&filter[updatedSince]=<ISO 8601>
 *
 * JSON:API 1.1 ＋ cursor-pagination プロファイル。リソースは 1 コマで、**そのコマの今の行を全部**持つ。
 * 受け取る側の規則は 1 つだけ:「返ってきたコマごとに、保存していたそのコマの行を `rows` で置き換える」。
 * 削除したコマと、承認で外れたコマは `rows: []`（と meta の印）で返るので、同じ規則で消える。
 * 字・領域・段階の変更はどれも canvases.updated_at を進めるので、字ごとの削除記録は要らない。
 * 行は人が確認した注記（fixed / rejected）だけ。並びは更新の古い順（同時刻ならコマ ID 順）。
 */
export const GET = withProjectRead(async (req, ctx, route) => {
  try {
    const { id, profileId } = await route.params;
    const { project } = await requireProjectRole(ctx, id, 'viewer');
    const profile = project.exportProfiles?.find((p) => p.id === profileId);
    if (!profile) throw new ApiProblem(404, '書き出しの形式が見つかりません', `形式 ${profileId} はこのプロジェクトにありません`);

    const url = new URL(req.url);
    const q = readQuery(url.searchParams);

    const changes = await ctx.repo.listCanvasChanges(id, q.since, q.after, q.size);
    const live = changes.flatMap((c) => (c.deleted ? [] : [c.canvas]));
    // filter[approved]=true で承認されていないコマは、行を出さずに印だけ付けて返す（前に承認されていた行を消させるため）
    const isWithheld = (c: Canvas) => q.approved && c.status !== 'approved';
    const targets = live.filter((c) => !isWithheld(c));
    const readings = needsReadings(profile) ? await loadReadings(req) : {};
    const { items, sources } = await buildExportItems(ctx, live, targets, { onlyVerified: true, withMeta: true });
    const rowsByCanvas = new Map(
      items.map((it) => [
        it.canvasId,
        exportRows(profile, it, (it.sourceId ? (sources[it.sourceId] as ExportSourceInfo | undefined) : undefined) ?? null, project.fields, readings),
      ]),
    );

    const data = changes.map((c) => {
      const cursor = { page: { cursor: encodeCursor(c.t, c.id) } };
      if (c.deleted) {
        return { type: 'pages', id: c.id, attributes: { rows: [], updatedAt: c.t }, meta: { ...cursor, deleted: true } };
      }
      const cv = c.canvas;
      const withheld = isWithheld(cv);
      return {
        type: 'pages',
        id: c.id,
        attributes: {
          label: cv.label,
          sourceId: cv.sourceId,
          sortOrder: cv.sortOrder,
          iiifCanvasId: cv.iiifCanvasId,
          imageUrl: cv.imageUrl,
          status: cv.status,
          revision: cv.revision,
          updatedAt: cv.updatedAt,
          rows: rowsByCanvas.get(c.id) ?? [],
        },
        meta: { ...cursor, ...(withheld ? { withheld: true } : {}) },
      };
    });

    const next = new URL(url);
    const last = changes[changes.length - 1];
    if (last) next.searchParams.set('page[after]', encodeCursor(last.t, last.id));
    const body = {
      jsonapi: { version: '1.1', profile: [CURSOR_PROFILE] },
      meta: { header: profileHeader(profile), unit: profile.unit },
      data,
      links: { self: url.toString(), next: changes.length >= q.size ? next.toString() : null },
    };
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': CONTENT_TYPE } });
  } catch (e) {
    if (e instanceof ApiProblem) return errorResponse(e.status, e.title, e.message, e.extra);
    if (e instanceof HttpError) return jsonApiErrors(e.status, e.message);
    throw e;
  }
}, { errors: jsonApiErrors });
