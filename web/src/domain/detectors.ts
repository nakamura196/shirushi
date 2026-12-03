/**
 * プロジェクトの「使う検出モデル」(projects.detectors, migrations/0016) の読み書き。純粋な部分だけ。
 *
 * 保存は JSON 文字列 (列は増やさない)。層は char / region / note。
 * **古い保存値は `{"char":..,"region":..}` で note を持たない** — 読むときは note = null にする
 * (マイグレーションで書き換えない: 行を書くと D1 の書き込み行数を食う)。
 */
import type { ProjectDetectors } from '@/storage/types';

export const DETECTOR_LAYERS = ['char', 'region', 'note'] as const;
export type DetectorLayer = (typeof DETECTOR_LAYERS)[number];

const pick = (k: unknown): string | null => (typeof k === 'string' && k.trim() !== '' ? k.trim() : null);

/** 保存された JSON 文字列を読む。壊れていれば・全部空なら null (= 未設定)。 */
export function parseStoredDetectors(s: unknown): ProjectDetectors | null {
  if (typeof s !== 'string') return null;
  try {
    return normalizeDetectors(JSON.parse(s));
  } catch {
    return null;
  }
}

/** 値 (保存値 / API の入力) を {char, region, note} にそろえる。全部空なら null。 */
export function normalizeDetectors(v: unknown): ProjectDetectors | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const d: ProjectDetectors = { char: pick(o.char), region: pick(o.region), note: pick(o.note) };
  return d.char === null && d.region === null && d.note === null ? null : d;
}
