// 中継の判断 (core.ts) のテスト。依存を増やさないよう Node 標準のテスト機能で書く。
// Node が .ts の型注釈を取り除いて読み込む (Node 22.18 以降)。
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

import { handleProxy } from "../src/core.ts";

const env = { ALLOWED_HOSTS: "a.example,*.b.example", ALLOWED_ORIGINS: "*" };
const noCache = { match: async () => undefined, put: () => {} };

const image = (type = "image/jpeg") =>
  new Response("img", { status: 200, headers: { "Content-Type": type } });
const redirect = (location, status = 302) =>
  new Response(null, { status, headers: location === null ? {} : { Location: location } });

const realFetch = globalThis.fetch;
let calls;
let routes;

beforeEach(() => {
  calls = [];
  routes = new Map();
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    const route = routes.get(url);
    if (!route) throw new Error(`想定外の取得先: ${url}`);
    return route();
  };
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

const get = (target, cache = noCache) =>
  handleProxy(new Request(`https://proxy.test/?url=${encodeURIComponent(target)}`), env, cache);

test("許可外のホストは取りに行かない", async () => {
  const res = await get("https://evil.example/a.jpg");
  assert.equal(res.status, 403);
  assert.equal(calls.length, 0);
});

test("許可ホストどうしのリダイレクトはたどる", async () => {
  routes.set("https://a.example/a.jpg", () => redirect("https://x.b.example/real.jpg"));
  routes.set("https://x.b.example/real.jpg", () => image());
  const res = await get("https://a.example/a.jpg");
  assert.equal(res.status, 200);
  assert.deepEqual(calls.map((c) => c.init.redirect), ["manual", "manual"]);
});

test("相対パスのリダイレクトを解決する", async () => {
  routes.set("https://a.example/dir/a.jpg", () => redirect("../b.jpg", 301));
  routes.set("https://a.example/b.jpg", () => image());
  assert.equal((await get("https://a.example/dir/a.jpg")).status, 200);
});

test("許可外へのリダイレクトは断り、その先へは取りに行かない", async () => {
  routes.set("https://a.example/a.jpg", () => redirect("https://evil.example/a.jpg"));
  const res = await get("https://a.example/a.jpg");
  assert.equal(res.status, 403);
  assert.deepEqual(calls.map((c) => c.url), ["https://a.example/a.jpg"]);
});

test("途中の経由地が許可外なら、最後が許可ホストでも断る", async () => {
  routes.set("https://a.example/1", () => redirect("https://evil.example/2"));
  routes.set("https://evil.example/2", () => redirect("https://a.example/3"));
  routes.set("https://a.example/3", () => image());
  assert.equal((await get("https://a.example/1")).status, 403);
  assert.equal(calls.length, 1);
});

test("内部ネットワーク宛へのリダイレクトは断る", async () => {
  routes.set("https://a.example/a.jpg", () => redirect("http://169.254.169.254/latest"));
  assert.equal((await get("https://a.example/a.jpg")).status, 403);
  assert.equal(calls.length, 1);
});

test("http / https 以外へのリダイレクトは断る", async () => {
  routes.set("https://a.example/a.jpg", () => redirect("ftp://a.example/a.jpg"));
  assert.equal((await get("https://a.example/a.jpg")).status, 400);
  assert.equal(calls.length, 1);
});

test("リダイレクトは 5 回までで打ち切る", async () => {
  for (let i = 0; i < 10; i++) {
    routes.set(`https://a.example/${i}`, () => redirect(`https://a.example/${i + 1}`));
  }
  assert.equal((await get("https://a.example/0")).status, 502);
  assert.equal(calls.length, 6);
});

test("ちょうど 5 回のリダイレクトは通す", async () => {
  for (let i = 0; i < 5; i++) {
    routes.set(`https://a.example/${i}`, () => redirect(`https://a.example/${i + 1}`));
  }
  routes.set("https://a.example/5", () => image());
  assert.equal((await get("https://a.example/0")).status, 200);
});

test("Location の無いリダイレクトは断る", async () => {
  routes.set("https://a.example/a.jpg", () => redirect(null));
  assert.equal((await get("https://a.example/a.jpg")).status, 502);
});

for (const type of ["image/svg+xml", "IMAGE/SVG+XML; charset=utf-8", "image/x-icon", "text/html", ""]) {
  test(`中継しない種類: ${type || "(無し)"}`, async () => {
    routes.set("https://a.example/a", () =>
      new Response("x", { status: 200, headers: type ? { "Content-Type": type } : {} }),
    );
    // 本文が文字列の Response は既定の種類が付くので、無しの場合は明示的に消す
    if (!type) {
      routes.set("https://a.example/a", () => {
        const r = new Response("x", { status: 200 });
        r.headers.delete("Content-Type");
        return r;
      });
    }
    assert.equal((await get("https://a.example/a")).status, 415);
  });
}

for (const type of ["image/jpeg", "image/jpg", "image/pjpeg", "image/png", "image/webp", "image/gif", "image/avif", "image/tiff", "image/jp2", "IMAGE/JPEG; q=1"]) {
  test(`中継する種類: ${type}`, async () => {
    routes.set("https://a.example/a", () => image(type));
    const res = await get("https://a.example/a");
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("Content-Type"), type);
  });
}

