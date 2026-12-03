/**
 * プロジェクトごとの項目定義 (migrations/0018_project_fields.sql)。
 *
 * 「史料ごと」「画像ごと」「1 字ごと」「1 領域ごと」に入れる項目を、プロジェクトが決める。
 * （領域 = 花押などの枠。`region` は `kaos` の行ごとの項目で、字の `char` と同じ持ち方。migrations/0026）
 * （注記 = 自由注記。`note` は `notes.metadata` の label / value の並びに値が入る。史料・画像と同じく
 *  label で引き当てる。migrations/0032。anno の語彙はここへ移す — docs/design/anno-merge.md §7 C）
 * 設計は docs/FIELD_DEFINITIONS.md。
 *
 * **値は新しい入れ物に持たない。** 史料・画像の値は、既にある資料情報
 * (sources.metadata / canvases.metadata, migrations/0013) の label / value の並びにそのまま入る。
 * 定義の `label` と資料情報の項目名が同じなら、それがその項目の値。
 * だから定義を足しても消しても、既に入っている値は 1 行も書き換わらない。
 *
 * このファイルが形の唯一の規則。API は `parseFields`（厳密、誤りは例外）、
 * 保存済みの列を読むときは `deserializeFields`（寛容、読めない所は捨てる）を使う。
 */

import type { MetadataEntry } from './metadata';

export const FIELD_LEVELS = ['source', 'canvas', 'char', 'region', 'note'] as const;
export type FieldLevel = (typeof FIELD_LEVELS)[number];

export const FIELD_TYPES = ['text', 'longtext', 'choice', 'flag'] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

/** `flag`（はい・いいえ）の「はい」の値。「いいえ」は項目ごと持たない。 */
export const FLAG_ON = '1';

export interface FieldName {
  ja: string;
  en: string;
}

export interface FieldDef {
  /** 項目名。**資料情報の項目名と一致させて値を探す鍵。** */
  label: string;
  /** 画面に出す名前。`null` なら `label` をそのまま出す。 */
  name: FieldName | null;
  type: FieldType;
  /** `choice` の選択肢。それ以外では空。 */
  options: string[];
  /** 空のときに使う値。**行には書き込まない**（書き込み行数を増やさないため）。 */
  default: string | null;
  /** 空なら「未入力」と出す。保存は止めない。 */
  required: boolean;
  /** 欄の下に出す例。 */
  hint: string | null;
}

export type ProjectFields = Record<FieldLevel, FieldDef[]>;

export const FIELD_LIMITS = {
  perLevel: 50,
  label: 200,
  hint: 200,
  options: 50,
  option: 200,
  value: 5000,
} as const;

export class FieldsError extends Error {}

export const emptyFields = (): ProjectFields => ({ source: [], canvas: [], char: [], region: [], note: [] });

export const hasAnyField = (f: ProjectFields | null): f is ProjectFields =>
  !!f && FIELD_LEVELS.some((l) => f[l].length > 0);

const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

function readString(v: unknown, at: string, max: number, required: boolean): string | null {
  if (v === undefined || v === null || v === '') {
    if (required) throw new FieldsError(`${at} は必須です`);
    return null;
  }
  if (typeof v !== 'string') throw new FieldsError(`${at} は文字列です`);
  const s = v.trim();
  if (!s) {
    if (required) throw new FieldsError(`${at} は必須です`);
    return null;
  }
  if (s.length > max) throw new FieldsError(`${at} は ${max} 文字までです`);
  return s;
}

function readDef(v: unknown, at: string): FieldDef {
  if (!isRecord(v)) throw new FieldsError(`${at} はオブジェクトです`);
  const label = readString(v.label, `${at}.label`, FIELD_LIMITS.label, true)!;

  let name: FieldName | null = null;
  if (v.name !== undefined && v.name !== null) {
    if (!isRecord(v.name)) throw new FieldsError(`${at}.name は {"ja":"...","en":"..."} の形です`);
    const ja = readString(v.name.ja, `${at}.name.ja`, FIELD_LIMITS.label, false) ?? '';
    const en = readString(v.name.en, `${at}.name.en`, FIELD_LIMITS.label, false) ?? '';
    // 両方空は「名前を付けない」と同じ。label を出す。
    if (ja || en) name = { ja, en };
  }

  const type = v.type === undefined ? 'text' : v.type;
  if (typeof type !== 'string' || !(FIELD_TYPES as readonly string[]).includes(type)) {
    throw new FieldsError(`${at}.type は ${FIELD_TYPES.join(' / ')} のいずれかです`);
  }

  let options: string[] = [];
  if (type === 'choice') {
    if (!Array.isArray(v.options) || v.options.length === 0 || v.options.length > FIELD_LIMITS.options) {
      throw new FieldsError(`${at}.options は 1〜${FIELD_LIMITS.options} 件の配列です（選択肢の項目に必要です）`);
    }
    options = [
      ...new Set(v.options.map((o, i) => readString(o, `${at}.options[${i}]`, FIELD_LIMITS.option, true)!)),
    ];
  }

  let def: string | null = readString(v.default, `${at}.default`, FIELD_LIMITS.value, false);
  if (type === 'flag' && def !== null && def !== FLAG_ON) {
    throw new FieldsError(`${at}.default は "${FLAG_ON}"（はい）か省略です`);
  }
  if (type === 'choice' && def !== null && !options.includes(def)) {
    throw new FieldsError(`${at}.default "${def}" が選択肢にありません`);
  }

  if (v.required !== undefined && typeof v.required !== 'boolean') {
    throw new FieldsError(`${at}.required は true か false です`);
  }
  const hint = readString(v.hint, `${at}.hint`, FIELD_LIMITS.hint, false);

  return { label, name, type: type as FieldType, options, default: def, required: v.required === true, hint };
}

