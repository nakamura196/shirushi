/**
 * IIIF 対応: Presentation API (v2/v3) マニフェストと Image API info.json を解釈し、
 * ページ (canvas) ごとの取得用画像 URL とサムネイル URL を返す。
 *
 * 国会図書館デジタルコレクション・国文研・各大学図書館など IIIF 公開機関の
 * マニフェスト URL を貼るだけで認識にかけられるようにするための薄いパーサ。
 * 仕様の全域はカバーせず、実際の公開マニフェストでよく見る形に対応する。
 */

export interface IiifPage {
  /** canvas id (アノテーションの target に使う) */
  id: string;
  label: string;
  /** フル解像度の画像 URL */
  imageUrl: string;
  /** 一覧表示用サムネイル URL */
  thumbUrl: string;
}

export interface IiifDoc {
  label: string;
  pages: IiifPage[];
}

/** JSON らしい URL か (fetch 前の軽い判定。外れても content-type で再判定する)。 */
export function looksLikeIiifUrl(u: string): boolean {
  return /\.json(\?|$)/.test(u) || /\/(manifest|info\.json)(\?|$)/.test(u);
}

/**
 * 登録済みの画像 URL が IIIF Image API のフル画像なら、その一部だけを取り出す URL を作る。
 *
 * 字形検索の結果は 1 画面に何百件も並ぶ。原寸画像を全部読ませると 1 件あたり数 MB になるので、
 * **配信側で切り出せるなら切り出してもらう**。IIIF でない画像 (ただの JPEG など) は null を返し、
 * 呼び出し側は原寸を CSS で切り出す方に落ちる。
 *
 * 対応するのは `serviceUrls()` が組み立てた形 (`.../full/{max|full}/0/default.jpg`)。
 * サイズ指定は幅のみの `w,` 形式にしてある。v2 / v3 どちらでも有効なため。
 */
export function iiifRegionUrl(
  imageUrl: string,
  box: [number, number, number, number],
  maxWidth = 200,
  scale = 1,
): string | null {
  const m = IIIF_FULL_RE.exec(imageUrl);
  if (!m) return null;
  const [base, ext] = [m[1], m[2]];
  // 枠の座標は「取り込んだ画像」の画素。配信側は領域を**原寸**の画素で読むので、
  // 配信側が原寸より小さく返していた場合は scale (原寸の幅 ÷ 取り込んだ画像の幅) を掛ける。
  const x = Math.max(0, Math.round(box[0] * scale));
  const y = Math.max(0, Math.round(box[1] * scale));
  const w = Math.round(box[2] * scale) - x;
  const h = Math.round(box[3] * scale) - y;
  if (w <= 0 || h <= 0) return null;
  // 幅は整数で渡す。呼び出し側の表示幅は縦横比から出すので 307.20000000000005 のような
  // 小数になりうる。**IIIF のサーバは小数の幅を受け付けず、画像が出ない** (史料編纂所で実際に起きた)。
  const outW = Math.max(1, Math.round(Math.min(w, maxWidth)));
  return `${base}/${x},${y},${w},${h}/${outW},/0/default.${ext}`;
}

const IIIF_FULL_RE = /^(.*)\/full\/(?:max|full)\/0\/default\.(jpg|png|webp)$/;

/**
 * IIIF のフル画像 URL から、配信側の原寸の幅を info.json で調べる。
 *
 * **`full/full` でも原寸が返るとは限らない。** 史料編纂所の配信は原寸 7360 画素の画像を
 * 5000 画素に縮めて返す。取り込み時の幅 (5000) で記録した枠をそのまま領域指定に使うと、
 * 7360 画素の座標として読まれ、約 1.47 倍ずれた場所が切り出される (2026-11-13 に発覚)。
 * 割合指定 (`pct:`) は、同じ配信で「画像が存在しません」の画像が正常扱いで返ったので使わない。
 *
 * 1 コマに数百件の切り抜きが並ぶので、配信の URL ごとに 1 回だけ問い合わせる。
 * 取れなければ null (呼び出し側は倍率 1 で扱う = これまでどおり)。
 */
