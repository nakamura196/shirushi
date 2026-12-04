/**
 * D1 スライス共通の小道具と行マッパ。
 *
 * ここは**全スライスが読む共有ファイル**なので、機能追加のたびに触らずに済むよう
 * 中身を小さく保つ。新しい機能固有のヘルパは、そのスライスのファイルに置くこと
 * (docs/PARALLEL_WORK.md)。
 */

import { parseNoteMetadata, parseNotePoints, parseNoteTags } from '@/domain/notes';
import { parseStoredDetectors } from '@/domain/detectors';
import { deserializeCharAttrs } from '@/domain/charAttrs';
import { deserializeExportProfiles } from '@/domain/exportProfile';
import { deserializeFields } from '@/domain/fields';
import type {
  BBox,
  Canvas,
  CharAnnotation,
  KaoAnnotation,
  LocalizedText,
  NoteAnnotation,
  Project,
  ProjectDetectors,
  RegionClass,
  RejectReason,
  Source,
  TaskLayers,
  User,
} from '../types';
import { PROJECT_WORKFLOWS } from '../types';

export const now = (): string => new Date().toISOString();
export const uid = (): string => crypto.randomUUID();

export const int = (n: number): number => Math.round(n);
/** 省略できる正の整数。正の有限数でなければ null。 */
export const optInt = (n: number | null | undefined): number | null =>
  typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.round(n) : null;

/**
 * 履歴・コメントなど、他の人に見せる名前を取り出す SQL。
 *
 * メールのリンクで入った人は、名前の欄にメールアドレスが入っている。
 * 公開プロジェクトはログインできれば誰でも履歴を読めるので、そのまま返すとアドレスが漏れる。
 * `@` より後ろを落として返す。メンバーの一覧 (メンバーだけが読める) には使わない。
 */
export const publicNameSql = (alias: string): string =>
  `CASE WHEN instr(${alias}.name, '@') > 0 THEN substr(${alias}.name, 1, instr(${alias}.name, '@') - 1) ELSE COALESCE(${alias}.name, '') END`;
export const box = (b: BBox): BBox => [int(b[0]), int(b[1]), int(b[2]), int(b[3])];
/** スコアは小数第 3 位まで。保存量と表示の安定のため。 */
export const score3 = (n: number): number => Math.round(n * 1000) / 1000;

/**
 * 一括 INSERT の 1 文あたりの行数。
 *
 * **D1 は 1 クエリのバインド変数を 100 個までしか受け付けない。**
 * 素直に `VALUES (?,?,…),(?,?,…)` と並べると chars は 1 行 14 個なので、
 * 8 文字あるコマで `too many SQL variables` になる。
 *
 * そこで行データを **JSON 1 個にまとめて渡し `json_each()` で展開する**。
 * バインド変数は行数によらず数個で済む。ここで刻むのは変数の数ではなく、
 * 1 文の JSON が大きくなりすぎないようにするため。
 */
export const INSERT_CHUNK = 500;

export function chunk<T>(xs: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += size) out.push(xs.slice(i, i + size));
  return out;
}


export const toUser = (r: any): User => ({
  id: r.id,
  googleSub: r.google_sub,
  email: r.email,
  name: r.name,
  picture: r.picture,
  createdAt: r.created_at,
  lastSeenAt: r.last_seen_at,
  isAdmin: r.is_admin === 1,
  // migrations/0025 を流す前に新しいコードが動いても、全員がログアウト扱いにならないように 0 と読む
  sessionVersion: r.session_version ?? 0,
});

