/**
 * 画像 CORS プロキシ。
 *
 * このアプリは画像を保存せず URL だけを持つので、「配信元が
 * Access-Control-Allow-Origin を返さない」だけで推論が一切できなくなる
 * (canvas が汚染されてピクセルを読めない)。それを回避するための薄い中継。
 *
 *   GET /?url=<encodeURIComponent した画像 URL>
 *
 * 開放プロキシにすると帯域の踏み台にされるので、**許可ホストのリスト制**にする。
 * 許可リストは wrangler.jsonc の vars.ALLOWED_HOSTS (カンマ区切り) で与える。
 *   例: "*.example.ac.jp,iiif.example.org,*.dl.ndl.go.jp"
 *
 * 配信元のリダイレクトも 1 回ずつ同じ検査にかける。任せてたどると、許可ホストに
 * 「任意の URL へ飛ばすページ」が 1 つあるだけで開放プロキシと同じになるため。
 */

/**
 * 応答の置き場。Workers では Cloudflare のキャッシュを使う。
 * `put` は待たない。待つ手段 (ctx.waitUntil) は呼ぶ側が包む。
 */
export interface ProxyCache {
  match(key: Request): Promise<Response | undefined>;
  put(key: Request, res: Response): void;
}

export interface Env {
  /** カンマ区切りの許可ホスト。先頭 "*." でサブドメインワイルドカード */
  ALLOWED_HOSTS: string;
  /** カンマ区切りの許可オリジン。"*" なら全許可 (既定) */
  ALLOWED_ORIGINS?: string;
}

/**
 * 中継してよい content-type。HTML などを中継すると別種の踏み台になる。
 * image/* でまとめないのは SVG を通さないため。SVG は中にスクリプトを書けて、
 * プロキシの URL で開くとプロキシのドメイン上で動いてしまう。
 * image/jpg と image/pjpeg は正式な名前ではないが、返す配信元がある。
 */
const ALLOWED_CONTENT_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/pjpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
  "image/tiff",
  "image/jp2",
]);

/** 中継する応答すべてに付ける。種類の推測を止め、直接開かれてもスクリプトを動かさない。 */
const SECURITY_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'; sandbox",
};

/** たどるリダイレクトの上限。これを超えたら配信元の不調として断る。 */
const MAX_REDIRECTS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/** 中継サイズの上限 (100 MB)。IIIF の原寸でもこれを超えることはまず無い。 */
const MAX_BYTES = 100 * 1024 * 1024;

/** 通ったバイト数が max を超えたら、ストリームをエラーで止める。 */
function limitBytes(max: number): TransformStream<Uint8Array, Uint8Array> {
  let seen = 0;
  return new TransformStream({
    transform(chunk, controller) {
      seen += chunk.byteLength;
      if (seen > max) {
        controller.error(new Error("image exceeds the size limit"));
        return;
      }
      controller.enqueue(chunk);
    },
  });
}

function isAllowedContentType(contentType: string | null): boolean {
  const base = (contentType ?? "").split(";")[0].trim().toLowerCase();
  return ALLOWED_CONTENT_TYPES.has(base);
}

function hostMatches(host: string, pattern: string): boolean {
  const p = pattern.trim().toLowerCase();
  if (!p) return false;
  if (p.startsWith("*.")) {
    const suffix = p.slice(1); // ".example.com"
    return host === p.slice(2) || host.endsWith(suffix);
  }
  return host === p;
}

/**
 * 内部ネットワークへの中継を防ぐ (SSRF 対策)。
 * Workers から社内網に到達することは通常ないが、多層防御として弾いておく。
 */
function isPrivateTarget(url: URL): boolean {
  const h = url.hostname.toLowerCase();
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local")) return true;
  if (h === "metadata.google.internal") return true;
  // IPv4 リテラル
  const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 169 && b === 254) return true; // link-local (クラウドのメタデータ)
    return false;
  }
  // IPv6 リテラル
  if (h.startsWith("[")) {
    const v6 = h.slice(1, -1);
    if (v6 === "::1" || v6.startsWith("fc") || v6.startsWith("fd") || v6.startsWith("fe80"))
      return true;
  }
  return false;
}

/** 取りに行ってよい URL か。最初の URL とリダイレクト先の両方に同じ検査をかける。 */
function targetProblem(url: URL, env: Env): { status: number; message: string } | null {
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return { status: 400, message: "http / https のみ中継します。" };
  }
  if (isPrivateTarget(url)) {
    return { status: 403, message: "内部ネットワーク宛の URL は中継しません。" };
  }
  const allowList = (env.ALLOWED_HOSTS ?? "").split(",").filter(Boolean);
  const host = url.hostname.toLowerCase();
  if (!allowList.some((p) => hostMatches(host, p))) {
    return {
      status: 403,
      message: `${host} は許可ホストに登録されていません。管理者に ALLOWED_HOSTS への追加を依頼してください。`,
    };
  }
  return null;
}

