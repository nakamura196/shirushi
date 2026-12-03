import { canSeeMembers } from '@/domain/access';
import { HttpError, jsonResponse, readJson, requireProjectRole, withAuth } from '@/lib/api-route';
import { METADATA_LIMITS } from '@/domain/metadata';
import type { DetectorLayer } from '@/domain/detectors';
import { detectorsFor } from '@/inference/config';
import { RESERVED_SHORTCUT_KEYS } from '@/domain/task';
import { ExportProfileError, parseExportProfiles } from '@/domain/exportProfile';
import { FieldsError, hasAnyField, parseFields } from '@/domain/fields';
import {
  MAX_FACETS,
  MAX_REGION_CLASSES,
  MAX_REJECT_REASONS,
  PROJECT_WORKFLOWS,
  type LocalizedText,
  type ProjectDetectors,
  type ProjectWorkflow,
  type RegionClass,
  type RejectReason,
  type TaskLayers,
  type Visibility,
} from '@/storage/types';

/** `RegionClass.id` の長さ上限。`kaos.person` にそのまま入るので短く抑える。 */
const MAX_CLASS_ID = 64;

/**
 * 使う層 (migrations/0016)。`{"chars":bool,"regions":bool}`。
 * **両方 false は拒否する** — 注記を一切付けられないプロジェクトになり、
 * 画面が「何もできない箱」になるため。設定を消したい時は `null` を送る。
 */
function readLayers(v: unknown): TaskLayers {
  if (!v || typeof v !== 'object') {
    throw new HttpError(400, 'layers は {"chars":true,"regions":true} の形です');
  }
  const o = v as Record<string, unknown>;
  for (const k of ['chars', 'regions'] as const) {
    if (o[k] !== undefined && typeof o[k] !== 'boolean') {
      throw new HttpError(400, `layers.${k} は true か false です`);
    }
  }
  const layers = { chars: o.chars !== false, regions: o.regions !== false };
  if (!layers.chars && !layers.regions) {
    throw new HttpError(400, 'layers は chars / regions のどちらかを true にしてください（両方 false では注記を付けられません）');
  }
  return layers;
}

/**
 * 領域の層のクラス一覧 (migrations/0016)。
 *
 * `id` は `kaos.person` にそのまま入る値なので、**プロジェクト内で一意**であることを
 * ここで保証する。重複を許すと、同じ `person` の行がどのクラスの色・却下理由を
 * 使うのかが決まらない。
 */
function readRegionClasses(v: unknown): RegionClass[] {
  if (!Array.isArray(v) || v.length === 0 || v.length > MAX_REGION_CLASSES) {
    throw new HttpError(400, `regionClasses は 1〜${MAX_REGION_CLASSES} 件の配列です`);
  }
  const seen = new Set<string>();
  const keys = new Set<string>();
  return v.map((x, i) => {
    const at = `regionClasses[${i}]`;
    if (!x || typeof x !== 'object') throw new HttpError(400, `${at} はオブジェクトです`);
    const o = x as Record<string, unknown>;
    if (typeof o.id !== 'string' || o.id.trim() === '' || o.id.trim().length > MAX_CLASS_ID) {
      throw new HttpError(400, `${at}.id は 1〜${MAX_CLASS_ID} 文字の文字列です（この値が領域のラベル欄に入ります）`);
    }
    const id = o.id.trim();
    if (seen.has(id)) throw new HttpError(400, `${at}.id "${id}" が重複しています`);
    seen.add(id);
    const name = readLocalizedText(o.name, `${at}.name`, METADATA_LIMITS.label);
    let color: string | null = null;
    if (o.color !== undefined && o.color !== null) {
      if (typeof o.color !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(o.color)) {
        throw new HttpError(400, `${at}.color は #rrggbb の形です`);
      }
      color = o.color.toLowerCase();
    }
    let key: string | null = null;
    if (o.key !== undefined && o.key !== null && o.key !== '') {
      if (typeof o.key !== 'string' || [...o.key].length !== 1) {
        throw new HttpError(400, `${at}.key は 1 文字です`);
      }
      key = o.key;
      if (RESERVED_SHORTCUT_KEYS.includes(key)) {
        throw new HttpError(
          400,
          `${at}.key "${key}" はエディタの操作で使っています (${RESERVED_SHORTCUT_KEYS.join(' ')})`,
        );
      }
      if (keys.has(key)) throw new HttpError(400, `${at}.key "${key}" が重複しています`);
      keys.add(key);
    }
    let reasons: RejectReason[] | null = null;
    if (o.reasons !== undefined && o.reasons !== null) {
      if (!Array.isArray(o.reasons) || o.reasons.length === 0 || o.reasons.length > MAX_REJECT_REASONS) {
        throw new HttpError(400, `${at}.reasons は 1〜${MAX_REJECT_REASONS} 件の配列です（省略するとプロジェクト共通の却下理由を使います）`);
      }
      reasons = o.reasons.map((r) => readLocalizedText(r, `${at}.reasons[]`, METADATA_LIMITS.label));
    }
    return { id, name, color, key, reasons };
  });
}

