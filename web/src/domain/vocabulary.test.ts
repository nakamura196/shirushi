/**
 * kaos 層の語彙 (migrations/0015) の解決規則。
 *
 * 2026-09 の使いやすさ評価 S-11 / docs/WHY_NOT_CVAT.md §3 C6。
 * **未設定なら customized=false になり、呼び出し側は中立な既定文言（対象）をそのまま使う**
 * という契約がここの要。
 */
import { describe, expect, it } from 'vitest';

import { genericLabels, localize, resolveVocabulary } from './vocabulary';
import { testProject as baseProject } from '@/storage/testing/project-fixture';

describe('resolveVocabulary', () => {
  it('全部未設定なら customized=false', () => {
    const v = resolveVocabulary(baseProject(), 'ja');
    expect(v.customized).toBe(false);
    expect(v.obj).toBe('対象');
  });

  it('1 つでも設定されていれば customized=true', () => {
    const v = resolveVocabulary(baseProject({ personLabel: { ja: '検出対象', en: '' } }), 'ja');
    expect(v.customized).toBe(true);
  });

  it('日本語だけの設定 (en 空文字) は、英語ロケールでも日本語にフォールバックする', () => {
    const p = baseProject({ objectLabel: { ja: '顔', en: '' } });
    expect(resolveVocabulary(p, 'ja').obj).toBe('顔');
    expect(resolveVocabulary(p, 'en').obj).toBe('顔');
  });

  it('英語が設定されていれば英語ロケールではそちらを使う', () => {
    const p = baseProject({ objectLabel: { ja: '顔', en: 'face' } });
    expect(resolveVocabulary(p, 'en').obj).toBe('face');
  });

  it('rejectReasons が未設定なら中立な既定 2 択', () => {
    expect(resolveVocabulary(baseProject(), 'ja').reasons).toEqual(['対象ではない', 'その他']);
    expect(resolveVocabulary(baseProject(), 'en').reasons).toEqual(['not the object', 'other']);
  });

  it('属性欄の見出しとプレースホルダの既定も中立', () => {
    const ja = resolveVocabulary(baseProject(), 'ja');
    expect([ja.obj, ja.attr, ja.placeholder]).toEqual(['対象', 'メモ', '例: 自由に記入']);
    const en = resolveVocabulary(baseProject(), 'en');
    expect([en.obj, en.attr, en.placeholder]).toEqual(['object', 'Memo', 'e.g. free text']);
  });
});

describe('localize', () => {
  it('ja は常に ja を返す', () => {
    expect(localize({ ja: '花押', en: 'kaō' }, 'ja')).toBe('花押');
  });
  it('en が空なら ja にフォールバック', () => {
    expect(localize({ ja: '顔', en: '' }, 'en')).toBe('顔');
    expect(localize({ ja: '顔', en: '  ' }, 'en')).toBe('顔');
  });
});

describe('genericLabels', () => {
  it('顔検出プロジェクトの日本語文言に対象名が入る', () => {
    const v = resolveVocabulary(baseProject({ objectLabel: { ja: '顔', en: 'face' } }), 'ja');
    const g = genericLabels(v, 'ja');
    expect(g.toolKao).toBe('顔の枠を描く');
    expect(g.detectKao).toBe('顔を自動で探す');
    expect(g.kindKao).toBe('顔');
  });

  it('英語ロケールでも対象名が入る', () => {
    const v = resolveVocabulary(baseProject({ objectLabel: { ja: '顔', en: 'face' } }), 'en');
    const g = genericLabels(v, 'en');
    expect(g.toolKao).toBe('Draw a “face” box');
    expect(g.layerKaos).toBe('“face” boxes');
  });
});
