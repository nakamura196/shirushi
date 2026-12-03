import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  bitmapToCanvasScale,
  clearImageCache,
  fetchImageBlob,
  ImageFetchError,
  displayImageUrl,
  isLargeImage,
  loadBitmapForCanvas,
  loadRegionForCanvas,
  RegionTooLargeError,
  regionTransforms,
  scaleXyxy,
} from "./image";

// clioimg の歴代亀鑑 上 1 コマ目 (2026-10-06 実測)。
// マニフェストと info.json は 9184×7239 だが、full/full は 5000×3941 に縮めて返す。
const CLIO_CANVAS = { width: 9184, height: 7239 };
const CLIO_BITMAP = { width: 5000, height: 3941 };

function expectBoxClose(actual: readonly number[], expected: readonly number[], digits = 6) {
  expect(actual).toHaveLength(4);
  actual.forEach((v, i) => expect(v).toBeCloseTo(expected[i], digits));
}

describe("bitmapToCanvasScale / scaleXyxy", () => {
  it("取れた画像の座標をコマの座標に戻す", () => {
    const k = bitmapToCanvasScale(CLIO_BITMAP, CLIO_CANVAS);
    expect(scaleXyxy([0, 0, 5000, 3941], k)).toEqual([0, 0, 9184, 7239]);
  });

  it("縦と横の倍率を別々に持つ (丸めで縦横比がわずかにずれても端が合う)", () => {
    const k = bitmapToCanvasScale(CLIO_BITMAP, CLIO_CANVAS);
    expect(k.kx).not.toBe(k.ky);
    expect(scaleXyxy([5000, 3941, 5000, 3941], k)).toEqual([9184, 7239, 9184, 7239]);
  });

  it("寸法が同じなら何も変えない (画面から登録したコマ)", () => {
    const k = bitmapToCanvasScale(CLIO_CANVAS, CLIO_CANVAS);
    expect(k).toEqual({ kx: 1, ky: 1 });
    expect(scaleXyxy([1.5, 2, 3, 4.25], k)).toEqual([1.5, 2, 3, 4.25]);
  });

  it("元の配列を書き換えない", () => {
    const b: [number, number, number, number] = [10, 20, 30, 40];
    scaleXyxy(b, { kx: 2, ky: 3 });
    expect(b).toEqual([10, 20, 30, 40]);
  });
});

describe("loadBitmapForCanvas", () => {
  let bitmapSize = CLIO_BITMAP;

  beforeEach(() => {
    clearImageCache();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(new Blob([new Uint8Array([0xff, 0xd8])], { type: "image/jpeg" }))),
    );
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async () => ({ width: bitmapSize.width, height: bitmapSize.height, close() {} })),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    bitmapSize = CLIO_BITMAP;
  });

  it("縮んだ画像: 推論結果 (画像の座標) をコマの座標に戻す — 文字検出・花押の保存", async () => {
    const { bitmap, toCanvas } = await loadBitmapForCanvas("https://example.org/a.jpg", CLIO_CANVAS);
    expect(bitmap.width).toBe(5000);
    // 画像の右下の文字は、コマでも右下にあるべき (換算しないと左上の 0.54 倍の位置に落ちる)
    expectBoxClose(toCanvas([4900, 3841, 5000, 3941]), [
      (4900 * 9184) / 5000,
      (3841 * 7239) / 3941,
      9184,
      7239,
    ]);
  });

  it("縮んだ画像: 保存済みの座標を画像の座標に直して渡す — 読みの候補", async () => {
    const { toBitmap } = await loadBitmapForCanvas("https://example.org/a.jpg", CLIO_CANVAS);
    // コマの右下隅の文字。換算しないと 5000px の画像の外を切り出してしまう
    const b = toBitmap([9000, 7000, 9184, 7239]);
    expect(b[2]).toBeLessThanOrEqual(5000 + 1e-9);
    expect(b[3]).toBeLessThanOrEqual(3941 + 1e-9);
    expectBoxClose(b, [(9000 * 5000) / 9184, (7000 * 3941) / 7239, 5000, 3941]);
  });

  it("toBitmap と toCanvas は往復で元に戻る", async () => {
    const { toBitmap, toCanvas } = await loadBitmapForCanvas("https://example.org/a.jpg", CLIO_CANVAS);
    const saved: [number, number, number, number] = [1234, 2345, 1400, 2500];
    expectBoxClose(toCanvas(toBitmap(saved)), saved);
  });

  it("実寸の画像: どちら向きも何も変えない", async () => {
    bitmapSize = CLIO_CANVAS;
    const { toBitmap, toCanvas } = await loadBitmapForCanvas("https://example.org/a.jpg", CLIO_CANVAS);
    expect(toCanvas([1, 2, 3, 4])).toEqual([1, 2, 3, 4]);
    expect(toBitmap([1, 2, 3, 4])).toEqual([1, 2, 3, 4]);
  });
});

/**
 * 再発防止: 画面側のコードが loadBitmap を直接呼ぶと、換算を忘れて座標がずれる
 * (2026-10-06 に「読みの候補」「花押を自動で探す」「文字検出」の 3 か所で起きた)。
 * 推論に画像を渡すときは loadBitmapForCanvas を使うこと。
 */
