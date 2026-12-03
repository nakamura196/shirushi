/**
 * プロジェクトのタスク定義の解決規則 (migrations/0016)。
 *
 * ここの要は **「何も設定していないプロジェクトの見た目・挙動が 1 バイトも変わらない」**
 * という契約。本番には花押プロジェクトが 1 件（123 史料 / 393 コマ / 花押 419 件）あり、
 * そこが変わらないことがこの一連の変更の前提になっている。
 * この describe が赤くなったら、その退行を疑うこと。
 */
import { describe, expect, it } from 'vitest';

import {
  LEGACY_REJECT_REASONS,
  RESERVED_SHORTCUT_KEYS,
  classOf,
  reasonsFor,
  resolveTask,
} from './task';
import { testProject } from '@/storage/testing/project-fixture';
import { REGION_CLASS_COLORS, type RegionClass } from '@/storage/types';

const cls = (over: Partial<RegionClass> & Pick<RegionClass, 'id'>): RegionClass => ({
  name: { ja: over.id, en: '' },
  color: null,
  key: null,
  reasons: null,
  ...over,
});

describe('未設定のプロジェクト (objectLabel などが全部 null。既定は中立な「対象」)', () => {
  it('層は両方使う', () => {
    expect(resolveTask(testProject(), 'ja').layers).toEqual({ chars: true, regions: true });
  });

  it('クラスは 1 件だけの合成クラスで、multiClass は false', () => {
    const t = resolveTask(testProject(), 'ja');
    expect(t.multiClass).toBe(false);
    expect(t.classes).toHaveLength(1);
    expect(t.classes[0].name).toBe('対象');
    // **色を当てない。** 当てると CanvasStage の「出所で色を変える」出し分けを
    // 上書きしてしまい、既存プロジェクトの枠の色が変わる。
    expect(t.classes[0].color).toBeNull();
    expect(t.classes[0].key).toBeNull();
  });

  it('却下理由は中立な既定 2 つで、ロケールに合わせて訳される', () => {
    expect(resolveTask(testProject(), 'ja').classes[0].reasons).toEqual(['対象ではない', 'その他']);
    expect(resolveTask(testProject(), 'en').classes[0].reasons).toEqual(['not the object', 'other']);
    expect(LEGACY_REJECT_REASONS).toEqual(['対象ではない', 'その他']);
  });

  it('検出器は指定なし (ブラウザの選択に任せる)', () => {
    expect(resolveTask(testProject(), 'ja').detectors).toEqual({ char: null, region: null, note: null });
  });
});

describe('使う層', () => {
  it('片方だけを使うプロジェクトを表せる', () => {
    const face = resolveTask(testProject({ layers: { chars: false, regions: true } }), 'ja');
    expect(face.layers).toEqual({ chars: false, regions: true });
    const ocr = resolveTask(testProject({ layers: { chars: true, regions: false } }), 'ja');
    expect(ocr.layers).toEqual({ chars: true, regions: false });
  });
});

describe('領域のクラス一覧', () => {
  const faceProject = testProject({
    regionClasses: [
      cls({ id: 'face', name: { ja: '顔', en: 'face' }, key: '1' }),
      cls({ id: 'seal', name: { ja: '印章', en: 'seal' }, color: '#1d4ed8', key: '2' }),
    ],
  });

  it('multiClass が true になり、並び順どおりに解決される', () => {
    const t = resolveTask(faceProject, 'ja');
    expect(t.multiClass).toBe(true);
    expect(t.classes.map((c) => c.id)).toEqual(['face', 'seal']);
    expect(t.classes.map((c) => c.name)).toEqual(['顔', '印章']);
  });

  it('英語が空でなければ英語ロケールで英語が出る', () => {
    expect(resolveTask(faceProject, 'en').classes.map((c) => c.name)).toEqual(['face', 'seal']);
  });

  it('英語が空なら英語ロケールでも日本語が出る (ja 必須 / en 省略可)', () => {
    const p = testProject({ regionClasses: [cls({ id: 'x', name: { ja: '図像', en: '' } })] });
    expect(resolveTask(p, 'en').classes[0].name).toBe('図像');
  });

  it('色は指定があればそれ、無ければ 2 件目以降に既定の色を割り当てる', () => {
    const t = resolveTask(faceProject, 'ja');
    // 1 件目は色なし = 従来の CSS 変数のまま。色を明示した 2 件目はその色。
    expect(t.classes[0].color).toBeNull();
    expect(t.classes[1].color).toBe('#1d4ed8');
    const noColors = resolveTask(
      testProject({ regionClasses: [cls({ id: 'a' }), cls({ id: 'b' }), cls({ id: 'c' })] }),
      'ja',
    );
    expect(noColors.classes[0].color).toBeNull();
    expect(noColors.classes[1].color).toBe(REGION_CLASS_COLORS[1]);
    expect(noColors.classes[2].color).toBe(REGION_CLASS_COLORS[2]);
  });

  it('classOf はラベル欄の値からクラスを引く', () => {
    const t = resolveTask(faceProject, 'ja');
    expect(classOf(t, 'face')?.name).toBe('顔');
    expect(classOf(t, 'seal')?.name).toBe('印章');
    // 設定に無い値は undefined。画面はここで注意書きを出し、値は消さない。
    expect(classOf(t, 'ghost')).toBeUndefined();
  });

  it('未設定のプロジェクトでは classOf が何を渡しても唯一のクラスを返す', () => {
    // 未設定のとき person は人物名 (足利義満) でクラスではない。
    // 「どの行もこの 1 クラスに属する」と読めるのが正しい。
    const t = resolveTask(testProject(), 'ja');
    expect(classOf(t, '足利義満')?.name).toBe('対象');
    expect(classOf(t, '')?.name).toBe('対象');
  });
});

describe('却下理由の引き方', () => {
  it('クラスが理由を持てばそれを使う', () => {
    const p = testProject({
      regionClasses: [
        cls({ id: 'face', reasons: [{ ja: '人形・面', en: 'doll or mask' }] }),
        cls({ id: 'seal' }),
      ],
      rejectReasons: [{ ja: 'ほかの理由', en: 'other' }],
    });
    const t = resolveTask(p, 'ja');
    expect(reasonsFor(t, 'face')).toEqual(['人形・面']);
    // 理由を持たないクラスはプロジェクト共通の理由に落ちる
    expect(reasonsFor(t, 'seal')).toEqual(['ほかの理由']);
  });

  it('クラスもプロジェクトも理由を持たなければ既定の 2 つに落ちる', () => {
    const t = resolveTask(testProject({ regionClasses: [cls({ id: 'face' })] }), 'ja');
    expect(reasonsFor(t, 'face')).toEqual(['対象ではない', 'その他']);
  });

  it('設定に無い値の領域でも理由は必ず 1 件以上返る (却下できなくならない)', () => {
    const t = resolveTask(
      testProject({ regionClasses: [cls({ id: 'face', reasons: [{ ja: '人形', en: '' }] })] }),
      'ja',
    );
    expect(reasonsFor(t, 'ghost').length).toBeGreaterThan(0);
  });
});

describe('ショートカットキーの予約', () => {
  it('エディタが使っている 1 文字キーが列挙されている', () => {
    // ここが実装と食い違うと、設定画面で割り当てられたキーが「押しても効かない」
    // または「別の操作を奪う」になる。EditorClient.tsx のキー操作と対応させること。
    expect([...RESERVED_SHORTCUT_KEYS].sort()).toEqual([',', '.', 'c', 'f', 'h', 'k', 'v']);
  });
});
