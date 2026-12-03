/**
 * プロジェクトの PATCH。kaos 層の語彙 (migrations/0015) の検証を中心に見る。
 *
 * 2026-09 の使いやすさ評価 S-11 / docs/WHY_NOT_CVAT.md §3 C6。
 * **日本語は必須、英語は省略可** という仕様 (2026-09-17 のデモ対応) がここで壊れていないかを
 * 確かめる — 日本語だけの入力が API を経由してそのまま往復し、両ロケールで読めること。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/storage', () => ({
  getRepository: async () => (await import('@/lib/testing/route-harness')).routeState.repo,
}));
vi.mock('@/auth/session', () => ({
  readSession: async () => ({
    userId: (await import('@/lib/testing/route-harness')).routeState.userId,
    sessionVersion: 0,
  }),
}));

import { callJson, createRouteTest, type RouteTest } from '@/lib/testing/route-harness';
import { localize } from '@/domain/vocabulary';
import { GET, PATCH } from './route';

let t: RouteTest;

beforeEach(async () => {
  t = await createRouteTest();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const patch = (body: unknown) => callJson(PATCH, { method: 'PATCH', params: { id: t.project.id }, body });

describe('PATCH /projects/{id} — kaos 層の語彙', () => {
  it('日本語だけの入力 (en 省略) が保存され、両ロケールで日本語のまま読める', async () => {
    const r = await patch({
      objectLabel: { ja: '顔' },
      personLabel: { ja: '検出対象' },
      personPlaceholder: { ja: '例: 人物 A' },
      rejectReasons: [{ ja: '顔でない' }, { ja: '影' }],
    });
    expect(r.status).toBe(200);
    expect(r.body.project).toMatchObject({
      objectLabel: { ja: '顔', en: '' },
      personLabel: { ja: '検出対象', en: '' },
      personPlaceholder: { ja: '例: 人物 A', en: '' },
      rejectReasons: [{ ja: '顔でない', en: '' }, { ja: '影', en: '' }],
    });

    // localize() が英語ロケールでも日本語にフォールバックする
    expect(localize(r.body.project.objectLabel, 'ja')).toBe('顔');
    expect(localize(r.body.project.objectLabel, 'en')).toBe('顔');
  });

  it('英語を入れれば英語ロケールではそちらが優先される', async () => {
    const r = await patch({ objectLabel: { ja: '顔', en: 'face' } });
    expect(r.status).toBe(200);
    expect(localize(r.body.project.objectLabel, 'ja')).toBe('顔');
    expect(localize(r.body.project.objectLabel, 'en')).toBe('face');
  });

  it('日本語が無い (英語だけ) は 400 — 黙って捨てず、エラーで示す', async () => {
    const r = await patch({ objectLabel: { en: 'face' } });
    expect(r.status).toBe(400);
    expect((await callJson(GET, { params: { id: t.project.id } })).body.project.objectLabel).toBeNull();
  });

  it('null を渡すと未設定に戻る (花押の従来文言に戻る)', async () => {
    await patch({ objectLabel: { ja: '顔', en: 'face' } });
    const reset = await patch({ objectLabel: null });
    expect(reset.status).toBe(200);
    expect(reset.body.project.objectLabel).toBeNull();
  });

  it('rejectReasons に空配列は 400 (null で未設定にする)', async () => {
    expect((await patch({ rejectReasons: [] })).status).toBe(400);
    const r = await patch({ rejectReasons: null });
    expect(r.status).toBe(200);
    expect(r.body.project.rejectReasons).toBeNull();
  });

  it('owner でなければ 404', async () => {
    const { seedUser } = await import('@/storage/testing/harness');
    const viewer = await seedUser(t.repo, 'viewer', '閲覧者');
    await t.repo.setMemberRole(t.project.id, viewer.id, 'viewer');
    t.as(viewer);
    expect((await patch({ objectLabel: { ja: '顔' } })).status).toBe(404);
  });
});

describe('PATCH /projects/{id} — タスク定義 (migrations/0016)', () => {
  it('層・クラス一覧・検出器をまとめて保存できる', async () => {
    const r = await patch({
      layers: { chars: false, regions: true },
      regionClasses: [
        { id: 'face', name: { ja: '顔', en: 'face' }, color: '#C2410C', key: '1' },
        { id: 'seal', name: { ja: '印章' }, reasons: [{ ja: '印ではない' }] },
      ],
      detectors: { char: 'komonjo', region: 'face', note: 'koten-ocr' },
    });
    expect(r.status).toBe(200);
    expect(r.body.project.layers).toEqual({ chars: false, regions: true });
    expect(r.body.project.regionClasses).toEqual([
      { id: 'face', name: { ja: '顔', en: 'face' }, color: '#c2410c', key: '1', reasons: null },
      { id: 'seal', name: { ja: '印章', en: '' }, color: null, key: null, reasons: [{ ja: '印ではない', en: '' }] },
    ]);
    expect(r.body.project.detectors).toEqual({ char: 'komonjo', region: 'face', note: 'koten-ocr' });
  });

  it('null で未設定に戻る (花押プロジェクトの挙動に戻す口)', async () => {
    await patch({ layers: { chars: true, regions: false }, regionClasses: [{ id: 'x', name: { ja: 'X' } }] });
    const r = await patch({ layers: null, regionClasses: null, detectors: null });
    expect(r.body.project).toMatchObject({ layers: null, regionClasses: null, detectors: null });
  });

  it('両方 false の層は 400 (注記を付ける手段が無くなる)', async () => {
    const r = await patch({ layers: { chars: false, regions: false } });
    expect(r.status).toBe(400);
  });

  it('クラスの id が空・重複なら 400 (黙って捨てない)', async () => {
    expect((await patch({ regionClasses: [{ id: '  ', name: { ja: 'X' } }] })).status).toBe(400);
    expect(
      (
        await patch({
          regionClasses: [
            { id: 'face', name: { ja: '顔' } },
            { id: 'face', name: { ja: '顔 2' } },
          ],
        })
      ).status,
    ).toBe(400);
  });

  it('クラス名の日本語が無ければ 400 (ja 必須 / en 省略可)', async () => {
    expect((await patch({ regionClasses: [{ id: 'face', name: { en: 'face' } }] })).status).toBe(400);
  });

  it('色は #rrggbb 以外を拒否する', async () => {
    expect(
      (await patch({ regionClasses: [{ id: 'face', name: { ja: '顔' }, color: 'red' }] })).status,
    ).toBe(400);
  });

  it('エディタが使っているキーは割り当てられない', async () => {
    // v / c / k / h / f / , / . は EditorClient のキー操作で使用中。
    // 受け取ってしまうと「押しても効かない」か「別の操作を奪う」になる。
    for (const key of ['v', 'c', 'k', 'h', 'f', ',', '.']) {
      const r = await patch({ regionClasses: [{ id: 'face', name: { ja: '顔' }, key }] });
      expect(r.status, `key=${key}`).toBe(400);
    }
    expect((await patch({ regionClasses: [{ id: 'face', name: { ja: '顔' }, key: '1' }] })).status).toBe(200);
  });

  it('キーの重複も拒否する', async () => {
    const r = await patch({
      regionClasses: [
        { id: 'a', name: { ja: 'A' }, key: '1' },
        { id: 'b', name: { ja: 'B' }, key: '1' },
      ],
    });
    expect(r.status).toBe(400);
  });

  it('登録に無い検出器 id は拒否する (黙って既定に戻さない)', async () => {
    expect((await patch({ detectors: { region: 'nope' } })).status).toBe(400);
    expect((await patch({ detectors: { char: 'nope' } })).status).toBe(400);
    expect((await patch({ detectors: { note: 'nope' } })).status).toBe(400);
    // 層が違う id は拒否する (花押は note には使えない)
    expect((await patch({ detectors: { note: 'kao' } })).status).toBe(400);
  });

  it('検出器が両方 null なら未設定として保存する', async () => {
    const r = await patch({ detectors: { char: null, region: null, note: null } });
    expect(r.status).toBe(200);
    expect(r.body.project.detectors).toBeNull();
  });
});

describe('PATCH /projects/{id} — 項目定義 (migrations/0018)', () => {
  it('3 段の定義を保存し、省略した属性は既定で埋まる', async () => {
    const r = await patch({
      fields: {
        source: [{ label: '史料群名' }],
        canvas: [{ label: '文書名', required: true }, { label: '差出', hint: '例: 源頼朝' }],
        char: [
          { label: '区分', type: 'choice', options: ['単漢字', '熟語'], default: '単漢字' },
          { label: '代表フラグ', type: 'flag' },
        ],
      },
    });
    expect(r.status).toBe(200);
    const f = r.body.project.fields;
    expect(f.source).toEqual([
      { label: '史料群名', name: null, type: 'text', options: [], default: null, required: false, hint: null },
    ]);
    expect(f.canvas.map((d: { label: string; required: boolean }) => [d.label, d.required])).toEqual([
      ['文書名', true],
      ['差出', false],
    ]);
    expect(f.char[0]).toMatchObject({ type: 'choice', options: ['単漢字', '熟語'], default: '単漢字' });
  });

  it('null・項目 0 個で未設定に戻る', async () => {
    await patch({ fields: { canvas: [{ label: '文書名' }] } });
    expect((await patch({ fields: { source: [], canvas: [], char: [] } })).body.project.fields).toBeNull();
    await patch({ fields: { canvas: [{ label: '文書名' }] } });
    expect((await patch({ fields: null })).body.project.fields).toBeNull();
  });

  it('同じ段の重複・選択肢の無い選択肢項目は 400', async () => {
    expect((await patch({ fields: { canvas: [{ label: '差出' }, { label: '差出' }] } })).status).toBe(400);
    expect((await patch({ fields: { char: [{ label: '区分', type: 'choice' }] } })).status).toBe(400);
  });
});

describe('GET /projects/{id} — メンバーの一覧', () => {
  const get = () => callJson(GET, { params: { id: t.project.id } });

  it('メンバーには見える', async () => {
    const r = await get();
    expect(r.status).toBe(200);
    expect(r.body.members.length).toBeGreaterThan(0);
  });

  it('公開プロジェクトでも、メンバーでない人にはメールアドレスを返さない', async () => {
    const { seedUser } = await import('@/storage/testing/harness');
    await t.repo.updateProject(t.project.id, { visibility: 'public' });
    t.as(await seedUser(t.repo, 'stranger', '来訪者'));
    const r = await get();
    expect(r.status).toBe(200);
    expect(r.body.members).toEqual([]);
  });
});

describe('PATCH /projects/{id} — 書き出しの形式 (migrations/0026)', () => {
  const profile = {
    id: 'sheet-1',
    name: '一覧',
    unit: 'char',
    columns: [
      { header: '読み', source: { type: 'text' } },
      { header: '丁頁', source: [{ type: 'field', name: '丁頁' }, { type: 'canvasLabel' }] },
    ],
  };

  it('保存して、出どころを配列にそろえて返す。空の配列・null で未設定に戻る', async () => {
    const r = await patch({ exportProfiles: [profile] });
    expect(r.status).toBe(200);
    expect(r.body.project.exportProfiles[0].columns[0].source).toEqual([{ type: 'text' }]);
    expect(r.body.project.exportProfiles[0].columns[1].source).toHaveLength(2);
    expect((await patch({ exportProfiles: [] })).body.project.exportProfiles).toBeNull();
    await patch({ exportProfiles: [profile] });
    expect((await patch({ exportProfiles: null })).body.project.exportProfiles).toBeNull();
  });

  it('未知の種類・id の重複は 400（保存されない）', async () => {
    const bad = { ...profile, columns: [{ header: 'x', source: { type: 'nope' } }] };
    expect((await patch({ exportProfiles: [bad] })).status).toBe(400);
    expect((await patch({ exportProfiles: [profile, profile] })).status).toBe(400);
    expect((await t.repo.findProject(t.project.id))!.exportProfiles).toBeNull();
  });

  it('owner 以外は変えられない', async () => {
    const { seedUser } = await import('@/storage/testing/harness');
    const editor = await seedUser(t.repo, 'editor1', '編集者');
    await t.repo.setMemberRole(t.project.id, editor.id, 'editor');
    t.as(editor);
    expect((await patch({ exportProfiles: [profile] })).status).toBeGreaterThanOrEqual(403);
  });

  it('設定していないプロジェクトは null のまま（自動で何も入らない）', async () => {
    expect((await t.repo.findProject(t.project.id))!.exportProfiles).toBeNull();
  });
});
