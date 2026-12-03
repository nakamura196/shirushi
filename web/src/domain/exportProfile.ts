/**
 * 書き出しの形式（export profile）。プロジェクトごとに設定できる「どんな列の表を出すか」の定義
 * (migrations/0026_export_profiles.sql)。docs/FIELD_DEFINITIONS.md §7。
 *
 * 1 つの形式は、表の 1 行が何にあたるか（`unit`：1 字か、1 つの領域か）と、
 * 列の並び（見出し + 値の出どころ `source`）でできている。値の出どころは下の `SOURCE_TYPES` から選ぶ。
 * 出どころは**並べて書ける**。先に書いたものが空のとき、次のものを使う
 * （例: 項目「丁頁」が空なら、画像のラベルを使う）。
 *
 * このファイルは形の唯一の規則。API は `parseExportProfiles`（厳密、誤りは例外）、
 * 保存済みの列を読むときは `deserializeExportProfiles`（寛容、読めない所は捨てる）を使う。
 * 値を実際に解決する純関数は `exportRows.ts`。
 */

export const EXPORT_UNITS = ['char', 'region'] as const;
export type ExportUnit = (typeof EXPORT_UNITS)[number];

/** 引数を取らない出どころ。 */
export const SIMPLE_SOURCES = [
  // 注記（1 字、または 1 つの領域）
  'text', // 字の読み / 領域のクラス・人物名
  'x1', 'y1', 'x2', 'y2', // 枠の座標（元の画像の画素）
  'width', 'height',
  'score', // 検出のスコア（字のみ）
  'status', // 確認状態
  'rejectReason', // 却下の理由（領域のみ）
  'order', // 読み順（字のみ）
  'autoText', // 機械が出した読み / 人物名
  'machineVerdict', // 生成 AI の再検証の判定（領域のみ）
  'machineConfidence',
  'machineReason',
  // コマ・史料
  'canvasLabel',
  'imageUrl',
  'canvasId',
  'iiifCanvasId',
  'sourceTitle',
  'canvasLink', // コマの資料情報の「リンク」の先頭
  'sourceLink', // 史料の資料情報の「リンク」の先頭
  // 導出
  'iiifCrop', // IIIF の切り出し URL
  'iiifXywh', // 枠を IIIF の原寸の画素で "x,y,w,h"（`#xywh=` にそのまま使える）
  'codepoint', // 文字コード（16 進の大文字。1 字のときだけ）
  'onyomi',
  'kunyomi',
  'daikanwa',
  // 固定
  'blank',
] as const;
export type SimpleSourceType = (typeof SIMPLE_SOURCES)[number];

export type ExportSource =
  | { type: SimpleSourceType }
  | { type: 'field'; name: string }
  | { type: 'constant'; value: string };

export interface ExportColumn {
  header: string;
  /** 1 件以上。先に書いたものが空なら次を使う。 */
  source: ExportSource[];
}

export const SKIP_RULES = ['rejected', 'empty'] as const;
export type SkipRule = (typeof SKIP_RULES)[number];

export interface ExportProfile {
  id: string;
  name: string;
  unit: ExportUnit;
  /** `region` のとき、このクラスの領域だけを出す。`null` = すべて。 */
  regionClasses: string[] | null;
  /** 行に出さないもの。`rejected` = 却下したもの、`empty` = 読み・人物名が空のもの。 */
  skip: SkipRule[];
  columns: ExportColumn[];
}

export const EXPORT_PROFILE_LIMITS = {
  profiles: 20,
  columns: 100,
  id: 40,
  name: 200,
  header: 200,
  fieldName: 200,
  constant: 2000,
  chain: 5,
  regionClasses: 50,
  regionClass: 100,
} as const;

export class ExportProfileError extends Error {}

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

function readStr(v: unknown, at: string, max: number, required: boolean): string {
  if (v === undefined || v === null) {
    if (required) throw new ExportProfileError(`${at} は必須です`);
    return '';
  }
  if (typeof v !== 'string') throw new ExportProfileError(`${at} は文字列です`);
  if (required && !v.trim()) throw new ExportProfileError(`${at} は必須です`);
  if (v.length > max) throw new ExportProfileError(`${at} は ${max} 文字までです`);
  return v;
}

function readSource(v: unknown, at: string): ExportSource {
  if (!isRecord(v)) throw new ExportProfileError(`${at} は {"type": "..."} の形です`);
  const type = v.type;
  if (type === 'field') {
    const name = readStr(v.name, `${at}.name`, EXPORT_PROFILE_LIMITS.fieldName, true).trim();
    return { type: 'field', name };
  }
  if (type === 'constant') {
    return { type: 'constant', value: readStr(v.value, `${at}.value`, EXPORT_PROFILE_LIMITS.constant, true) };
  }
  if (typeof type !== 'string' || !(SIMPLE_SOURCES as readonly string[]).includes(type)) {
    throw new ExportProfileError(
      `${at}.type "${String(type)}" は使えません（field / constant / ${SIMPLE_SOURCES.join(' / ')}）`,
    );
  }
  return { type: type as SimpleSourceType };
}

function readColumn(v: unknown, at: string): ExportColumn {
  if (!isRecord(v)) throw new ExportProfileError(`${at} はオブジェクトです`);
  const header = readStr(v.header, `${at}.header`, EXPORT_PROFILE_LIMITS.header, false);
  const raw = Array.isArray(v.source) ? v.source : v.source === undefined ? [] : [v.source];
  if (raw.length === 0 || raw.length > EXPORT_PROFILE_LIMITS.chain) {
    throw new ExportProfileError(`${at}.source は 1〜${EXPORT_PROFILE_LIMITS.chain} 件です`);
  }
  return { header, source: raw.map((s, i) => readSource(s, `${at}.source[${i}]`)) };
}