export interface IiifInfo {
  width: number;
  height: number;
  /**
   * Level 0 servers only serve pre-made tiles and sizes. They cannot cut an arbitrary region
   * or scale to an arbitrary width, so the region-based paths for very large images do not work.
   */
  level0: boolean;
}

const infoCache = new Map<string, Promise<IiifInfo | null>>();

function isLevel0(profile: unknown): boolean {
  const first = Array.isArray(profile) ? profile[0] : profile;
  return typeof first === 'string' && /level0(\.json)?$/.test(first);
}

/**
 * info.json of the IIIF image behind a full-image URL: native size and service level.
 * Asked once per service URL. Null if the URL is not IIIF or info.json could not be read.
 */
export function iiifInfo(imageUrl: string): Promise<IiifInfo | null> {
  const m = IIIF_FULL_RE.exec(imageUrl);
  if (!m) return Promise.resolve(null);
  const base = m[1];
  let p = infoCache.get(base);
  if (!p) {
    p = fetch(`${base}/info.json`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j: unknown) => {
        const o = j as { width?: unknown; height?: unknown; profile?: unknown } | null;
        const width = Number(o?.width);
        const height = Number(o?.height);
        if (!(Number.isFinite(width) && width > 0 && Number.isFinite(height) && height > 0)) return null;
        return { width, height, level0: isLevel0(o?.profile) };
      })
      .catch(() => null);
    infoCache.set(base, p);
  }
  return p;
}

/** info.json の原寸の幅と高さ。取れなければ null。配信の URL ごとに 1 回だけ問い合わせる。 */
export function iiifFullSize(imageUrl: string): Promise<{ width: number; height: number } | null> {
  return iiifInfo(imageUrl).then((i) => (i ? { width: i.width, height: i.height } : null));
}

/**
 * URL of the whole image scaled to `width` pixels wide (`full/{w},/…`).
 * `w,` is valid in both Image API 2 and 3 at level 1. Null if the URL is not IIIF.
 */
export function iiifScaledUrl(imageUrl: string, width: number): string | null {
  const m = IIIF_FULL_RE.exec(imageUrl);
  if (!m) return null;
  return `${m[1]}/full/${Math.max(1, Math.round(width))},/0/default.${m[2]}`;
}

/** The info.json URL behind a full-image URL (for tile viewers). Null if the URL is not IIIF. */
export function iiifInfoUrl(imageUrl: string): string | null {
  const m = IIIF_FULL_RE.exec(imageUrl);
  return m ? `${m[1]}/info.json` : null;
}

export function iiifFullWidth(imageUrl: string): Promise<number | null> {
  return iiifFullSize(imageUrl).then((s) => s?.width ?? null);
}

type J = Record<string, unknown>;
const asArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : v == null ? [] : [v]);

/** v2 ("ja"/"en" 不問の文字列 or {"@value"}) / v3 ({lang: [..]}) のラベルを平文に。 */
function readLabel(v: unknown): string {
  if (typeof v === "string") return v;
  if (Array.isArray(v)) return readLabel(v[0]);
  if (v && typeof v === "object") {
    const o = v as J;
    if (typeof o["@value"] === "string") return o["@value"];
    for (const k of ["ja", "en", "none"]) {
      const a = o[k];
      if (Array.isArray(a) && a.length) return String(a[0]);
    }
    const first = Object.values(o)[0];
    if (Array.isArray(first) && first.length) return String(first[0]);
  }
  return "";
}

/** A document's own label (manifest or collection) as plain text; empty when absent. */
export function iiifLabel(json: unknown): string {
  return json && typeof json === "object" ? readLabel((json as J).label) : "";
}

/** Image API service の id とバージョン (v2/v3) を取り出す。 */
function readService(v: unknown): { id: string; v3: boolean } | null {
  for (const s of asArray(v)) {
    if (!s || typeof s !== "object") continue;
    const o = s as J;
    const id = (o["@id"] ?? o.id) as string | undefined;
    if (!id) continue;
    const type = String(o["@type"] ?? o.type ?? "");
    const ctx = String(o["@context"] ?? "");
    const profile = JSON.stringify(o.profile ?? "");
    const v3 = type.includes("ImageService3") || ctx.includes("/image/3/") || profile.includes("level") && ctx.includes("image/3");
    return { id: id.replace(/\/$/, ""), v3 };
  }
  return null;
}

