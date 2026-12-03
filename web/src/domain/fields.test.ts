import { describe, expect, it } from 'vitest';

import {
  composeEntries,
  deserializeFields,
  fieldName,
  FieldsError,
  missingRequired,
  parseFields,
  serializeFields,
  splitByFields,
} from './fields';

describe('parseFields', () => {
  it('省略した属性を既定で埋める', () => {
    const f = parseFields({ canvas: [{ label: ' 文書名 ' }] });
    expect(f.canvas).toEqual([
      { label: '文書名', name: null, type: 'text', options: [], default: null, required: false, hint: null },
    ]);
    expect(f.source).toEqual([]);
    expect(f.char).toEqual([]);
  });

  it('選択肢は必須で、既定値は選択肢の中から', () => {
    expect(() => parseFields({ char: [{ label: '区分', type: 'choice' }] })).toThrow(FieldsError);
    expect(() =>
      parseFields({ char: [{ label: '区分', type: 'choice', options: ['単漢字'], default: '熟語' }] }),
    ).toThrow(/選択肢にありません/);
    const f = parseFields({ char: [{ label: '区分', type: 'choice', options: ['単漢字', '単漢字', '熟語'], default: '単漢字' }] });
    expect(f.char[0].options).toEqual(['単漢字', '熟語']);
  });

  it('はい・いいえの既定値は "1" だけ', () => {
    expect(() => parseFields({ char: [{ label: '代表', type: 'flag', default: 'yes' }] })).toThrow(FieldsError);
    expect(parseFields({ char: [{ label: '代表', type: 'flag', default: '1' }] }).char[0].default).toBe('1');
  });

  it('同じ段の重複は拒否、段が違えば同じ名前でよい', () => {
    expect(() => parseFields({ canvas: [{ label: '文書名' }, { label: '文書名' }] })).toThrow(/重複/);
    const f = parseFields({ source: [{ label: '文書名' }], canvas: [{ label: '文書名' }] });
    expect(f.source[0].label).toBe(f.canvas[0].label);
  });

  it('知らない段・知らない種類は拒否', () => {
    expect(() => parseFields({ page: [] })).toThrow(FieldsError);
    expect(() => parseFields({ canvas: [{ label: 'x', type: 'date' }] })).toThrow(FieldsError);
  });
});

describe('serialize / deserialize', () => {
  it('項目が無ければ null', () => {
    expect(serializeFields(parseFields({}))).toBeNull();
    expect(serializeFields(null)).toBeNull();
  });

  it('往復する', () => {
    const f = parseFields({ canvas: [{ label: '差出', hint: '例: 源頼朝' }] });
    expect(deserializeFields(serializeFields(f))).toEqual(f);
  });

  it('読めない項目だけ捨てる', () => {
    const s = JSON.stringify({ canvas: [{ label: '差出' }, { type: 'text' }, { label: '差出' }] });
    expect(deserializeFields(s)?.canvas.map((d) => d.label)).toEqual(['差出']);
    expect(deserializeFields('{壊れた')).toBeNull();
    expect(deserializeFields(null)).toBeNull();
  });
});

describe('fieldName', () => {
  const [d] = parseFields({ canvas: [{ label: 'sashidashi', name: { ja: '差出', en: '' } }] }).canvas;
  it('英語が無ければ日本語', () => {
    expect(fieldName(d, 'ja')).toBe('差出');
    expect(fieldName(d, 'en')).toBe('差出');
  });
  it('日本語の画面では英語名に落ちない', () => {
    const [e] = parseFields({ canvas: [{ label: '差出', name: { en: 'Sender' } }] }).canvas;
    expect(fieldName(e, 'ja')).toBe('差出');
    expect(fieldName(e, 'en')).toBe('Sender');
  });
  it('名前が無ければ label', () => {
    const [e] = parseFields({ canvas: [{ label: '宛所' }] }).canvas;
    expect(fieldName(e, 'en')).toBe('宛所');
  });
});

describe('splitByFields / composeEntries', () => {
  const defs = parseFields({ canvas: [{ label: '文書名', required: true }, { label: '差出' }, { label: '宛所', default: '不明' }] }).canvas;

  it('定義の項目と、その他の項目に分ける。重複の 2 つ目以降はその他へ', () => {
    const { defined, others } = splitByFields(defs, [
      { label: '整理番号', value: '481' },
      { label: '差出', value: '源頼朝' },
      { label: '差出', value: '北条時政' },
    ]);
    expect(defined.map((x) => [x.def.label, x.value])).toEqual([
      ['文書名', ''],
      ['差出', '源頼朝'],
      ['宛所', ''],
    ]);
    expect(others).toEqual([
      { label: '整理番号', value: '481' },
      { label: '差出', value: '北条時政' },
    ]);
  });

  it('定義の順、その他の順に並べ、空は落とす', () => {
    const { defined, others } = splitByFields(defs, [
      { label: '整理番号', value: '481' },
      { label: '差出', value: '源頼朝' },
    ]);
    defined[0].value = '下文';
    defined[1].value = '  ';
    expect(composeEntries(defined, [...others, { label: '', value: 'x' }])).toEqual([
      { label: '文書名', value: '下文' },
      { label: '整理番号', value: '481' },
    ]);
  });

  it('必須で空の項目。既定値があれば数えない', () => {
    expect(missingRequired(defs, []).map((d) => d.label)).toEqual(['文書名']);
    expect(missingRequired(defs, [{ label: '文書名', value: '下文' }])).toEqual([]);
  });
});

describe('領域の段 (region, migrations/0026)', () => {
  it('region の定義を受け、保存して読み戻せる。段が無い古い保存値も読める', async () => {
    const { parseFields, serializeFields, deserializeFields } = await import('./fields');
    const f = parseFields({ region: [{ label: '備考' }] });
    expect(f.region.map((d) => d.label)).toEqual(['備考']);
    expect(deserializeFields(serializeFields(f))!.region).toHaveLength(1);
    const old = deserializeFields(JSON.stringify({ source: [{ label: 'a', type: 'text', options: [] }], canvas: [], char: [] }));
    expect(old!.region).toEqual([]);
  });
});
