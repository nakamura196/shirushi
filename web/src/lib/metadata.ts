/**
 * 書誌メタデータの API 共通部分 (ルートから呼ぶ)。
 *
 * 規則そのものは domain/metadata.ts、読み書きは storage/d1/metadata.ts。
 * ここは「API の入力 → 書き込み先の解決 → 追記/置換 → まとめて保存」をつなぐだけ。
 * 1 件ずつの PUT も一括投入も IIIF からの取り込みも、最後は `applyMetadataItems` を通る。
 */

import {
  applyMetadata,
  deserializeMetadata,
  MetadataError,
  parseMetadata,
  serializeMetadata,
  type MetadataMode,
  type ResourceMetadata,
} from '@/domain/metadata';
import type { MetadataKey, Role } from '@/storage/types';

import { HttpError, requireProjectRole, type ApiContext } from './api-route';
import { blockedFetchReason } from './public-url';

/** 一括投入 1 回あたりの件数。コマの一括登録と揃える。 */
export const METADATA_BATCH_MAX = 500;

export interface MetadataItem {
  key: MetadataKey;
  patch: ResourceMetadata;
}

export interface MetadataApplyResult {
  /** 値が変わって書き込んだ件数 */
  updated: number;
  /** 見つかったが値が同じだった件数 (書き込み行数を使っていない) */
  unchanged: number;
  /** 見つからなかった指定。入力の何件目か (0 始まり) とキー */
  notFound: { index: number; key: MetadataKey }[];
}

/** 形の誤りを 400 にする。 */
export function badRequest<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    if (e instanceof MetadataError) throw new HttpError(400, e.message);
    throw e;
  }
}

const KEY_FIELDS = ['sourceId', 'sourceTitle', 'canvasId', 'iiifCanvasId', 'imageUrl'] as const;

/** 一括投入の 1 件を読む。書き込み先の指定はちょうど 1 つ。 */
export function parseItem(raw: unknown, index: number, mode: MetadataMode): MetadataItem {
  const at = `items[${index}]`;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new HttpError(400, `${at} はオブジェクトです`);
  }
  const o = raw as Record<string, unknown>;
  const given = KEY_FIELDS.filter((f) => typeof o[f] === 'string' && o[f] !== '');
  if (given.length !== 1) {
    throw new HttpError(400, `${at}: 書き込み先は ${KEY_FIELDS.join(' / ')} のどれか 1 つで指定してください`);
  }
  const field = given[0];
  const key = { [field]: o[field] as string } as MetadataKey;
  const patch = badRequest(() => parseMetadata(o, at, { allowEmptyValues: mode === 'merge' }));
  return { key, patch };
}

export async function applyMetadataItems(
  ctx: ApiContext,
  projectId: string,
  items: MetadataItem[],
  mode: MetadataMode,
): Promise<MetadataApplyResult> {
  const targets = await ctx.repo.resolveMetadataTargets(
    projectId,
    items.map((i) => i.key),
  );

  // 同じ行を複数の指定が指すことがある (canvasId と imageUrl で同じコマ、など)。
  // 入力の順に積み上げて、最後の結果を 1 回だけ書く。
  const next = new Map<string, { kind: 'source' | 'canvas'; id: string; value: ResourceMetadata }>();
  const notFound: MetadataApplyResult['notFound'] = [];

  items.forEach((item, index) => {
    const t = targets[index];
    if (!t) {
      notFound.push({ index, key: item.key });
      return;
    }
    const k = `${t.kind}:${t.id}`;
    const prev = next.get(k);
    const base = prev ? prev.value : deserializeMetadata(t.current);
    next.set(k, {
      kind: t.kind,
      id: t.id,
      value: applyMetadata(base, item.patch, mode),
    });
  });

  const writes = badRequest(() =>
    [...next.values()].map((w) => ({ kind: w.kind, id: w.id, metadata: serializeMetadata(w.value) })),
  );
  const updated = await ctx.repo.writeMetadata(writes);
  return { updated, unchanged: writes.length - updated, notFound };
}

/** 史料経由で権限を解決する (requireCanvasRole の史料版)。 */
export async function requireSourceRole(ctx: ApiContext, sourceId: string, min: Role) {
  const source = await ctx.repo.findSource(sourceId);
  if (!source) throw new HttpError(404, '史料が見つかりません');
  const { project, role } = await requireProjectRole(ctx, source.projectId, min);
  return { source, project, role };
}

/** マニフェストの大きさの上限。数千コマの IIIF でも数 MB に収まる。 */
const MANIFEST_MAX_BYTES = 20 * 1024 * 1024;
/** 転送を追う回数の上限。 */
const MANIFEST_MAX_REDIRECTS = 5;

/**
 * IIIF マニフェストを取りに行く。失敗は利用者に直せる形の 400 / 502 にする。
 * http(s) 以外と内部ネットワーク宛は取りに行かない (lib/public-url.ts)。
 */
export async function fetchIiifJson(url: string, fetchImpl: typeof fetch = fetch): Promise<unknown> {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new HttpError(400, 'manifestUrl が URL ではありません');
  }

  const refuse = (target: URL) => {
    const reason = blockedFetchReason(target);
    if (reason) throw new HttpError(400, `manifestUrl を取得できません: ${reason}`);
  };

  // 転送は自動で追わない。公開の URL から内部へ転送されると、最初の確認が素通りになる。
  let res: Response;
  let current = u;
  for (let hop = 0; ; hop++) {
    refuse(current);
    try {
      res = await fetchImpl(current.toString(), {
        // **User-Agent を必ず名乗る。** Workers の fetch は既定で名乗らず、史料編纂所の
        // clioapi は User-Agent の無い問い合わせを 403 で断る（2026-10-05、歴代亀鑑の登録で判明）。
        headers: { accept: 'application/ld+json, application/json', 'user-agent': 'shiryo-studio/1.0' },
        redirect: 'manual',
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      throw new HttpError(502, `マニフェストを取得できませんでした: ${u.toString()}`);
    }
    const location = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
    if (!location) break;
    if (hop >= MANIFEST_MAX_REDIRECTS) {
      throw new HttpError(502, `マニフェストの転送が多すぎます: ${u.toString()}`);
    }
    try {
      current = new URL(location, current);
    } catch {
      throw new HttpError(502, `マニフェストの転送先が URL ではありません: ${u.toString()}`);
    }
  }
  if (!res.ok) {
    throw new HttpError(502, `マニフェストの取得に失敗しました (HTTP ${res.status}): ${u.toString()}`);
  }
  const text = await res.text();
  if (text.length > MANIFEST_MAX_BYTES) {
    throw new HttpError(400, 'マニフェストが大きすぎます');
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, 'マニフェストが JSON として読めません');
  }
}
