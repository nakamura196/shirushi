/**
 * IIIF マニフェストからの書誌の取り出し。v2 と v3 で置き場所も値の形も違うので、両方を見る。
 */

import { describe, expect, it } from 'vitest';

import { metadataFromIiifManifest, readLangValue, stripHtml } from './iiif-metadata';

const v3 = {
  '@context': 'http://iiif.io/api/presentation/3/context.json',
  id: 'https://example.invalid/iiif/doc1/manifest',
  type: 'Manifest',
  label: { ja: ['金沢文庫文書'] },
  metadata: [
    { label: { ja: ['請求番号'] }, value: { none: ['金文-123'] } },
    { label: { en: ['Date'], ja: ['年代'] }, value: { ja: ['元弘三年'], en: ['1333'] } },
    { label: { ja: ['空'] }, value: { ja: [''] } },
  ],
  requiredStatement: { label: { ja: ['所蔵'] }, value: { ja: ['<b>称名寺</b>（神奈川県立金沢文庫保管）'] } },
  homepage: [{ id: 'https://db.example.invalid/item/123', type: 'Text', label: { ja: ['金沢文庫 DB'] } }],
  seeAlso: [{ id: 'https://db.example.invalid/item/123.json', type: 'Dataset', format: 'application/ld+json' }],
  rights: 'http://creativecommons.org/licenses/by/4.0/',
  items: [
    {
      id: 'https://example.invalid/iiif/doc1/canvas/1',
      type: 'Canvas',
      metadata: [{ label: { ja: ['紙番号'] }, value: { none: ['1'] } }],
      homepage: [{ id: 'https://db.example.invalid/item/123/p1', label: { ja: ['この紙'] } }],
    },
    { id: 'https://example.invalid/iiif/doc1/canvas/2', type: 'Canvas' },
  ],
};

const v2 = {
  '@context': 'http://iiif.io/api/presentation/2/context.json',
  '@id': 'https://example.invalid/iiif/v2/manifest.json',
  '@type': 'sc:Manifest',
  metadata: [
    { label: 'Title', value: [{ '@value': 'Kanazawa', '@language': 'en' }, { '@value': '金沢', '@language': 'ja' }] },
    { label: '作者', value: ['甲', '乙'] },
  ],
  attribution: 'Kanagawa Prefectural Kanazawa-bunko Museum',
  related: 'https://db.example.invalid/v2/item',
  license: { '@id': 'https://example.invalid/terms' },
  sequences: [{ canvases: [{ '@id': 'https://example.invalid/v2/c1', metadata: [{ label: '丁', value: '1オ' }] }] }],
};

describe('値の読み方', () => {
  it('タグを落とし、改行は残す', () => {
    expect(stripHtml('<p>一行目</p><p>二行目<br/>三行目 &amp; 四</p>')).toBe('一行目\n二行目\n三行目 & 四');
  });

  it('言語は ja を優先する (v2 / v3 とも)', () => {
    expect(readLangValue({ en: ['Date'], ja: ['年代'] })).toBe('年代');
    expect(readLangValue([{ '@value': 'x', '@language': 'en' }, { '@value': 'い', '@language': 'ja' }])).toBe('い');
  });
});

describe('v3 マニフェスト', () => {
  const out = metadataFromIiifManifest(v3)!;

  it('史料の欄: metadata と requiredStatement を組に、空の値は捨てる', () => {
    expect(out.manifest.metadata).toEqual([
      { label: '請求番号', value: '金文-123' },
      { label: '年代', value: '元弘三年' },
      { label: '所蔵', value: '称名寺（神奈川県立金沢文庫保管）' },
    ]);
  });

  it('史料の欄: homepage・seeAlso・rights をリンクに', () => {
    expect(out.manifest.links).toEqual([
      { label: '金沢文庫 DB', url: 'https://db.example.invalid/item/123' },
      { label: 'データ (JSON)', url: 'https://db.example.invalid/item/123.json' },
      { label: '利用条件', url: 'http://creativecommons.org/licenses/by/4.0/' },
    ]);
  });

  it('コマの欄: 何か持つキャンバスだけを返す', () => {
    expect([...out.canvases.keys()]).toEqual(['https://example.invalid/iiif/doc1/canvas/1']);
    expect(out.canvases.get('https://example.invalid/iiif/doc1/canvas/1')).toEqual({
      metadata: [{ label: '紙番号', value: '1' }],
      links: [{ label: 'この紙', url: 'https://db.example.invalid/item/123/p1' }],
    });
  });
});

describe('v2 マニフェスト', () => {
  const out = metadataFromIiifManifest(v2)!;

  it('多言語・複数値・attribution を読む', () => {
    expect(out.manifest.metadata).toEqual([
      { label: 'Title', value: '金沢' },
      { label: '作者', value: '甲\n乙' },
      { label: 'Attribution', value: 'Kanagawa Prefectural Kanazawa-bunko Museum' },
    ]);
  });

  it('related と license をリンクに、キャンバスの metadata も読む', () => {
    expect(out.manifest.links.map((l) => l.url)).toEqual([
      'https://db.example.invalid/v2/item',
      'https://example.invalid/terms',
    ]);
    expect(out.canvases.get('https://example.invalid/v2/c1')?.metadata).toEqual([{ label: '丁', value: '1オ' }]);
  });
});

it('マニフェストでなければ null', () => {
  expect(metadataFromIiifManifest({ type: 'Collection', items: [] })).toBeNull();
  expect(metadataFromIiifManifest('x')).toBeNull();
});
