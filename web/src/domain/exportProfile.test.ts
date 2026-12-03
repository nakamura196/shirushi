import { describe, expect, it } from 'vitest';

import {
  deserializeExportProfiles,
  ExportProfileError,
  parseExportProfiles,
  parseProfileJson,
  serializeExportProfiles,
} from './exportProfile';

const ok = { id: 'a-1', name: '表', unit: 'char', columns: [{ header: 'h', source: { type: 'text' } }] };

describe('parseExportProfiles', () => {
  it('出どころは 1 件のオブジェクトでも配列でもよく、配列に揃える', () => {
    const [p] = parseExportProfiles([{ ...ok, columns: [{ header: 'a', source: { type: 'text' } }, { header: 'b', source: [{ type: 'field', name: 'F' }, { type: 'canvasLabel' }] }] }]);
    expect(p.columns[0].source).toEqual([{ type: 'text' }]);
    expect(p.columns[1].source).toHaveLength(2);
    expect(p.skip).toEqual([]);
    expect(p.regionClasses).toBeNull();
  });
  it('未知の種類・id の重複・上限・形の誤りは拒否する', () => {
    const bad = (x: unknown) => expect(() => parseExportProfiles(x)).toThrow(ExportProfileError);
    bad([{ ...ok, columns: [{ header: 'h', source: { type: 'nope' } }] }]);
    bad([ok, ok]);
    bad([{ ...ok, id: 'a b' }]);
    bad([{ ...ok, unit: 'page' }]);
    bad([{ ...ok, columns: [] }]);
    bad([{ ...ok, columns: [{ header: 'h', source: [] }] }]);
    bad([{ ...ok, columns: [{ header: 'h', source: { type: 'field' } }] }]);
    bad([{ ...ok, regionClasses: ['x'] }]); // unit が char
    bad([{ ...ok, skip: ['x'] }]);
    bad('x');
    bad(Array.from({ length: 21 }, (_, i) => ({ ...ok, id: `p${i}` })));
    bad([{ ...ok, columns: Array.from({ length: 101 }, () => ({ header: 'h', source: { type: 'blank' } })) }]);
  });
  it('領域は regionClasses を持てる', () => {
    const [p] = parseExportProfiles([{ ...ok, unit: 'region', regionClasses: ['face', 'face'] }]);
    expect(p.regionClasses).toEqual(['face']);
  });
});

describe('保存と読み戻し', () => {
  it('往復しても同じ。空は null', () => {
    const list = parseExportProfiles([ok]);
    const s = serializeExportProfiles(list);
    expect(deserializeExportProfiles(s)).toEqual(list);
    expect(serializeExportProfiles([])).toBeNull();
    expect(deserializeExportProfiles(null)).toBeNull();
    expect(deserializeExportProfiles('{')).toBeNull();
  });
  it('読めない 1 件だけ捨てる', () => {
    const s = JSON.stringify([ok, { id: 'x' }]);
    expect(deserializeExportProfiles(s)?.map((p) => p.id)).toEqual(['a-1']);
  });
  it('JSON の読み込みは 1 件でも一覧でも受ける', () => {
    expect(parseProfileJson(JSON.stringify(ok))).toHaveLength(1);
    expect(parseProfileJson(JSON.stringify([ok]))).toHaveLength(1);
    expect(() => parseProfileJson('{')).toThrow(ExportProfileError);
  });
});