function readProfile(v: unknown, at: string): ExportProfile {
  if (!isRecord(v)) throw new ExportProfileError(`${at} はオブジェクトです`);
  const id = readStr(v.id, `${at}.id`, EXPORT_PROFILE_LIMITS.id, true).trim();
  if (!ID_RE.test(id)) throw new ExportProfileError(`${at}.id は英数字・- ・_ だけです`);
  const name = readStr(v.name, `${at}.name`, EXPORT_PROFILE_LIMITS.name, true).trim();
  if (typeof v.unit !== 'string' || !(EXPORT_UNITS as readonly string[]).includes(v.unit)) {
    throw new ExportProfileError(`${at}.unit は ${EXPORT_UNITS.join(' / ')} のどちらかです`);
  }
  const unit = v.unit as ExportUnit;

  let regionClasses: string[] | null = null;
  if (v.regionClasses !== undefined && v.regionClasses !== null) {
    if (unit !== 'region') throw new ExportProfileError(`${at}.regionClasses は unit が region のときだけ使えます`);
    if (!Array.isArray(v.regionClasses) || v.regionClasses.length > EXPORT_PROFILE_LIMITS.regionClasses) {
      throw new ExportProfileError(`${at}.regionClasses は ${EXPORT_PROFILE_LIMITS.regionClasses} 件までの配列です`);
    }
    const list = [
      ...new Set(
        v.regionClasses.map((c, i) => readStr(c, `${at}.regionClasses[${i}]`, EXPORT_PROFILE_LIMITS.regionClass, true)),
      ),
    ];
    regionClasses = list.length > 0 ? list : null;
  }

  let skip: SkipRule[] = [];
  if (v.skip !== undefined && v.skip !== null) {
    if (!Array.isArray(v.skip)) throw new ExportProfileError(`${at}.skip は配列です`);
    for (const s of v.skip) {
      if (typeof s !== 'string' || !(SKIP_RULES as readonly string[]).includes(s)) {
        throw new ExportProfileError(`${at}.skip は ${SKIP_RULES.join(' / ')} のいずれかです`);
      }
    }
    skip = [...new Set(v.skip as SkipRule[])];
  }

  if (!Array.isArray(v.columns) || v.columns.length === 0 || v.columns.length > EXPORT_PROFILE_LIMITS.columns) {
    throw new ExportProfileError(`${at}.columns は 1〜${EXPORT_PROFILE_LIMITS.columns} 件の配列です`);
  }
  const columns = v.columns.map((c, i) => readColumn(c, `${at}.columns[${i}]`));
  return { id, name, unit, regionClasses, skip, columns };
}

/** API から来た形式の一覧を検証する。id の重複は拒否する。 */
export function parseExportProfiles(input: unknown): ExportProfile[] {
  if (!Array.isArray(input) || input.length > EXPORT_PROFILE_LIMITS.profiles) {
    throw new ExportProfileError(`exportProfiles は ${EXPORT_PROFILE_LIMITS.profiles} 件までの配列です`);
  }
  const seen = new Set<string>();
  return input.map((x, i) => {
    const p = readProfile(x, `exportProfiles[${i}]`);
    if (seen.has(p.id)) throw new ExportProfileError(`exportProfiles[${i}].id "${p.id}" が重複しています`);
    seen.add(p.id);
    return p;
  });
}

/** 読み込み用: 1 つの形式の JSON（`{"id":...}`）か、一覧の JSON を受ける。 */
export function parseProfileJson(text: string): ExportProfile[] {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    throw new ExportProfileError('JSON として読めません');
  }
  return parseExportProfiles(Array.isArray(v) ? v : [v]);
}

/** 保存・書き出しの形。出どころが 1 件なら、オブジェクトのまま（読みやすさのため）。 */
export function toPlainProfile(p: ExportProfile): Record<string, unknown> {
  return {
    id: p.id,
    name: p.name,
    unit: p.unit,
    ...(p.regionClasses ? { regionClasses: p.regionClasses } : {}),
    ...(p.skip.length ? { skip: p.skip } : {}),
    columns: p.columns.map((c) => ({ header: c.header, source: c.source.length === 1 ? c.source[0] : c.source })),
  };
}

/** 保存する形。形式が 1 つも無ければ null（未設定と同じ扱い）。 */
export function serializeExportProfiles(list: ExportProfile[] | null): string | null {
  return list && list.length > 0 ? JSON.stringify(list.map(toPlainProfile)) : null;
}

/** 保存済みの列を読む。読めない形式は捨てる。 */
export function deserializeExportProfiles(s: unknown): ExportProfile[] | null {
  if (typeof s !== 'string' || !s) return null;
  let v: unknown;
  try {
    v = JSON.parse(s);
  } catch {
    return null;
  }
  if (!Array.isArray(v)) return null;
  const out: ExportProfile[] = [];
  const seen = new Set<string>();
  for (const x of v) {
    try {
      const p = readProfile(x, 'profile');
      if (seen.has(p.id)) continue;
      seen.add(p.id);
      out.push(p);
    } catch {
      // 読めない 1 件だけ捨てる
    }
  }
  return out.length > 0 ? out : null;
}