test("中継する応答に安全のためのヘッダを付ける", async () => {
  routes.set("https://a.example/a.jpg", () => image());
  const res = await get("https://a.example/a.jpg");
  assert.equal(res.headers.get("X-Content-Type-Options"), "nosniff");
  assert.equal(res.headers.get("Content-Security-Policy"), "default-src 'none'; sandbox");
  assert.equal(res.headers.get("Access-Control-Allow-Origin"), "*");
});

test("キャッシュの画像は取りに行かずに返し、安全のためのヘッダを付ける", async () => {
  const cache = { match: async () => image(), put: () => {} };
  const res = await get("https://a.example/a.jpg", cache);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("X-Proxy-Cache"), "HIT");
  assert.equal(res.headers.get("X-Content-Type-Options"), "nosniff");
  assert.equal(calls.length, 0);
});

test("キャッシュに残った SVG は返さない", async () => {
  const cache = { match: async () => image("image/svg+xml"), put: () => {} };
  routes.set("https://a.example/a.svg", () => image("image/svg+xml"));
  const res = await get("https://a.example/a.svg", cache);
  assert.equal(res.status, 415);
  assert.equal(res.headers.get("X-Proxy-Cache"), null);
});

test("Content-Length の無い応答も、上限を超えたら途中で打ち切る", async () => {
  const big = () => {
    const chunk = new Uint8Array(10);
    let n = 0;
    const stream = new ReadableStream({
      pull(c) {
        if (n++ < 5) c.enqueue(chunk);
        else c.close();
      },
    });
    return new Response(stream, { status: 200, headers: { "Content-Type": "image/jpeg" } });
  };
  routes.set("https://a.example/big.jpg", big);
  const puts = [];
  const cache = { match: async () => undefined, put: (k, r) => puts.push(r) };
  const req = new Request(`https://proxy.test/?url=${encodeURIComponent("https://a.example/big.jpg")}`);
  const res = await handleProxy(req, env, cache, undefined, 25);
  await assert.rejects(res.arrayBuffer());
  await assert.rejects(puts[0].arrayBuffer());

  routes.set("https://a.example/ok.jpg", big);
  const ok = await handleProxy(
    new Request(`https://proxy.test/?url=${encodeURIComponent("https://a.example/ok.jpg")}`), env, noCache, undefined, 50);
  assert.equal((await ok.arrayBuffer()).byteLength, 50);
});

test("Content-Length が上限を超えていれば取らずに 413", async () => {
  routes.set("https://a.example/huge.jpg", () =>
    new Response("x", { status: 200, headers: { "Content-Type": "image/jpeg", "Content-Length": "1000" } }));
  const res = await handleProxy(
    new Request(`https://proxy.test/?url=${encodeURIComponent("https://a.example/huge.jpg")}`), env, noCache, undefined, 100);
  assert.equal(res.status, 413);
});