function corsHeaders(env: Env, origin: string | null): Record<string, string> {
  const allowed = (env.ALLOWED_ORIGINS ?? "*").split(",").map((s) => s.trim());
  const allowOrigin =
    allowed.includes("*") || !origin ? "*" : allowed.includes(origin) ? origin : "null";
  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
    "Access-Control-Allow-Headers": "Range",
    "Access-Control-Expose-Headers": "Content-Length, Content-Type, Content-Range",
    Vary: "Origin",
  };
}

function deny(status: number, message: string, env: Env, origin: string | null): Response {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...corsHeaders(env, origin) },
  });
}

export async function handleProxy(
  request: Request,
  env: Env,
  cache: ProxyCache,
  userAgent = "shiryo-studio-img-proxy/1.0 (+https://github.com/hi-ut)",
  maxBytes = MAX_BYTES,
): Promise<Response> {
  const origin = request.headers.get("Origin");
  const cors = corsHeaders(env, origin);

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: cors });
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    return deny(405, "GET / HEAD のみ受け付けます。", env, origin);
  }

  const target = new URL(request.url).searchParams.get("url");
  if (!target) return deny(400, "url パラメータが必要です。", env, origin);

  let upstream: URL;
  try {
    upstream = new URL(target);
  } catch {
    return deny(400, "url の形式が不正です。", env, origin);
  }
  const problem = targetProblem(upstream, env);
  if (problem) return deny(problem.status, problem.message, env, origin);

  // 同じ画像を何度も取りに行かないよう Cloudflare のキャッシュに載せる。
  // キーは正規化した上流 URL (リクエスト元のヘッダに依存させない)。
  const cacheKey = new Request(upstream.toString(), { method: "GET" });
  const hit = await cache.match(cacheKey);
  // 種類の検査を強める前に保存された SVG が残っていても返さない
  if (hit && isAllowedContentType(hit.headers.get("Content-Type"))) {
    const h = new Headers(hit.headers);
    for (const [k, v] of Object.entries({ ...SECURITY_HEADERS, ...cors })) h.set(k, v);
    h.set("X-Proxy-Cache", "HIT");
    return new Response(request.method === "HEAD" ? null : hit.body, { status: hit.status, headers: h });
  }

  let res: Response;
  let current = upstream;
  for (let redirects = 0; ; redirects++) {
    try {
      res = await fetch(current.toString(), {
        method: "GET",
        headers: {
          // 配信元によっては UA / Referer を見るので最低限を付ける
          "User-Agent": userAgent,
          Accept: "image/*,*/*;q=0.8",
        },
        redirect: "manual",
      });
    } catch {
      return deny(502, "配信元に接続できませんでした。", env, origin);
    }
    if (!REDIRECT_STATUSES.has(res.status)) break;

    await res.body?.cancel();
    if (redirects >= MAX_REDIRECTS) {
      return deny(502, "配信元のリダイレクトが多すぎます。", env, origin);
    }
    const location = res.headers.get("Location");
    let next: URL;
    try {
      if (!location) throw new Error("no location");
      next = new URL(location, current);
    } catch {
      return deny(502, "配信元のリダイレクト先が不正です。", env, origin);
    }
    const nextProblem = targetProblem(next, env);
    if (nextProblem) return deny(nextProblem.status, nextProblem.message, env, origin);
    current = next;
  }

  if (!res.ok) {
    return deny(res.status === 404 ? 404 : 502, `配信元が ${res.status} を返しました。`, env, origin);
  }

  const ct = res.headers.get("Content-Type") ?? "";
  if (!isAllowedContentType(ct)) {
    await res.body?.cancel();
    return deny(415, `対応していない種類は中継しません (${ct || "content-type 不明"})。`, env, origin);
  }
  const len = Number(res.headers.get("Content-Length") ?? "0");
  if (len > maxBytes) {
    await res.body?.cancel();
    return deny(413, "画像が大きすぎます。", env, origin);
  }
  // Content-Length は無いことも偽ることもある。流れたバイト数でも数え、上限を超えたら打ち切る
  // (打ち切った応答はキャッシュにも残らない)。
  const body = res.body?.pipeThrough(limitBytes(maxBytes)) ?? null;

  const headers = new Headers();
  headers.set("Content-Type", ct);
  const cl = res.headers.get("Content-Length");
  if (cl) headers.set("Content-Length", cl);
  // 上流の Cache-Control は無視し、こちらで一定期間持つ
  headers.set("Cache-Control", "public, max-age=86400, s-maxage=604800");
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) headers.set(k, v);

  const cacheable = new Response(body, { status: 200, headers });
  cache.put(cacheKey, cacheable.clone());

  for (const [k, v] of Object.entries(cors)) headers.set(k, v);
  headers.set("X-Proxy-Cache", "MISS");
  return new Response(request.method === "HEAD" ? null : cacheable.body, { status: 200, headers });
}
