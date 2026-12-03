/**
 * IIIF マニフェストから書誌メタデータを取り出す (domain/metadata.ts の形にする)。
 *
 * マニフェストを公開している機関 (金沢文庫など) は、書誌をすでに `metadata` に
 * 入れている。**同じものを表計算で作り直させない** ための変換。
 *
 * 拾うもの:
 *   マニフェスト → 史料の欄    キャンバス → コマの欄
 *   - metadata (label / value)              … そのまま組にする
 *   - v3 requiredStatement / v2 attribution … 組にする
 *   - v3 homepage / v2 related              … リンク (元のデータベースの閲覧ページ)
 *   - seeAlso / v3 rights / v2 license      … リンク
 *
 * 値は IIIF の仕様上 HTML を少し含みうる。画面では平文で出すので、タグを落とす。
 * 多言語の値は ja → none → en → 最初の言語の順に 1 つ選ぶ。
 */

import type { MetadataEntry, MetadataLink, ResourceMetadata } from '@/domain/metadata';
import { METADATA_LIMITS } from '@/domain/metadata';

type J = Record<string, unknown>;
const asArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : v == null ? [] : [v]);
const isRecord = (v: unknown): v is J => !!v && typeof v === 'object' && !Array.isArray(v);

const LANG_ORDER = ['ja', 'none', '@none', 'en'];

/** HTML の断片を平文にする。<br> と </p> は改行として残す。 */
export function stripHtml(s: string): string {
  if (!s.includes('<') && !s.includes('&')) return s.trim();
  return s
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * v2 / v3 の言語付き値を 1 つの文字列にする。
 * 同じ言語に値が複数あれば改行でつなぐ (「作者」が 2 人など)。
 */
export function readLangValue(v: unknown): string {
  if (v == null) return '';
  if (typeof v === 'string' || typeof v === 'number') return stripHtml(String(v));

  // v2: "value" / {"@value","@language"} / その配列
  if (Array.isArray(v)) {
    const items = v.map((x) =>
      isRecord(x)
        ? { lang: String(x['@language'] ?? 'none'), text: String(x['@value'] ?? '') }
        : { lang: 'none', text: String(x ?? '') },
    );
    const langs = [...new Set(items.map((x) => x.lang))];
    const pick = LANG_ORDER.find((l) => langs.includes(l)) ?? langs[0];
    return stripHtml(
      items
        .filter((x) => x.lang === pick)
        .map((x) => x.text)
        .filter(Boolean)
        .join('\n'),
    );
  }

  if (isRecord(v)) {
    if (typeof v['@value'] === 'string') return stripHtml(v['@value']);
    // v3: {"ja": ["..."], "en": ["..."]}
    const langs = Object.keys(v);
    const pick = LANG_ORDER.find((l) => langs.includes(l)) ?? langs[0];
    if (!pick) return '';
    return stripHtml(asArray(v[pick]).map(String).join('\n'));
  }
  return '';
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) : s);

function readEntries(o: J): MetadataEntry[] {
  const out: MetadataEntry[] = [];
  for (const m of asArray(o.metadata)) {
    if (!isRecord(m)) continue;
    const label = clip(readLangValue(m.label), METADATA_LIMITS.label);
    const value = clip(readLangValue(m.value), METADATA_LIMITS.value);
    if (label && value) out.push({ label, value });
  }
  // v3 requiredStatement: 表示が義務付けられた文言 (所蔵表示など)
  if (isRecord(o.requiredStatement)) {
    const label = readLangValue(o.requiredStatement.label) || 'Required statement';
    const value = readLangValue(o.requiredStatement.value);
    if (value) out.push({ label: clip(label, METADATA_LIMITS.label), value: clip(value, METADATA_LIMITS.value) });
  }
  // v2 attribution
  const attribution = readLangValue(o.attribution);
  if (attribution) out.push({ label: 'Attribution', value: clip(attribution, METADATA_LIMITS.value) });
  return out.slice(0, METADATA_LIMITS.entries);
}

function readLinks(o: J, fallback: string, key: string): MetadataLink[] {
  const out: MetadataLink[] = [];
  for (const r of asArray(o[key])) {
    let url = '';
    let label = '';
    if (typeof r === 'string') url = r;
    else if (isRecord(r)) {
      url = String(r.id ?? r['@id'] ?? '');
      label = readLangValue(r.label);
      // seeAlso は機械向けのデータであることが多い。名前が無ければ形式で呼ぶ。
      if (!label && /json/i.test(String(r.format ?? ''))) label = 'データ (JSON)';
    }
    if (!/^https?:\/\//.test(url) || url.length > METADATA_LIMITS.url) continue;
    out.push({ label: clip(label || fallback, METADATA_LIMITS.label), url });
  }
  return out;
}

/** マニフェスト 1 つ、またはキャンバス 1 つからメタデータを取り出す。 */
export function metadataFromIiifResource(o: unknown): ResourceMetadata {
  if (!isRecord(o)) return { metadata: [], links: [] };
  const links = [
    ...readLinks(o, '元のページ', 'homepage'),
    ...readLinks(o, '元のページ', 'related'),
    ...readLinks(o, 'seeAlso', 'seeAlso'),
    ...readLinks(o, '利用条件', 'rights'),
    ...readLinks(o, '利用条件', 'license'),
  ];
  const seen = new Set<string>();
  const unique = links.filter((l) => (seen.has(l.url) ? false : (seen.add(l.url), true)));
  return { metadata: readEntries(o), links: unique.slice(0, METADATA_LIMITS.links) };
}

export interface IiifManifestMetadata {
  manifest: ResourceMetadata;
  /** キャンバス id → そのキャンバスのメタデータ。何も無いキャンバスは入れない。 */
  canvases: Map<string, ResourceMetadata>;
}

/** マニフェスト全体を読む。マニフェストでなければ null。 */
export function metadataFromIiifManifest(json: unknown): IiifManifestMetadata | null {
  if (!isRecord(json)) return null;
  const type = String(json['@type'] ?? json.type ?? '');

  let canvasList: unknown[];
  if (type === 'Manifest' && Array.isArray(json.items)) {
    canvasList = json.items;
  } else if (type === 'sc:Manifest' || Array.isArray(json.sequences)) {
    const seq = asArray(json.sequences)[0];
    canvasList = isRecord(seq) ? asArray(seq.canvases) : [];
  } else {
    return null;
  }

  const canvases = new Map<string, ResourceMetadata>();
  for (const c of canvasList) {
    if (!isRecord(c)) continue;
    const id = String(c.id ?? c['@id'] ?? '');
    if (!id) continue;
    const m = metadataFromIiifResource(c);
    if (m.metadata.length || m.links.length) canvases.set(id, m);
  }
  return { manifest: metadataFromIiifResource(json), canvases };
}
