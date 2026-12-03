/**
 * 画像 URL からピクセルを取り出すための層。
 *
 * このアプリは画像を保存せず URL だけを持つ設計なので、
 * 「URL からブラウザ内にピクセルを持ってこられるか」がすべての前提になる。
 * 最大の落とし穴が CORS で、画像サーバが Access-Control-Allow-Origin を返さないと
 * canvas が汚染されてピクセルを読めず、推論が一切できない。
 *
 * そこで
 *   1. まず素直に CORS 付きで fetch する
 *   2. 失敗したら自前の img-proxy Worker 経由で取り直す
 * の 2 段構えにする。どちらも駄目なら、その画像は登録できないと明示的に伝える。
 */
import { proxiedImageUrl } from "./config";
import { iiifRegionUrl, iiifScaledUrl, type IiifInfo } from "./iiif";

export interface ImageMeta {
  width: number;
  height: number;
  /**
   * 登録時点の画像ハッシュ。差し替え・リンク切れの検知に使う。
   * Null for very large IIIF images, which are registered without downloading the full image.
   */
  sha256: string | null;
  /** 一覧用の data URI (数十 KB)。リンク切れ後も一覧が壊れないための保険 */
  thumbData: string;
  /** 実際に取得できた URL (プロキシ経由になった場合はその URL) */
  fetchedVia: "direct" | "proxy";
}

export class ImageFetchError extends Error {
  constructor(
    message: string,
    readonly url: string,
    readonly triedProxy: boolean,
  ) {
    super(message);
    this.name = "ImageFetchError";
  }
}

const RATE_LIMITED_MESSAGE =
  "画像の配信元への要求が多すぎるため、取得できませんでした（429）。少し時間をおいて、もう一度お試しください。";

/** プロキシが無いときの案内。応答が読めた失敗を CORS のせいにしない。 */
function directFailureMessage(status: number | null): string {
  if (status === 429) return RATE_LIMITED_MESSAGE;
  if (status !== null) return `画像を取得できませんでした（配信元の応答: ${status}）。`;
  return "画像を取得できませんでした。配信元が CORS を許可していない可能性があります（画像プロキシは未設定です）。";
}

/**
 * 画像を Blob として取得する。直接取得に失敗したらプロキシを試す。
 * どちらも駄目なら ImageFetchError を投げる (呼び出し側で理由を出し分けられるように)。
 */
export async function fetchImageBlob(
  url: string,
): Promise<{ blob: Blob; via: "direct" | "proxy" }> {
  // 配信元が返した状態コード。null は応答を読めなかった場合 (CORS で弾かれた・通信の失敗)
  let directStatus: number | null = null;
  try {
    const res = await fetch(url, { mode: "cors", credentials: "omit" });
    if (res.ok) return { blob: await res.blob(), via: "direct" };
    directStatus = res.status;
  } catch {
    /* CORS で弾かれた場合もここに来る。プロキシで再試行する */
  }

  const proxy = proxiedImageUrl(url);
  if (!proxy) {
    throw new ImageFetchError(directFailureMessage(directStatus), url, false);
  }
  try {
    const res = await fetch(proxy, { mode: "cors", credentials: "omit" });
    if (!res.ok) {
      if (res.status === 429) throw new ImageFetchError(RATE_LIMITED_MESSAGE, url, true);
      throw new ImageFetchError(
        `画像プロキシが ${res.status} を返しました。許可ドメインに登録されていない可能性があります。`,
        url,
        true,
      );
    }
    return { blob: await res.blob(), via: "proxy" };
  } catch (e) {
    if (e instanceof ImageFetchError) throw e;
    throw new ImageFetchError("画像プロキシ経由でも取得できませんでした。", url, true);
  }
}

async function sha256Hex(buf: ArrayBuffer): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", buf);
  return Array.from(new Uint8Array(d))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** ImageBitmap を長辺 max px のサムネイル data URI (JPEG) にする。 */
export async function makeThumbData(bitmap: ImageBitmap, max = 320, quality = 0.7): Promise<string> {
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, 0, 0, w, h);
  const blob = await canvas.convertToBlob({ type: "image/jpeg", quality });
  return await new Promise<string>((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result as string);
    fr.onerror = () => reject(new Error("サムネイルの生成に失敗しました"));
    fr.readAsDataURL(blob);
  });
}

/**
 * コマ登録時に一度だけ走る。寸法・ハッシュ・サムネイルをまとめて得る。
 * ここで取得できなかった画像は、そもそも推論も編集もできないので登録させない。
 */
export async function probeImage(url: string): Promise<ImageMeta> {
  const { blob, via } = await fetchImageBlob(url);
  const buf = await blob.arrayBuffer();
  const [sha256, bitmap] = await Promise.all([
    sha256Hex(buf),
    createImageBitmap(new Blob([buf], { type: blob.type || "image/jpeg" })),
  ]);
  try {
    const thumbData = await makeThumbData(bitmap);
    return { width: bitmap.width, height: bitmap.height, sha256, thumbData, fetchedVia: via };
  } finally {
    bitmap.close();
  }
}