function serviceUrls(svc: { id: string; v3: boolean }): { imageUrl: string; thumbUrl: string } {
  const size = svc.v3 ? "max" : "full";
  return {
    imageUrl: `${svc.id}/full/${size}/0/default.jpg`,
    thumbUrl: `${svc.id}/full/,160/0/default.jpg`,
  };
}

/** v3: canvas → items(AnnotationPage) → items(Annotation painting) → body */
function pageFromV3Canvas(c: J, fallbackLabel: string): IiifPage | null {
  const id = String(c.id ?? "");
  for (const ap of asArray(c.items)) {
    for (const an of asArray((ap as J)?.items)) {
      const body = asArray((an as J)?.body)[0] as J | undefined;
      if (!body) continue;
      const svc = readService(body.service);
      const direct = String(body.id ?? "");
      const urls = svc ? serviceUrls(svc) : { imageUrl: direct, thumbUrl: direct };
      if (!urls.imageUrl) continue;
      return { id, label: readLabel(c.label) || fallbackLabel, ...urls };
    }
  }
  return null;
}

/** v2: canvas → images[0].resource */
function pageFromV2Canvas(c: J, fallbackLabel: string): IiifPage | null {
  const id = String(c["@id"] ?? c.id ?? "");
  const img = asArray(c.images)[0] as J | undefined;
  const res = img?.resource as J | undefined;
  if (!res) return null;
  const svc = readService(res.service);
  const direct = String(res["@id"] ?? "");
  const urls = svc ? serviceUrls(svc) : { imageUrl: direct, thumbUrl: direct };
  if (!urls.imageUrl) return null;
  return { id, label: readLabel(c.label) || fallbackLabel, ...urls };
}

/**
 * IIIF の JSON (マニフェスト or info.json) を解釈する。
 * 対応外の形は null (呼び出し側で「IIIF として読めなかった」扱い)。
 */
export function parseIiif(json: unknown): IiifDoc | null {
  if (!json || typeof json !== "object") return null;
  const o = json as J;
  const ctx = String(o["@context"] ?? "");
  const type = String(o["@type"] ?? o.type ?? "");

  // Image API info.json: それ自体が 1 画像のサービス
  if (ctx.includes("/api/image/") && (o["@id"] || o.id)) {
    const svc = readService([o]);
    if (!svc) return null;
    const urls = serviceUrls({ ...svc, v3: ctx.includes("/image/3/") });
    return { label: "IIIF image", pages: [{ id: svc.id, label: "1", ...urls }] };
  }

  // Presentation v3
  if (type === "Manifest" && Array.isArray(o.items)) {
    const pages = (o.items as J[])
      .map((c, i) => pageFromV3Canvas(c, String(i + 1)))
      .filter((p): p is IiifPage => p !== null);
    return pages.length ? { label: readLabel(o.label), pages } : null;
  }

  // Presentation v2
  if (type === "sc:Manifest" || Array.isArray(o.sequences)) {
    const seq = asArray(o.sequences)[0] as J | undefined;
    const canvases = asArray(seq?.canvases) as J[];
    const pages = canvases
      .map((c, i) => pageFromV2Canvas(c, String(i + 1)))
      .filter((p): p is IiifPage => p !== null);
    return pages.length ? { label: readLabel(o.label), pages } : null;
  }

  // Collection は parseIiifCollection で読む。それ以外は対応外
  return null;
}

// ---------------------------------------------------------------------------
// Collection (a list of manifests / sub-collections)
// ---------------------------------------------------------------------------

/** A manifest or sub-collection listed in a collection (no canvases are read here). */
export interface IiifRef {
  url: string;
  label: string;
}

/** One level of a Collection: its manifests and sub-collections, as references. */
export interface IiifCollectionNode {
  label: string;
  manifests: IiifRef[];
  collections: IiifRef[];
}