/**
 * 使う検出モデル (migrations/0016)。**登録されていない id は拒否する** —
 * 黙って受け取ると、エディタを開いた人には「探すもの」が勝手に既定へ戻ったように見えて、
 * 設定したはずの検出器が使われない理由が分からなくなる。
 */
function readDetectors(v: unknown): ProjectDetectors {
  if (!v || typeof v !== 'object') {
    throw new HttpError(400, 'detectors は {"char":"komonjo","region":"kao","note":"koten-ocr"} の形です');
  }
  const o = v as Record<string, unknown>;
  // 選べる id は登録簿 (inference/config.ts) の層ごとの検出モデル。
  const pick = (field: DetectorLayer): string | null => {
    const raw = o[field];
    if (raw === undefined || raw === null || raw === '') return null;
    const ids = detectorsFor(field).map((d) => d.id);
    if (typeof raw !== 'string' || !ids.includes(raw)) {
      throw new HttpError(400, `detectors.${field} は ${ids.join(' / ')} のいずれかです`);
    }
    return raw;
  };
  return { char: pick('char'), region: pick('region'), note: pick('note') };
}

/**
 * {ja, en} の 2 言語文字列を受け取る欄の検証 (migrations/0015)。
 * **日本語は必須、英語は省略可。** 英語が無い／空なら `''` を保存し、表示側
 * (`domain/vocabulary.ts` の `localize()`) が英語ロケールで日本語にフォールバックする。
 */
function readLocalizedText(v: unknown, field: string, maxLen: number): LocalizedText {
  if (!v || typeof v !== 'object') {
    throw new HttpError(400, `${field} は {"ja":"...","en":"..."} の形です（en は省略できます）`);
  }
  const obj = v as Record<string, unknown>;
  if (typeof obj.ja !== 'string') {
    throw new HttpError(400, `${field}.ja は文字列です`);
  }
  const ja = obj.ja.trim();
  if (!ja || ja.length > maxLen) {
    throw new HttpError(400, `${field}.ja は 1〜${maxLen} 文字です`);
  }
  if (obj.en !== undefined && typeof obj.en !== 'string') {
    throw new HttpError(400, `${field}.en は文字列です（省略できます）`);
  }
  const en = typeof obj.en === 'string' ? obj.en.trim() : '';
  if (en.length > maxLen) {
    throw new HttpError(400, `${field}.en は ${maxLen} 文字までです`);
  }
  return { ja, en };
}

export const GET = withAuth(async (_req, ctx, route) => {
  const { id } = await route.params;
  const { project, role } = await requireProjectRole(ctx, id, 'viewer');
  const [sources, members, invites] = await Promise.all([
    ctx.repo.listSources(id),
    canSeeMembers(role, ctx.user?.isAdmin) ? ctx.repo.listMembers(id) : Promise.resolve([]),
    role === 'owner' ? ctx.repo.listInvites(id) : Promise.resolve([]),
  ]);
  return jsonResponse({ project, role, sources, members, invites });
});