/**
 * 取得済みの Blob をメモリに保持する。
 *
 * ImageBitmap はワーカに渡すと所有権が移って再利用できないので、
 * 「1 文字だけ読み直す」たびにネットワークから取り直すことになってしまう。
 * Blob を持っておけば createImageBitmap するだけで済む。
 * 保持するのは編集中の 1 コマぶんだけ (次のコマを開いたら捨てる)。
 */
let cache: { url: string; blob: Blob } | null = null;

export function clearImageCache(): void {
  cache = null;
}

async function cachedBlob(url: string): Promise<Blob> {
  if (cache?.url === url) return cache.blob;
  const { blob } = await fetchImageBlob(url);
  cache = { url, blob };
  return blob;
}

/**
 * 推論・編集で原寸ピクセルが要る時に使う。
 * 返した ImageBitmap の所有権は呼び出し側 (ワーカに渡すか close する)。
 */
export async function loadBitmap(url: string): Promise<ImageBitmap> {
  return await createImageBitmap(await cachedBlob(url));
}

/**
 * 取得した画像の座標 → コマ (canvas.width/height) の座標 の倍率。
 *
 * IIIF の配信元によっては、full/full や full/max が実寸より小さい画像を返す
 * (clioimg は幅 5000px に縮める。実寸 9184px のコマなら約 1.84 倍の差)。
 * 推論は取れた画像の上で動くので、結果をこの倍率で戻さないと注記がずれる。
 * 画面から登録したコマは取れた画像の寸法で登録されるので、倍率は 1 になる。
 */
export function bitmapToCanvasScale(
  bitmap: { width: number; height: number },
  canvas: { width: number; height: number },
): { kx: number; ky: number } {
  return { kx: canvas.width / bitmap.width, ky: canvas.height / bitmap.height };
}

/** 矩形 [x1, y1, x2, y2] を倍率で掛ける。逆向き (コマ → 画像) は 1/k を渡す。 */
export function scaleXyxy(
  b: readonly [number, number, number, number],
  { kx, ky }: { kx: number; ky: number },
): [number, number, number, number] {
  return [b[0] * kx, b[1] * ky, b[2] * kx, b[3] * ky];
}

type Xyxy = [number, number, number, number];

/**
 * コマの画像を推論用に読み込み、座標の換算もあわせて返す。
 * エディタで推論に画像を渡すときは、loadBitmap ではなく必ずこちらを使う
 * (image.test.ts が EditorClient.tsx の直接呼び出しを検査している)。
 *
 *  - toCanvas: 推論結果 (取れた画像の座標) → 保存する座標 (コマの座標)
 *  - toBitmap: 保存済みの座標 → 推論に渡す座標
 */
export async function loadBitmapForCanvas(
  url: string,
  canvas: { width: number; height: number },
): Promise<{
  bitmap: ImageBitmap;
  toCanvas: (b: Readonly<Xyxy>) => Xyxy;
  toBitmap: (b: Readonly<Xyxy>) => Xyxy;
}> {
  const bitmap = await loadBitmap(url);
  const k = bitmapToCanvasScale(bitmap, canvas);
  const inv = { kx: 1 / k.kx, ky: 1 / k.ky };
  return {
    bitmap,
    toCanvas: (b) => scaleXyxy(b, k),
    toBitmap: (b) => scaleXyxy(b, inv),
  };
}

// --- Very large images (e.g. 50,000 × 40,000 px maps) ------------------------------
//
// A browser cannot hold such an image as one bitmap (about 7.8 GB, far above the canvas and
// ImageBitmap limits). For these images we never download the full image:
//   - registration reads only info.json and a small thumbnail,
//   - the editor shows a scaled-down whole image under the original-size overlay,
//   - whole-image models (char and kao detection) are not offered in the browser; such images
//     are read by batch processing and the results imported,
//   - re-reading one char fetches only that char's region (IIIF region request).
// Every other image is read whole (its URL, or full/full · full/max), as before.

/** Above this many pixels, an image is treated as very large. */
export const LARGE_IMAGE_PIXELS = 100_000_000;
/** …or when either side exceeds this (the usual browser canvas limit). */
export const LARGE_IMAGE_SIDE = 16_384;
/** Width of the scaled-down whole image shown in the editor for very large images. */
export const OVERVIEW_WIDTH = 6000;
/** Largest region fetched as one bitmap (about 100 MB of RGBA). */
export const MAX_REGION_PIXELS = 25_000_000;

/** Native size: the IIIF size when known, else the registered size. */
function nativeSize(c: { width: number; height: number; iiifWidth?: number | null; iiifHeight?: number | null }) {
  return { width: c.iiifWidth || c.width, height: c.iiifHeight || c.height };
}