function refOf(e: unknown): { url: string; type: string; label: string } | null {
  if (!e || typeof e !== "object") return null;
  const o = e as J;
  const url = String(o["@id"] ?? o.id ?? "");
  if (!url) return null;
  return { url, type: String(o["@type"] ?? o.type ?? ""), label: readLabel(o.label) };
}

/**
 * Reads one level of a Presentation v2 (`manifests[]`, `collections[]`, legacy `members[]`) or
 * v3 (`items[]` with `type` Manifest / Collection) Collection. Null when `json` is not a Collection.
 * Entries that are neither a manifest nor a collection (e.g. v3 Canvas) are ignored.
 */
export function parseIiifCollection(json: unknown): IiifCollectionNode | null {
  if (!json || typeof json !== "object") return null;
  const o = json as J;
  const type = String(o["@type"] ?? o.type ?? "");
  if (type !== "sc:Collection" && type !== "Collection") return null;

  const manifests: IiifRef[] = [];
  const collections: IiifRef[] = [];
  const take = (e: unknown, forced?: "m" | "c") => {
    const r = refOf(e);
    if (!r) return;
    const kind = forced ?? (/Manifest$/.test(r.type) ? "m" : /Collection$/.test(r.type) ? "c" : null);
    if (kind === "m") manifests.push({ url: r.url, label: r.label });
    else if (kind === "c") collections.push({ url: r.url, label: r.label });
  };
  for (const e of asArray(o.manifests)) take(e, "m");
  for (const e of asArray(o.collections)) take(e, "c");
  for (const e of asArray(o.members)) take(e);
  for (const e of asArray(o.items)) take(e);
  return { label: readLabel(o.label), manifests, collections };
}

export interface FlattenLimits {
  /** How many levels of sub-collections to follow (root = 0). */
  maxDepth: number;
  /** Stop collecting after this many manifests. */
  maxManifests: number;
  /** How many sub-collections to fetch in all. */
  maxCollections: number;
}

export const DEFAULT_FLATTEN_LIMITS: FlattenLimits = { maxDepth: 3, maxManifests: 2000, maxCollections: 30 };

export interface FlatCollection {
  label: string;
  /** De-duplicated by URL, in listing order (depth first). */
  manifests: IiifRef[];
  /** True when a limit cut the list short or a sub-collection could not be read. */
  truncated: boolean;
}

/**
 * Collects every manifest under a Collection, following sub-collections up to `limits`.
 * `fetchJson` is injected (the browser uses fetch, the server a guarded fetch); a sub-collection
 * that fails to load is skipped and reported through `truncated`. Cycles are cut by URL.
 */
export async function flattenIiifCollection(
  rootUrl: string,
  rootJson: unknown,
  fetchJson: (url: string) => Promise<unknown>,
  limits: FlattenLimits = DEFAULT_FLATTEN_LIMITS,
): Promise<FlatCollection | null> {
  const root = parseIiifCollection(rootJson);
  if (!root) return null;
  const manifests: IiifRef[] = [];
  const seenManifest = new Set<string>();
  const seenCollection = new Set<string>([rootUrl]);
  let fetched = 0;
  let truncated = false;

  const walk = async (node: IiifCollectionNode, depth: number): Promise<void> => {
    for (const m of node.manifests) {
      if (seenManifest.has(m.url)) continue;
      if (manifests.length >= limits.maxManifests) {
        truncated = true;
        return;
      }
      seenManifest.add(m.url);
      manifests.push(m);
    }
    for (const c of node.collections) {
      if (seenCollection.has(c.url)) continue;
      seenCollection.add(c.url);
      if (depth >= limits.maxDepth || fetched >= limits.maxCollections) {
        truncated = true;
        continue;
      }
      fetched++;
      let sub: IiifCollectionNode | null = null;
      try {
        sub = parseIiifCollection(await fetchJson(c.url));
      } catch {
        sub = null;
      }
      if (!sub) {
        truncated = true;
        continue;
      }
      await walk(sub, depth + 1);
      if (manifests.length >= limits.maxManifests) return;
    }
  };
  await walk(root, 0);
  return { label: root.label, manifests, truncated };
}