export const PATCH = withAuth(async (req, ctx, route) => {
  const { id } = await route.params;
  await requireProjectRole(ctx, id, 'owner');
  const body = await readJson(req);

  const patch: Record<string, unknown> = {};
  for (const k of ['title', 'description', 'attribution', 'license', 'guidelines'] as const) {
    if (typeof body[k] === 'string') patch[k] = body[k];
  }
  // 作業方針は画面にそのまま出るので、長さだけは受け口で止める
  // (無制限だと 1 プロジェクトの設定でページが実質使えなくなる)。
  if (typeof patch.guidelines === 'string' && patch.guidelines.length > 20000) {
    throw new HttpError(400, 'guidelines が長すぎます (20000 文字まで)');
  }
  // 史料一覧の絞り込みに使う書誌メタデータの項目名 (migrations/0014)。並び順どおりに出る。
  if (body.facets !== undefined) {
    const f = body.facets;
    if (
      !Array.isArray(f) ||
      f.length > MAX_FACETS ||
      !f.every((x) => typeof x === 'string' && x.trim() !== '' && x.length <= METADATA_LIMITS.label)
    ) {
      throw new HttpError(400, `facets は項目名の配列です (${MAX_FACETS} 個まで)`);
    }
    patch.facets = [...new Set(f.map((x: string) => x.trim()))];
  }
  if (body.visibility !== undefined) {
    if (body.visibility !== 'private' && body.visibility !== 'public') {
      throw new HttpError(400, 'visibility は private か public です');
    }
    patch.visibility = body.visibility as Visibility;
  }
  // kaos 層 (花押) の呼び名・属性欄・却下理由。プロジェクトごとに変えられる (migrations/0015)。
  // `null` を渡すと未設定に戻す（= 花押の従来文言に戻る）。
  // 2026-09 の使いやすさ評価 S-11 / docs/WHY_NOT_CVAT.md §3 C6。
  if (body.objectLabel !== undefined) {
    patch.objectLabel = body.objectLabel === null ? null : readLocalizedText(body.objectLabel, 'objectLabel', METADATA_LIMITS.label);
  }
  if (body.personLabel !== undefined) {
    patch.personLabel = body.personLabel === null ? null : readLocalizedText(body.personLabel, 'personLabel', METADATA_LIMITS.label);
  }
  if (body.personPlaceholder !== undefined) {
    patch.personPlaceholder =
      body.personPlaceholder === null
        ? null
        : readLocalizedText(body.personPlaceholder, 'personPlaceholder', METADATA_LIMITS.label);
  }
  if (body.rejectReasons !== undefined) {
    const r = body.rejectReasons;
    if (r === null) {
      patch.rejectReasons = null;
    } else {
      if (!Array.isArray(r) || r.length === 0 || r.length > MAX_REJECT_REASONS) {
        throw new HttpError(400, `rejectReasons は 1〜${MAX_REJECT_REASONS} 件の配列です`);
      }
      patch.rejectReasons = r.map((x) => readLocalizedText(x, 'rejectReasons[]', METADATA_LIMITS.label));
    }
  }
  // プロジェクトのタスク定義 (migrations/0016)。各キーに `null` を渡すと未設定に戻り、
  // 「両方の層 / 単一クラス / ブラウザ任せの検出器」= 今日までの挙動に戻る。
  if (body.layers !== undefined) {
    patch.layers = body.layers === null ? null : readLayers(body.layers);
  }
  if (body.regionClasses !== undefined) {
    patch.regionClasses = body.regionClasses === null ? null : readRegionClasses(body.regionClasses);
  }
  if (body.detectors !== undefined) {
    const d = body.detectors === null ? null : readDetectors(body.detectors);
    // 両方 null は「未設定」と区別がつかないので、NULL に寄せて持ち方を 1 つにする。
    patch.detectors = d === null || (d.char === null && d.region === null && d.note === null) ? null : d;
  }
  // 作業の型 (migrations/0022)。null でふつうの編集画面に戻す。
  if (body.workflow !== undefined) {
    if (body.workflow !== null && !(PROJECT_WORKFLOWS as readonly unknown[]).includes(body.workflow)) {
      throw new HttpError(400, `workflow は ${PROJECT_WORKFLOWS.join(' / ')} か null です`);
    }
    patch.workflow = body.workflow as ProjectWorkflow | null;
  }
  // 項目定義 (migrations/0018, docs/FIELD_DEFINITIONS.md)。`null` か項目 0 個で未設定に戻す。
  // 値は資料情報の同じ項目名に入っているので、定義を消しても値は消えない。
  if (body.fields !== undefined) {
    if (body.fields === null) {
      patch.fields = null;
    } else {
      try {
        const f = parseFields(body.fields);
        patch.fields = hasAnyField(f) ? f : null;
      } catch (e) {
        if (e instanceof FieldsError) throw new HttpError(400, e.message);
        throw e;
      }
    }
  }
  // 書き出しの形式 (migrations/0026, docs/FIELD_DEFINITIONS.md §7)。全部を置き換える。
  // `null` か空の配列で未設定に戻す。項目定義と同じ権限（この PATCH を呼べる人）で変えられる。
  if (body.exportProfiles !== undefined) {
    if (body.exportProfiles === null) {
      patch.exportProfiles = null;
    } else {
      try {
        const list = parseExportProfiles(body.exportProfiles);
        patch.exportProfiles = list.length > 0 ? list : null;
      } catch (e) {
        if (e instanceof ExportProfileError) throw new HttpError(400, e.message);
        throw e;
      }
    }
  }
  await ctx.repo.updateProject(id, patch);
  return jsonResponse({ project: await ctx.repo.findProject(id) });
});

export const DELETE = withAuth(async (_req, ctx, route) => {
  const { id } = await route.params;
  await requireProjectRole(ctx, id, 'owner');
  await ctx.repo.deleteProject(id);
  return jsonResponse({ ok: true });
});