export function isLargeImage(c: {
  width: number;
  height: number;
  iiifWidth?: number | null;
  iiifHeight?: number | null;
}): boolean {
  const { width, height } = nativeSize(c);
  return width * height > LARGE_IMAGE_PIXELS || Math.max(width, height) > LARGE_IMAGE_SIDE;
}

/**
 * URL to show in the editor. For very large IIIF images, the whole image scaled to
 * OVERVIEW_WIDTH; it is stretched to the canvas size, so annotation positions still match.
 */
export function displayImageUrl(
  imageUrl: string,
  c: { width: number; height: number; iiifWidth?: number | null; iiifHeight?: number | null },
): string {
  if (!isLargeImage(c)) return imageUrl;
  return iiifScaledUrl(imageUrl, Math.min(OVERVIEW_WIDTH, nativeSize(c).width)) ?? imageUrl;
}

/**
 * Registration of a very large IIIF image: size from info.json, thumbnail from a scaled
 * request. The full image is not downloaded, so there is no hash.
 */
export async function probeLargeIiifImage(url: string, info: IiifInfo): Promise<ImageMeta> {
  if (info.level0) {
    throw new ImageFetchError(
      "画像が大きすぎるため登録できません。配信元が範囲の切り出しに対応していません（IIIF level 0）。",
      url,
      false,
    );
  }
  const thumbUrl = iiifScaledUrl(url, Math.min(320, info.width));
  if (!thumbUrl) throw new ImageFetchError("IIIF の画像 URL として読めませんでした。", url, false);
  const { blob, via } = await fetchImageBlob(thumbUrl);
  const bitmap = await createImageBitmap(blob);
  try {
    const thumbData = await makeThumbData(bitmap);
    return { width: info.width, height: info.height, sha256: null, thumbData, fetchedVia: via };
  } finally {
    bitmap.close();
  }
}

export class RegionTooLargeError extends Error {
  constructor(readonly pixels: number) {
    super("切り出す範囲が広すぎます。");
    this.name = "RegionTooLargeError";
  }
}

/** Clip a box to the canvas and round it to whole pixels. Null if nothing is left. */
export function clipBox(
  b: Readonly<Xyxy>,
  canvas: { width: number; height: number },
): Xyxy | null {
  const x1 = Math.max(0, Math.floor(b[0]));
  const y1 = Math.max(0, Math.floor(b[1]));
  const x2 = Math.min(canvas.width, Math.ceil(b[2]));
  const y2 = Math.min(canvas.height, Math.ceil(b[3]));
  return x2 > x1 && y2 > y1 ? [x1, y1, x2, y2] : null;
}

/**
 * Coordinate maps between a bitmap of `region` and the canvas.
 * Kept separate from the fetch so it can be tested without a network.
 */
export function regionTransforms(
  region: Readonly<Xyxy>,
  bitmap: { width: number; height: number },
): { toCanvas: (b: Readonly<Xyxy>) => Xyxy; toBitmap: (b: Readonly<Xyxy>) => Xyxy } {
  const kx = (region[2] - region[0]) / bitmap.width;
  const ky = (region[3] - region[1]) / bitmap.height;
  return {
    toCanvas: (b) => [region[0] + b[0] * kx, region[1] + b[1] * ky, region[0] + b[2] * kx, region[1] + b[3] * ky],
    toBitmap: (b) => [(b[0] - region[0]) / kx, (b[1] - region[1]) / ky, (b[2] - region[0]) / kx, (b[3] - region[1]) / ky],
  };
}

/**
 * Fetch only `box` (canvas pixels) of an IIIF image, at native resolution.
 * A region above MAX_REGION_PIXELS is refused.
 * Returns the bitmap, the clipped region, and the same coordinate maps as loadBitmapForCanvas.
 */
export async function loadRegionForCanvas(
  url: string,
  canvas: { width: number; height: number; iiifWidth?: number | null; iiifHeight?: number | null },
  box: Readonly<Xyxy>,
): Promise<{
  bitmap: ImageBitmap;
  region: Xyxy;
  toCanvas: (b: Readonly<Xyxy>) => Xyxy;
  toBitmap: (b: Readonly<Xyxy>) => Xyxy;
}> {
  const region = clipBox(box, canvas);
  if (!region) throw new Error("範囲が画像の外です。");
  // Region coordinates are canvas pixels; the server reads native pixels.
  const scale = canvas.iiifWidth && canvas.width ? canvas.iiifWidth / canvas.width : 1;
  const nativeW = (region[2] - region[0]) * scale;
  const nativeH = (region[3] - region[1]) * scale;
  const pixels = nativeW * nativeH;
  if (pixels > MAX_REGION_PIXELS) throw new RegionTooLargeError(pixels);
  const regionUrl = iiifRegionUrl(url, region, Math.max(1, Math.round(nativeW)), scale);
  if (!regionUrl) throw new Error("IIIF の画像でないため、範囲を切り出せません。");
  const { blob } = await fetchImageBlob(regionUrl);
  const bitmap = await createImageBitmap(blob);
  return { bitmap, region, ...regionTransforms(region, bitmap) };
}
