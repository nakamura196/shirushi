/**
 * REST API の共通部分のうち、Next に依存しないもの。
 * Next の route (lib/api.ts) と、Hono の API の Worker (workers/api) の両方が使う。
 * 資格情報の扱いの説明は lib/api.ts の冒頭にある。
 */

import { HttpError } from '@/auth/http-error';
import { verifySessionToken } from '@/auth/session-token';
import { satisfiesRole } from '@/domain/access';
import { MACHINE_VERDICTS, type MachineReview, type Repository, type Role, type User } from '@/storage/types';
import { hashApiKey, isProjectKey, keyFromRequest } from './apikey';

export { HttpError };

export interface ApiContext {
  user: User;
  repo: Repository;
  via: 'apikey' | 'session';
}

export function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

/**
 * 認証・権限・想定外の失敗を返す書き方。既定は `{ error }`。
 * JSON:API の入口 (export-profiles/…/pages) は `{ errors: [...] }` を渡し、
 * 401・403・500 も含めてすべて同じ形で返す。
 */
export type ErrorWriter = (status: number, message: string) => Response;

export function apiError(
  status: number,
  message: string,
  extra?: Record<string, unknown>,
): Response {
  return jsonResponse({ error: message, ...extra }, status);
}

/** 連携用キーで通ったときの文脈。人はいない。読めるのは `projectKeyFor` のプロジェクトだけ。 */
interface ProjectKeyContext {
  user: null;
  repo: Repository;
  via: 'projectkey';
  projectKeyFor: string;
}

/** API の呼び出し側が渡す、DB と「セッション Cookie から利用者を引く方法」。 */
export interface ApiConnection {
  repo: Repository;
  /** Next は auth/index.ts の sessionUser、Hono は userFromSessionToken を使う。 */
  sessionUser: (repo: Repository) => Promise<User | null>;
}

/**
 * セッション Cookie の値から利用者を引く (Next に依存しない版)。
 * 世代番号の照合は auth/index.ts の sessionUser と同じ規則。
 */
export async function userFromSessionToken(
  repo: Repository,
  token: string | undefined,
  secret: string,
): Promise<User | null> {
  const session = token ? verifySessionToken(token, secret) : null;
  if (!session?.userId) return null;
  const user = await repo.findUser(session.userId);
  return user && user.sessionVersion === session.sessionVersion ? user : null;
}

/** 資格情報から利用者を決める。API キーがあればそれを、無ければセッション Cookie を使う。 */
export async function authenticate(
  request: Request,
  { repo, sessionUser }: ApiConnection,
): Promise<ApiContext | ProjectKeyContext | null> {

  const key = keyFromRequest(request.headers);
  if (key && isProjectKey(key)) {
    const row = await repo.findProjectApiKeyByHash(hashApiKey(key));
    if (!row) return null;
    await repo.touchProjectApiKey(row.id, row.lastUsedAt);
    return { user: null, repo, via: 'projectkey', projectKeyFor: row.projectId };
  }
  if (key) {
    const hash = hashApiKey(key);
    const user = await repo.findUserByApiKeyHash(hash);
    if (!user) return null;
    await repo.touchApiKey(hash);
    return { user, repo, via: 'apikey' };
  }

  const user = await sessionUser(repo);
  return user ? { user, repo, via: 'session' } : null;
}

/**
 * 別のサイトから、ログイン中の人の Cookie を使って書き込ませる攻撃 (CSRF) を断る。
 *
 * Cookie の SameSite=Lax は、別ドメインからの送信は止めるが、`*.ldas.jp` のように
 * 同じドメインの別のサブドメインからの送信は止めない。そちらのサイトが乗っ取られると、
 * ここへの書き込みが本人の名前で通ってしまう。そこで送信元 (Origin) を確かめる。
 * Origin を付けないのはブラウザ以外の道具だけなので、付いていない場合は通す。
 */
export function isForeignOrigin(request: Request): boolean {
  if (request.method === 'GET' || request.method === 'HEAD') return false;
  const origin = request.headers.get('origin');
  if (!origin) return false;
  let host: string;
  try {
    host = new URL(origin).host;
  } catch {
    return true; // "Origin: null" (サンドボックスの iframe など)
  }
  return ![
    new URL(request.url).host,
    request.headers.get('host'),
    request.headers.get('x-forwarded-host'),
  ].includes(host);
}

/** `withOptionalAuth` の文脈。未ログインなら `user` が null。 */
export interface ReadContext {
  user: User | null;
  repo: Repository;
  via: ApiContext['via'] | 'anonymous' | 'projectkey';
  /** 連携用キーで通ったとき、そのキーのプロジェクト。 */
  projectKeyFor?: string;
}

export type ApiMode = 'auth' | 'optional' | 'projectRead';

/**
 * 認証・送信元の確認・例外 → HTTP の変換をまとめて、処理を 1 つ走らせる。
 * Next の route (lib/api.ts) と Hono の Worker (workers/api) の共通の入口。
 * `connect` は DB と、セッション Cookie から利用者を引く方法を返す。取り出し方が違うので、そこだけ呼び出し側に任せる。
 */