describe("画面側は loadBitmap を直接呼ばない", () => {
  const SRC = join(__dirname, "..");
  const UI_DIRS = ["app", "editor", "components"];

  function walk(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) return walk(p);
      return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [p] : [];
    });
  }

  it.each(UI_DIRS)("src/%s", (dir) => {
    const offenders = walk(join(SRC, dir))
      .filter((p) => /\bloadBitmap\s*\(/.test(readFileSync(p, "utf8")))
      .map((p) => relative(SRC, p));
    expect(offenders).toEqual([]);
  });

  it("エディタは 3 か所とも loadBitmapForCanvas を使っている", () => {
    const src = readFileSync(join(SRC, "app/[locale]/canvases/[id]/EditorClient.tsx"), "utf8");
    expect(src.match(/loadBitmapForCanvas\(/g)?.length).toBeGreaterThanOrEqual(3);
  });
});

describe("fetchImageBlob の失敗の案内", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("429 は時間をおく案内にする (CORS のせいにしない)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 429 })));
    const err = await fetchImageBlob("https://example.org/a.jpg").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ImageFetchError);
    expect((err as Error).message).toContain("429");
    expect((err as Error).message).toContain("時間をおいて");
    expect((err as Error).message).not.toContain("CORS");
  });

  it("そのほかの応答は状態コードをそのまま示す", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 503 })));
    await expect(fetchImageBlob("https://example.org/a.jpg")).rejects.toThrow("配信元の応答: 503");
  });

  it("応答を読めなかったときだけ CORS の可能性を伝える", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    await expect(fetchImageBlob("https://example.org/a.jpg")).rejects.toThrow("CORS");
  });
});

// The kyushu map on clioimg (2026-11-15): 49,867 × 39,101 px, Cantaloupe level 2.
const MAP_URL = "https://cantaloupe.lab.hi.u-tokyo.ac.jp/iiif/2/clioimg%2Fkyushu.tif/full/full/0/default.jpg";
const MAP = { width: 49867, height: 39101, iiifWidth: 49867, iiifHeight: 39101 };

describe("very large images", () => {
  it("treats the 50,000 px map as large and an ordinary page as not", () => {
    expect(isLargeImage(MAP)).toBe(true);
    expect(isLargeImage(CLIO_CANVAS)).toBe(false);
    // One side over the canvas limit is enough, even below the pixel count.
    expect(isLargeImage({ width: 20000, height: 1000 })).toBe(true);
    // The native size counts, not the (possibly shrunk) registered size.
    expect(isLargeImage({ width: 5000, height: 4000, iiifWidth: 50000, iiifHeight: 40000 })).toBe(true);
  });

  it("shows a scaled-down whole image for a large canvas, the original URL otherwise", () => {
    expect(displayImageUrl(MAP_URL, MAP)).toBe(
      "https://cantaloupe.lab.hi.u-tokyo.ac.jp/iiif/2/clioimg%2Fkyushu.tif/full/6000,/0/default.jpg",
    );
    expect(displayImageUrl(MAP_URL, CLIO_CANVAS)).toBe(MAP_URL);
    // Not IIIF: nothing to scale, so the URL is left alone.
    expect(displayImageUrl("https://example.org/a.jpg", MAP)).toBe("https://example.org/a.jpg");
  });

  it("maps region bitmap coordinates to canvas coordinates and back", () => {
    // A 2000 px wide region fetched at half size.
    const t = regionTransforms([10000, 8000, 12000, 9000], { width: 1000, height: 500 });
    expectBoxClose(t.toCanvas([0, 0, 1000, 500]), [10000, 8000, 12000, 9000]);
    expectBoxClose(t.toCanvas([100, 50, 200, 100]), [10200, 8100, 10400, 8200]);
    expectBoxClose(t.toBitmap([10200, 8100, 10400, 8200]), [100, 50, 200, 100]);
  });

  describe("loadRegionForCanvas", () => {
    let requested: string[] = [];
    let bitmapSize = { width: 1024, height: 1024 };
    beforeEach(() => {
      requested = [];
      vi.stubGlobal(
        "fetch",
        vi.fn(async (u: string) => {
          requested.push(u);
          return new Response(new Blob([new Uint8Array([0xff, 0xd8])], { type: "image/jpeg" }));
        }),
      );
      vi.stubGlobal(
        "createImageBitmap",
        vi.fn(async () => ({ width: bitmapSize.width, height: bitmapSize.height, close() {} })),
      );
    });
    afterEach(() => {
      vi.unstubAllGlobals();
      bitmapSize = { width: 1024, height: 1024 };
    });

    it("requests only the region, at native size, and returns transforms with its offset", async () => {
      const r = await loadRegionForCanvas(MAP_URL, MAP, [10000.4, 8000, 11024.4, 9024]);
      expect(requested).toEqual([
        "https://cantaloupe.lab.hi.u-tokyo.ac.jp/iiif/2/clioimg%2Fkyushu.tif/10000,8000,1025,1024/1025,/0/default.jpg",
      ]);
      expect(r.region).toEqual([10000, 8000, 11025, 9024]);
      expectBoxClose(r.toCanvas([0, 0, 10, 10]), [10000, 8000, 10000 + 10 * (1025 / 1024), 8010]);
    });

    it("clips the region to the image", async () => {
      const r = await loadRegionForCanvas(MAP_URL, MAP, [49000, 39000, 51000, 41000]);
      expect(r.region).toEqual([49000, 39000, 49867, 39101]);
    });

    it("refuses a region too large to hold as one bitmap", async () => {
      await expect(loadRegionForCanvas(MAP_URL, MAP, [0, 0, 20000, 20000])).rejects.toBeInstanceOf(
        RegionTooLargeError,
      );
      expect(requested).toEqual([]);
    });

  });
});
