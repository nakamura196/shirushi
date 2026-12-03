/**
 * 1 字ごとの項目の値 (chars.attrs, migrations/0021)。
 *
 * 項目の定義は `projects.fields.char` (domain/fields.ts)。値は「項目名 → 文字列」の
 * 平らなオブジェクトで、**項目名は定義の `label` と同じ**（資料情報と同じ作り）。
 * 定義を後から消しても入っている値は残る — 定義に無い項目は「その他」として持ち続ける。
 *
 * 書き込み行数を増やさないため、**空の値と既定値と同じ値は持たない**。
 * 何も入っていない字は NULL のまま（行に何も書かない）。
 */

import { FLAG_ON, type FieldDef } from './fields';

export type CharAttrs = Record<string, string>;
/** 変更の指定。値が `null` か空文字ならその項目を消す。 */
export type CharAttrsPatch = Record<string, string | null>;

export const CHAR_ATTRS_LIMITS = {
  keys: 50,
  key: 100,
  value: 2000,
} as const;

export class CharAttrsError extends Error {}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

/** 定義の既定値と同じ値かどうか。既定値は行に書かない。 */
function isDefault(defs: readonly FieldDef[], key: string, value: string): boolean {
  const d = defs.find((x) => x.label === key);
  return !!d && d.default !== null && d.default === value;
}

/**
 * 保存する形に整える。空・空白だけ・既定値と同じ値の項目を落とし、何も残らなければ null。
 * **定義に無い項目は落とさない**（定義を消したあとも値を失わないため）。
 */
export function normalizeCharAttrs(
  attrs: Readonly<Record<string, string>> | null | undefined,
  charFields: readonly FieldDef[],
): CharAttrs | null {
  if (!attrs) return null;
  const out: CharAttrs = {};
  for (const [k, raw] of Object.entries(attrs)) {
    if (typeof raw !== 'string') continue;
    const v = raw.trim();
    if (!v || isDefault(charFields, k, v)) continue;
    out[k] = v;
  }
  return Object.keys(out).length > 0 ? out : null;
}

/** 現在の値に変更を重ねる。`null` / 空文字は削除、それ以外は設定。結果は `normalizeCharAttrs` を通す。 */
export function mergeCharAttrs(
  current: Readonly<Record<string, string>> | null | undefined,
  patch: Readonly<CharAttrsPatch>,
  charFields: readonly FieldDef[],
): CharAttrs | null {
  const next: Record<string, string> = { ...(current ?? {}) };
  for (const [k, v] of Object.entries(patch)) {
    if (v === null || v.trim() === '') delete next[k];
    else next[k] = v;
  }
  return normalizeCharAttrs(next, charFields);
}

/** 2 つの値が同じ中身か（キーの順は問わない）。書き込みを省くための比較。 */
export function sameCharAttrs(a: CharAttrs | null, b: CharAttrs | null): boolean {
  const ka = Object.keys(a ?? {});
  const kb = Object.keys(b ?? {});
  if (ka.length !== kb.length) return false;
  return ka.every((k) => (a ?? {})[k] === (b ?? {})[k]);
}

/**
 * API から来た変更を検証する。形の誤りは `CharAttrsError`（ルートが 400 にする）。
 * はい・いいえの項目は、定義があれば "1" か空だけを受ける。
 */
export function parseCharAttrsPatch(input: unknown, charFields: readonly FieldDef[] = []): CharAttrsPatch {
  if (!isRecord(input)) throw new CharAttrsError('attrs は {"項目名": "値"} の形です');
  const entries = Object.entries(input);
  if (entries.length > CHAR_ATTRS_LIMITS.keys) {
    throw new CharAttrsError(`attrs は ${CHAR_ATTRS_LIMITS.keys} 項目までです`);
  }
  const out: CharAttrsPatch = {};
  for (const [k, v] of entries) {
    if (!k.trim() || k.length > CHAR_ATTRS_LIMITS.key) {
      throw new CharAttrsError(`attrs の項目名は 1〜${CHAR_ATTRS_LIMITS.key} 文字です`);
    }
    if (v !== null && typeof v !== 'string') {
      throw new CharAttrsError(`attrs.${k} は文字列か null です`);
    }
    if (typeof v === 'string' && v.length > CHAR_ATTRS_LIMITS.value) {
      throw new CharAttrsError(`attrs.${k} は ${CHAR_ATTRS_LIMITS.value} 文字までです`);
    }
    const def = charFields.find((d) => d.label === k);
    if (def?.type === 'flag' && v !== null && v.trim() !== '' && v.trim() !== FLAG_ON) {
      throw new CharAttrsError(`attrs.${k} は "${FLAG_ON}"（はい）か空です`);
    }
    out[k] = v;
  }
  return out;
}

/**
 * 保存済みの列を読む。壊れた JSON や形違いは null（画面ごと落とさないため）。
 * 文字列以外の値は捨てる。
 */
export function deserializeCharAttrs(s: unknown): CharAttrs | null {
  if (typeof s !== 'string' || !s) return null;
  let v: unknown;
  try {
    v = JSON.parse(s);
  } catch {
    return null;
  }
  if (!isRecord(v)) return null;
  const out: CharAttrs = {};
  for (const [k, x] of Object.entries(v)) if (typeof x === 'string' && x !== '') out[k] = x;
  return Object.keys(out).length > 0 ? out : null;
}

export const serializeCharAttrs = (a: CharAttrs | null | undefined): string | null =>
  a && Object.keys(a).length > 0 ? JSON.stringify(a) : null;

/** `from` から `to` に戻す（または進める）ための変更。取り消しで使う。 */
export function diffCharAttrs(from: CharAttrs | null, to: CharAttrs | null): CharAttrsPatch {
  const patch: CharAttrsPatch = {};
  for (const k of new Set([...Object.keys(from ?? {}), ...Object.keys(to ?? {})])) {
    const a = from?.[k] ?? null;
    const b = to?.[k] ?? null;
    if (a !== b) patch[k] = b;
  }
  return patch;
}