/**
 * API から来た定義を検証する。**同じ段の中で label の重複は拒否する** —
 * 同じ項目名が 2 つあると、資料情報のどの値がどちらの欄なのか決まらない。
 * 段が違えば同じ名前でよい（史料の「文書名」と画像の「文書名」は別の値）。
 */
export function parseFields(input: unknown): ProjectFields {
  if (!isRecord(input)) {
    throw new FieldsError('fields は {"source":[...],"canvas":[...],"char":[...],"region":[...],"note":[...]} の形です');
  }
  for (const k of Object.keys(input)) {
    if (!(FIELD_LEVELS as readonly string[]).includes(k)) {
      throw new FieldsError(`fields.${k} は使えません（${FIELD_LEVELS.join(' / ')}）`);
    }
  }
  const out = emptyFields();
  for (const level of FIELD_LEVELS) {
    const list = input[level];
    if (list === undefined || list === null) continue;
    if (!Array.isArray(list) || list.length > FIELD_LIMITS.perLevel) {
      throw new FieldsError(`fields.${level} は ${FIELD_LIMITS.perLevel} 件までの配列です`);
    }
    const seen = new Set<string>();
    out[level] = list.map((x, i) => {
      const d = readDef(x, `fields.${level}[${i}]`);
      if (seen.has(d.label)) throw new FieldsError(`fields.${level}[${i}].label "${d.label}" が重複しています`);
      seen.add(d.label);
      return d;
    });
  }
  return out;
}

/** 保存する形。項目が 1 つも無ければ null（未設定と同じ扱いにする）。 */
export function serializeFields(f: ProjectFields | null): string | null {
  return hasAnyField(f) ? JSON.stringify(f) : null;
}

/** 保存済みの列を読む。読めない項目は捨てる（画面ごと落とさないため）。 */
export function deserializeFields(s: unknown): ProjectFields | null {
  if (typeof s !== 'string' || !s) return null;
  let v: unknown;
  try {
    v = JSON.parse(s);
  } catch {
    return null;
  }
  if (!isRecord(v)) return null;
  const out = emptyFields();
  for (const level of FIELD_LEVELS) {
    const list = v[level];
    if (!Array.isArray(list)) continue;
    const seen = new Set<string>();
    for (const x of list) {
      try {
        const d = readDef(x, level);
        if (seen.has(d.label)) continue;
        seen.add(d.label);
        out[level].push(d);
      } catch {
        // 読めない 1 項目だけ捨てる
      }
    }
  }
  return hasAnyField(out) ? out : null;
}

/**
 * 画面に出す名前。英語の画面では 英語名 → 日本語名 → label、日本語の画面では 日本語名 → label。
 * （label はふつう日本語なので、日本語の画面で英語名に落ちることはさせない。）
 */
export function fieldName(d: FieldDef, lang: 'ja' | 'en'): string {
  if (!d.name) return d.label;
  return (lang === 'en' ? d.name.en || d.name.ja : d.name.ja) || d.label;
}

export interface FieldValue {
  def: FieldDef;
  /** 資料情報に入っている値。無ければ ''（既定値はここに入れない）。 */
  value: string;
}

/**
 * 資料情報を「定義した項目」と「その他の項目」に分ける。
 *
 * 同じ項目名が資料情報に 2 つ以上あるとき（IIIF の metadata は重複を許す）は、
 * 最初の 1 つを定義の欄に、残りを「その他」に回す。値を黙って捨てない。
 */
export function splitByFields(
  defs: readonly FieldDef[],
  entries: readonly MetadataEntry[],
): { defined: FieldValue[]; others: MetadataEntry[] } {
  const labels = new Set(defs.map((d) => d.label));
  const taken = new Map<string, string>();
  const others: MetadataEntry[] = [];
  for (const e of entries) {
    if (labels.has(e.label) && !taken.has(e.label)) taken.set(e.label, e.value);
    else others.push(e);
  }
  return { defined: defs.map((def) => ({ def, value: taken.get(def.label) ?? '' })), others };
}

/** 必須なのに空の項目（既定値があれば空とみなさない）。 */
export function missingRequired(defs: readonly FieldDef[], entries: readonly MetadataEntry[]): FieldDef[] {
  const filled = new Set(entries.filter((e) => e.value.trim() !== '').map((e) => e.label));
  return defs.filter((d) => d.required && d.default === null && !filled.has(d.label));
}

/**
 * 編集画面の入力から、資料情報に保存する並びを組む（`replace` で送る前提）。
 *
 * 並び順は「定義の順 → その他の項目の順」。空の値は落とす（=項目ごと消える）。
 * 既定値と同じ値もそのまま保存する — 人が明示的に選んだ値は、後で既定値を変えても残るべきなので。
 */
export function composeEntries(defined: readonly FieldValue[], others: readonly MetadataEntry[]): MetadataEntry[] {
  const out: MetadataEntry[] = [];
  for (const { def, value } of defined) {
    const v = value.trim();
    if (v) out.push({ label: def.label, value: v });
  }
  for (const e of others) {
    const label = e.label.trim();
    const v = e.value.trim();
    if (label && v) out.push({ label, value: v });
  }
  return out;
}
