/**
 * 史料・コマの書誌メタデータ (migrations/0013_metadata.sql)。
 *
 * 形は IIIF Presentation の `metadata` に合わせた label / value の並びと、
 * 元のデータベースへのリンクの並び。**項目名は決め打ちしない** — 金沢文庫と
 * 別の機関とで欲しい項目が違うので、プロジェクトごとに好きな名前で入れられる。
 *
 * このファイルが形の唯一の規則。API・取り込み・保存はすべてここを通す。
 */

export interface MetadataEntry {
  label: string;
  value: string;
}

export interface MetadataLink {
  label: string;
  url: string;
}

export interface ResourceMetadata {
  metadata: MetadataEntry[];
  links: MetadataLink[];
}

/** 追記 (同じ項目名だけ差し替える) か、丸ごと置き換えか。 */
export type MetadataMode = 'merge' | 'replace';

export const METADATA_LIMITS = {
  entries: 100,
  links: 20,
  label: 200,
  value: 5000,
  url: 2000,
  /** 保存する JSON 全体。コマ一覧は SELECT * で読むので、1 行を太らせない。 */
  bytes: 32_000,
} as const;

export const emptyMetadata = (): ResourceMetadata => ({ metadata: [], links: [] });

export class MetadataError extends Error {}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

/** 数値や真偽値は文字列にする (CSV・JSON のどちらから来ても同じ見え方にするため)。 */
function asText(v: unknown): string | null {
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return null;
}

export function isHttpUrl(s: string): boolean {
  try {
    const u = new URL(s);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * 外から来た値を検証して正規化する。壊れていれば `MetadataError` (API では 400)。
 *
 * `allowEmptyValues` は merge 用。値が空の組は「この項目を消す」の意味で残す。
 * replace と保存では空の値は捨てる。
 */
export function parseMetadata(
  input: unknown,
  where = 'metadata',
  { allowEmptyValues = false }: { allowEmptyValues?: boolean } = {},
): ResourceMetadata {
  if (input == null) return emptyMetadata();
  if (!isRecord(input)) throw new MetadataError(`${where} はオブジェクトである必要があります`);

  const rawEntries = input.metadata ?? [];
  const rawLinks = input.links ?? [];
  if (!Array.isArray(rawEntries)) throw new MetadataError(`${where}.metadata は配列です`);
  if (!Array.isArray(rawLinks)) throw new MetadataError(`${where}.links は配列です`);
  if (rawEntries.length > METADATA_LIMITS.entries) {
    throw new MetadataError(`${where}.metadata は ${METADATA_LIMITS.entries} 件までです`);
  }
  if (rawLinks.length > METADATA_LIMITS.links) {
    throw new MetadataError(`${where}.links は ${METADATA_LIMITS.links} 件までです`);
  }

  const metadata: MetadataEntry[] = [];
  for (const [i, e] of rawEntries.entries()) {
    const at = `${where}.metadata[${i}]`;
    if (!isRecord(e)) throw new MetadataError(`${at} は {label, value} です`);
    const label = asText(e.label)?.trim() ?? '';
    const value = asText(e.value ?? '')?.trim();
    if (!label) throw new MetadataError(`${at}.label は必須です`);
    if (value == null) throw new MetadataError(`${at}.value は文字列です`);
    if (label.length > METADATA_LIMITS.label) {
      throw new MetadataError(`${at}.label は ${METADATA_LIMITS.label} 文字までです`);
    }
    if (value.length > METADATA_LIMITS.value) {
      throw new MetadataError(`${at}.value は ${METADATA_LIMITS.value} 文字までです`);
    }
    if (!value && !allowEmptyValues) continue;
    metadata.push({ label, value });
  }

  const links: MetadataLink[] = [];
  for (const [i, l] of rawLinks.entries()) {
    const at = `${where}.links[${i}]`;
    if (!isRecord(l)) throw new MetadataError(`${at} は {label, url} です`);
    const url = asText(l.url)?.trim() ?? '';
    if (!url) throw new MetadataError(`${at}.url は必須です`);
    if (url.length > METADATA_LIMITS.url || !isHttpUrl(url)) {
      // javascript: などを画面のリンクにしないため、http(s) だけを受け付ける。
      throw new MetadataError(`${at}.url は http(s) の URL です`);
    }
    const label = (asText(l.label)?.trim() || url).slice(0, METADATA_LIMITS.label);
    links.push({ label, url });
  }

  return { metadata, links };
}

/**
 * merge: **送った項目名だけ**差し替える。送っていない項目は残る。
 *
 *   - 同じ項目名は既存の位置で置き換える (再実行しても並びが揺れない)
 *   - 項目名が繰り返されていれば、送った組をすべて入れる (「作者」が 2 人など)
 *   - 値が空の組は「その項目を消す」
 *   - リンクは URL で同一視し、名前は送った方を採る
 */
export function mergeMetadata(base: ResourceMetadata, patch: ResourceMetadata): ResourceMetadata {
  const incoming = new Map<string, MetadataEntry[]>();
  for (const e of patch.metadata) {
    const list = incoming.get(e.label) ?? [];
    if (e.value) list.push(e);
    incoming.set(e.label, list);
  }

  const emitted = new Set<string>();
  const metadata: MetadataEntry[] = [];
  for (const e of base.metadata) {
    const repl = incoming.get(e.label);
    if (!repl) {
      metadata.push(e);
      continue;
    }
    if (!emitted.has(e.label)) {
      metadata.push(...repl);
      emitted.add(e.label);
    }
  }
  for (const [label, list] of incoming) {
    if (!emitted.has(label)) metadata.push(...list);
  }

  const links = [...base.links];
  for (const l of patch.links) {
    const i = links.findIndex((x) => x.url === l.url);
    if (i >= 0) links[i] = l;
    else links.push(l);
  }

  return { metadata, links };
}

export function applyMetadata(
  base: ResourceMetadata,
  patch: ResourceMetadata,
  mode: MetadataMode,
): ResourceMetadata {
  if (mode === 'replace') return { metadata: patch.metadata.filter((e) => e.value), links: patch.links };
  return mergeMetadata(base, patch);
}

export function parseMode(v: unknown): MetadataMode {
  if (v == null || v === 'merge') return 'merge';
  if (v === 'replace') return 'replace';
  throw new MetadataError('mode は merge / replace です');
}

/** 保存する形。空なら null (列を NULL にする)。 */
export function serializeMetadata(m: ResourceMetadata): string | null {
  if (m.metadata.length === 0 && m.links.length === 0) return null;
  if (m.metadata.length > METADATA_LIMITS.entries || m.links.length > METADATA_LIMITS.links) {
    throw new MetadataError('項目が多すぎます');
  }
  const s = JSON.stringify({ metadata: m.metadata, links: m.links });
  if (new TextEncoder().encode(s).length > METADATA_LIMITS.bytes) {
    throw new MetadataError(`メタデータが大きすぎます (${METADATA_LIMITS.bytes} バイトまで)`);
  }
  return s;
}

/** 保存された列を読む。壊れた値で画面ごと落とさないよう、読めなければ空にする。 */
export function deserializeMetadata(s: string | null | undefined): ResourceMetadata {
  if (!s) return emptyMetadata();
  try {
    return parseMetadata(JSON.parse(s));
  } catch {
    return emptyMetadata();
  }
}
