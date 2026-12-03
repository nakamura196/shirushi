/**
 * 書誌メタデータのスライス。
 *
 * 見たいのは 2 つ。
 *   1. **プロジェクトの外を解決しない。** 画像 URL や IIIF canvas id は公開 IIIF なら
 *      複数プロジェクトで同じになりうる。他のプロジェクトのコマに書けてはいけない。
 *   2. **値が同じなら書かない。** 同じ表を何度流しても D1 の書き込み行数を使わない。
 */

import { beforeEach, describe, expect, it } from 'vitest';

import type { Repository } from '../types';
import { canvasUrl, createTestRepo, seedCanvas, seedProject, type SeededProject } from '../testing/harness';

let repo: Repository;
let a: SeededProject;

beforeEach(async () => {
  repo = createTestRepo().repo;
  a = await seedProject(repo, 'a');
});

describe('書き込み先の解決', () => {
  it('5 種類のキーで引け、見つからなければ null', async () => {
    const iiif = 'https://example.invalid/iiif/canvas/1';
    const withIiif = await seedCanvas(repo, a.project.id, a.source.id, a.owner.id, canvasUrl('a', 1), {
      iiifCanvasId: iiif,
    });
    const got = await repo.resolveMetadataTargets(a.project.id, [
      { sourceId: a.source.id },
      { sourceTitle: '史料 A' },
      { canvasId: a.canvasId },
      { iiifCanvasId: iiif },
      { imageUrl: a.imageUrl },
      { imageUrl: 'https://example.invalid/none.jpg' },
    ]);
    expect(got.map((t) => t && `${t.kind}:${t.id}`)).toEqual([
      `source:${a.source.id}`,
      `source:${a.source.id}`,
      `canvas:${a.canvasId}`,
      `canvas:${withIiif}`,
      `canvas:${a.canvasId}`,
      null,
    ]);
  });

  it('他のプロジェクトの史料・コマは解決しない', async () => {
    const b = await seedProject(repo, 'b');
    const got = await repo.resolveMetadataTargets(a.project.id, [
      { sourceId: b.source.id },
      { canvasId: b.canvasId },
      { imageUrl: b.imageUrl },
    ]);
    expect(got).toEqual([null, null, null]);
  });

  it('バインド変数の上限 (100) を超える件数でも引ける', async () => {
    const keys = Array.from({ length: 250 }, (_, i) => ({ imageUrl: `https://example.invalid/x/${i}.jpg` }));
    keys.push({ imageUrl: a.imageUrl });
    const got = await repo.resolveMetadataTargets(a.project.id, keys);
    expect(got.filter(Boolean)).toHaveLength(1);
  });
});

describe('書き込み', () => {
  it('値が同じなら書かない (書き込み件数に数えない)', async () => {
    const w = [
      { kind: 'source' as const, id: a.source.id, metadata: '{"metadata":[],"links":[]}' },
      { kind: 'canvas' as const, id: a.canvasId, metadata: '{"metadata":[{"label":"a","value":"1"}],"links":[]}' },
    ];
    expect(await repo.writeMetadata(w)).toBe(2);
    expect(await repo.writeMetadata(w)).toBe(0);
    expect(await repo.getCanvasMetadata(a.canvasId)).toBe(w[1].metadata);
  });

  it('null に戻せる', async () => {
    await repo.writeMetadata([{ kind: 'source', id: a.source.id, metadata: '{"x":1}' }]);
    expect(await repo.writeMetadata([{ kind: 'source', id: a.source.id, metadata: null }])).toBe(1);
    expect(await repo.getSourceMetadata(a.source.id)).toBeNull();
    expect(await repo.writeMetadata([{ kind: 'source', id: a.source.id, metadata: null }])).toBe(0);
  });

  it('注記の版 (revision) は進めない — 開いているエディタに「他の人が変更」を出さない', async () => {
    const before = await repo.canvasRevision(a.canvasId);
    await repo.writeMetadata([{ kind: 'canvas', id: a.canvasId, metadata: '{"x":1}' }]);
    expect(await repo.canvasRevision(a.canvasId)).toBe(before);
  });

  // 資料情報は書き出しの行に入る。差分の取り込み (filter[updatedSince]) に出すため、コマの updated_at は上げる。
  it('コマの updated_at を上げる — 史料の資料情報ならその史料のコマも。値が同じなら上げない', async () => {
    const at = async () => (await repo.findCanvas(a.canvasId))!.updatedAt;
    const t0 = await at();
    const later = async () => {
      // updated_at は ms 単位の文字列なので、比べられるように時刻を進める
      await new Promise((r) => setTimeout(r, 5));
    };

    await later();
    await repo.writeMetadata([{ kind: 'canvas', id: a.canvasId, metadata: '{"x":1}' }]);
    const t1 = await at();
    expect(t1 > t0).toBe(true);

    await later();
    expect(await repo.writeMetadata([{ kind: 'source', id: a.source.id, metadata: '{"y":1}' }])).toBe(1);
    const t2 = await at();
    expect(t2 > t1).toBe(true);

    await later();
    expect(await repo.writeMetadata([{ kind: 'source', id: a.source.id, metadata: '{"y":1}' }])).toBe(0);
    expect(await repo.writeMetadata([{ kind: 'canvas', id: a.canvasId, metadata: '{"x":1}' }])).toBe(0);
    expect(await at()).toBe(t2);
  });
});