export async function runApi<C extends ReadContext>(
  request: Request,
  connect: () => Promise<ApiConnection>,
  mode: ApiMode,
  handler: (ctx: C) => Promise<Response>,
  fail: ErrorWriter = apiError,
): Promise<Response> {
  let ctx: ReadContext | null;
  try {
    const conn = await connect();
    ctx = await authenticate(request, conn);
    if (!ctx && mode === 'optional' && !keyFromRequest(request.headers)) {
      ctx = { user: null, repo: conn.repo, via: 'anonymous' };
    }
  } catch (e) {
    console.error('[api] auth', e);
    return fail(500, 'Internal error');
  }
  if (!ctx) {
    return fail(401, 'ログイン、または API キー (Authorization: Bearer <key>) が必要です');
  }
  if (ctx.via === 'projectkey') {
    if (mode !== 'projectRead') {
      return fail(401, 'プロジェクトの連携用キーは、この入口では使えません (書き出しの入口だけで使えます)');
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return fail(403, 'プロジェクトの連携用キーは読み取り専用です');
    }
  }
  // API キーは Cookie と違って自動で付かないので、ここで止めるのはセッションだけ。
  if (ctx.via === 'session' && isForeignOrigin(request)) {
    return fail(403, '別のサイトからの送信は受け付けません');
  }
  try {
    return await handler(ctx as C);
  } catch (e) {
    if (e instanceof HttpError) return fail(e.status, e.message);
    console.error('[api] unhandled', e);
    return fail(500, 'Internal error');
  }
}

/**
 * そのプロジェクトに対して十分な権限があるか。
 * **権限がない場合も 404 で返す。** 403 だと「その ID は存在する」ことが漏れる。
 */
export async function requireProjectRole(ctx: ReadContext, projectId: string, min: Role) {
  const project = await ctx.repo.findProject(projectId);
  if (!project) throw new HttpError(404, 'プロジェクトが見つかりません');
  if (ctx.via === 'projectkey') {
    // 連携用キーは、自分のプロジェクトを閲覧者として読むだけ。
    if (ctx.projectKeyFor !== projectId || !satisfiesRole('viewer', project.visibility, min, false)) {
      throw new HttpError(404, 'プロジェクトが見つかりません');
    }
    return { project, role: 'viewer' as Role };
  }
  const role = ctx.user ? await ctx.repo.roleOf(projectId, ctx.user.id) : null;
  // 判定は domain/access.ts が唯一の規則 (画面側 auth/index.ts と共用)。
  if (!satisfiesRole(role, project.visibility, min, ctx.user?.isAdmin)) {
    throw new HttpError(404, 'プロジェクトが見つかりません');
  }
  return { project, role };
}

/** コマ経由で権限を解決する。 */
export async function requireCanvasRole(ctx: ReadContext, canvasId: string, min: Role) {
  const canvas = await ctx.repo.findCanvas(canvasId);
  if (!canvas) throw new HttpError(404, 'コマが見つかりません');
  const { project, role } = await requireProjectRole(ctx, canvas.projectId, min);
  return { canvas, project, role };
}

/** JSON ボディを読む。壊れていたら 400。 */
export async function readJson(request: Request): Promise<Record<string, unknown>> {
  try {
    const body = await request.json();
    return body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  } catch {
    throw new HttpError(400, 'リクエストボディは JSON である必要があります');
  }
}

export function requireString(body: Record<string, unknown>, key: string): string {
  const v = body[key];
  if (typeof v !== 'string' || !v) throw new HttpError(400, `${key} は必須です`);
  return v;
}

export function optionalString(body: Record<string, unknown>, key: string): string | undefined {
  const v = body[key];
  return typeof v === 'string' ? v : undefined;
}

export function requirePositiveInt(body: Record<string, unknown>, key: string): number {
  const v = body[key];
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) {
    throw new HttpError(400, `${key} は正の数値である必要があります`);
  }
  return Math.round(v);
}

/**
 * bbox の検証。原寸ピクセルの整数 4 個で x1<x2 かつ y1<y2 であること。
 * ここを通さない座標を DB に入れると、後段の表示・切り出しが静かに壊れる。
 */
export function requireBox(v: unknown, where: string): [number, number, number, number] {
  if (!Array.isArray(v) || v.length !== 4 || v.some((n) => typeof n !== 'number' || !isFinite(n))) {
    throw new HttpError(400, `${where}: b は [x1, y1, x2, y2] の数値 4 個である必要があります`);
  }
  const b = v.map((n) => Math.round(n as number)) as [number, number, number, number];
  if (b[2] <= b[0] || b[3] <= b[1]) {
    throw new HttpError(400, `${where}: b は x1 < x2 かつ y1 < y2 である必要があります`);
  }
  return b;
}

/**
 * body.machine (1 件の追加) / kaos[].m (一括投入) が、機械の意見として有効な形か確かめる。
 * 壊れていれば無視する。**判定ではなく材料**なので、ここで provenance は動かさない。
 */
export function machineOf(v: unknown): MachineReview | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const m = v as Record<string, unknown>;
  if (typeof m.verdict !== 'string' || !MACHINE_VERDICTS.includes(m.verdict as MachineReview['verdict'])) {
    return undefined;
  }
  return {
    verdict: m.verdict as MachineReview['verdict'],
    conf: typeof m.conf === 'number' ? m.conf : null,
    reason: typeof m.reason === 'string' ? m.reason : null,
    by: typeof m.by === 'string' ? m.by : null,
    at: typeof m.at === 'string' ? m.at : null,
  };
}