/** 壊れた値でプロジェクト画面ごと落とさない。読めなければ絞り込み項目なしとして扱う。 */
function parseFacets(s: unknown): string[] {
  if (typeof s !== 'string') return [];
  try {
    const v = JSON.parse(s);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * kaos 層の語彙 (migrations/0015)。列が NULL、または壊れた値なら `null`（未設定）を返す。
 * **既定値で埋めない。** 未設定かどうかを画面側 (domain/vocabulary.ts) が見分けて、
 * 未設定なら花押の従来文言を 1 バイトも変えずに出すため。
 *
 * **日本語は必須、英語は省略可。** `en` が無い／空文字なら `''` として持ち、
 * 表示側 (`domain/vocabulary.ts` の `localize()`) が英語ロケールで日本語にフォールバックする。
 * 明日デモで入力するのが日本語だけでも保存できるようにするための仕様
 * （英語をあとで正式に訳した時と「未入力のまま」を区別するため、複製はしない）。
 */
function parseLocalizedText(s: unknown): LocalizedText | null {
  if (typeof s !== 'string') return null;
  try {
    return parseLocalizedObject(JSON.parse(s));
  } catch {
    return null;
  }
}

/** JSON をほどいた後のオブジェクト 1 個を `LocalizedText` にする（0016 のクラス名でも使う）。 */
function parseLocalizedObject(v: unknown): LocalizedText | null {
  const o = v as { ja?: unknown; en?: unknown } | null;
  if (o && typeof o.ja === 'string' && o.ja.trim() !== '') {
    return { ja: o.ja, en: typeof o.en === 'string' ? o.en : '' };
  }
  return null;
}

function parseRejectReasons(s: unknown): RejectReason[] | null {
  if (typeof s !== 'string') return null;
  try {
    return parseReasonList(JSON.parse(s));
  } catch {
    return null;
  }
}

/** JSON をほどいた後の配列を却下理由の列にする（0016 のクラスごとの理由でも使う）。 */
function parseReasonList(v: unknown): RejectReason[] | null {
  if (!Array.isArray(v) || v.length === 0) return null;
  const out = v
    .map((x) => parseLocalizedObject(x))
    .filter((x): x is RejectReason => x !== null);
  return out.length ? out : null;
}

/**
 * 使う層 (migrations/0016)。列が NULL、または壊れた値なら `null`（未設定 = 両方使う）。
 * **両方 false の値は未設定として扱う** — そうなると注記が一切付けられず、
 * 画面が「何もできない箱」になるため。受け口 (API route) でも弾いているが、
 * 手で SQL を書いた場合などに画面が壊れないようにここでも守る。
 */
function parseLayers(s: unknown): TaskLayers | null {
  if (typeof s !== 'string') return null;
  try {
    const v = JSON.parse(s);
    if (!v || typeof v !== 'object') return null;
    const chars = v.chars !== false;
    const regions = v.regions !== false;
    if (!chars && !regions) return null;
    return { chars, regions };
  } catch {
    return null;
  }
}

/**
 * 領域の層のクラス一覧 (migrations/0016)。読めない要素は落とし、1 件も残らなければ
 * `null`（未設定 = 0015 の単一クラス）を返す。`id` の重複は先に出たものを残す
 * （`kaos.person` の値と 1 対 1 で対応しないと、どのクラスの色を出すかが決まらない）。
 */
function parseRegionClasses(s: unknown): RegionClass[] | null {
  if (typeof s !== 'string') return null;
  try {
    const v = JSON.parse(s);
    if (!Array.isArray(v)) return null;
    const seen = new Set<string>();
    const out: RegionClass[] = [];
    for (const x of v) {
      if (!x || typeof x !== 'object') continue;
      const id = typeof x.id === 'string' ? x.id.trim() : '';
      const name = parseLocalizedObject(x.name);
      if (!id || !name || seen.has(id)) continue;
      seen.add(id);
      out.push({
        id,
        name,
        color: typeof x.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(x.color) ? x.color : null,
        key: typeof x.key === 'string' && x.key.length === 1 ? x.key : null,
        reasons: parseReasonList(x.reasons),
      });
    }
    return out.length ? out : null;
  } catch {
    return null;
  }
}

/** 使う検出モデル (migrations/0016)。全部 null なら未設定と同じなので `null` を返す。 */
const parseDetectors = (s: unknown): ProjectDetectors | null => parseStoredDetectors(s);

export const toProject = (r: any): Project => ({
  id: r.id,
  title: r.title,
  description: r.description,
  ownerId: r.owner_id,
  visibility: r.visibility,
  attribution: r.attribution,
  guidelines: r.guidelines ?? '',
  facets: parseFacets(r.facets),
  objectLabel: parseLocalizedText(r.object_label),
  personLabel: parseLocalizedText(r.person_label),
  personPlaceholder: parseLocalizedText(r.person_placeholder),
  rejectReasons: parseRejectReasons(r.reject_reasons),
  layers: parseLayers(r.layers),
  regionClasses: parseRegionClasses(r.region_classes),
  detectors: parseDetectors(r.detectors),
  workflow: PROJECT_WORKFLOWS.includes(r.workflow) ? r.workflow : null,
  fields: deserializeFields(r.fields),
  exportProfiles: deserializeExportProfiles(r.export_profiles),
  license: r.license,
  personalOf: r.personal_of ?? null,
  collectionUrl: r.collection_url ?? null,
  revision: r.revision,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export const toSource = (r: any): Source => ({
  id: r.id,
  projectId: r.project_id,
  title: r.title,
  sourceUrl: r.source_url,
  sourceType: r.source_type,
  attribution: r.attribution,
  importedFrom: r.imported_from,
  sortOrder: r.sort_order,
  nCanvases: r.n_canvases ?? 0,
  nDone: r.n_done ?? 0,
  nReview: r.n_review ?? 0,
});

export const toCanvas = (r: any): Canvas => ({
  id: r.id,
  projectId: r.project_id,
  sourceId: r.source_id,
  label: r.label,
  sortOrder: r.sort_order,
  imageUrl: r.image_url,
  thumbUrl: r.thumb_url,
  thumbData: r.thumb_data,
  iiifCanvasId: r.iiif_canvas_id,
  width: r.width,
  height: r.height,
  iiifWidth: r.iiif_width ?? null,
  iiifHeight: r.iiif_height ?? null,
  sha256: r.sha256,
  status: r.status,
  nChars: r.n_chars,
  nKaos: r.n_kaos,
  detector: r.detector,
  recognizer: r.recognizer,
  inferMethod: r.infer_method,
  inferredAt: r.inferred_at,
  reviewedBy: r.reviewed_by ?? null,
  reviewedAt: r.reviewed_at ?? null,
  revision: r.revision,
  updatedAt: r.updated_at,
  updatedBy: r.updated_by,
});

export const toChar = (r: any): CharAnnotation => ({
  id: r.id,
  canvasId: r.canvas_id,
  b: [r.x1, r.y1, r.x2, r.y2],
  text: r.text,
  detScore: r.det_score,
  recScore: r.rec_score,
  readingOrder: r.reading_order,
  provenance: r.provenance,
  // 機械の元の値 (migration 0006)。矩形は 4 列とも同時に入るので auto_x1 の有無で判定する。
  autoText: r.auto_text ?? null,
  shownText: r.shown_text ?? null,
  autoB: r.auto_x1 == null ? null : [r.auto_x1, r.auto_y1, r.auto_x2, r.auto_y2],
  // 1 字ごとの項目 (migration 0021)。壊れた JSON は null にして画面ごと落とさない。
  attrs: deserializeCharAttrs(r.attrs),
  updatedBy: r.updated_by,
  updatedAt: r.updated_at,
});

export const toKao = (r: any): KaoAnnotation => ({
  id: r.id,
  canvasId: r.canvas_id,
  b: [r.x1, r.y1, r.x2, r.y2],
  person: r.person,
  personId: r.person_id,
  detScore: r.det_score,
  provenance: r.provenance,
  note: r.note,
  // 機械の元の値 (migration 0007)。矩形は 4 列とも同時に入るので auto_x1 の有無で判定する。
  autoPerson: r.auto_person ?? null,
  autoB: r.auto_x1 == null ? null : [r.auto_x1, r.auto_y1, r.auto_x2, r.auto_y2],
  // 生成 AI の再検証 (migration 0009)。verdict が無ければ「まだ見ていない」= null。
  machine: r.machine_verdict
    ? {
        verdict: r.machine_verdict,
        conf: r.machine_conf ?? null,
        reason: r.machine_reason ?? null,
        by: r.machine_by ?? null,
        at: r.machine_at ?? null,
      }
    : null,
  // 領域ごとの項目 (migration 0026)。壊れた JSON は null にして画面ごと落とさない。
  attrs: deserializeCharAttrs(r.attrs),
  updatedBy: r.updated_by,
  updatedAt: r.updated_at,
});

export const toNote = (r: any): NoteAnnotation => ({
  id: r.id,
  canvasId: r.canvas_id,
  projectId: r.project_id,
  shape: r.shape,
  points: parseNotePoints(r.points),
  b: [r.x1, r.y1, r.x2, r.y2],
  body: r.body,
  bodyFormat: r.body_format,
  metadata: parseNoteMetadata(r.metadata),
  tags: parseNoteTags(r.tags),
  provenance: r.provenance,
  sourceRef: r.source_ref ?? null,
  importBatch: r.import_batch ?? null,
  createdBy: r.created_by ?? null,
  createdAt: r.created_at,
  updatedBy: r.updated_by ?? null,
  updatedAt: r.updated_at,
});
