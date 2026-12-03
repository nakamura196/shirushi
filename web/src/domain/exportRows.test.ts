import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { parseProfileJson, type ExportProfile } from './exportProfile';
import { charCode, exportRows, iiifCropUrl, iiifScale, iiifXywh, needsReadings, profileHeader, sortExportPages, type ExportPageItem } from './exportRows';
import { parseFields } from './fields';
import type { CharExportRow, KaoExportRow } from './origin';

const exampleUrl = new URL('../../../docs/examples/export-profiles/kuzushiji-jiten.json', import.meta.url);
const golden = JSON.parse(readFileSync(new URL('./fixtures/jiten-golden.json', import.meta.url), 'utf8'));

const page = (over: Partial<ExportPageItem> = {}): ExportPageItem => ({
  canvasId: 'cv1',
  imageUrl: 'https://iiif.example.org/img/abc/full/full/0/default.jpg',
  label: '5',
  width: 1000,
  height: 2000,
  iiifCanvasId: 'https://example.org/canvas/1',
  chars: [],
  kaos: [],
  ...over,
});

describe('docs/examples の項目の定義', () => {
  it('API がそのまま受け付ける形である', () => {
    const url = new URL('../../../docs/examples/export-profiles/kuzushiji-jiten-fields.json', import.meta.url);
    const parsed = parseFields(JSON.parse(readFileSync(url, 'utf8')));
    expect(parsed.source.length + parsed.canvas.length + parsed.char.length).toBe(21);
  });
});

describe('回帰: 字典の例（docs/examples）を読み込むと、以前のコードと同じ行が出る', () => {
  // 以前は web/src/domain/jiten.ts の jitenRows が作っていた行を、固定の期待値（fixtures/jiten-golden.json）にしてある
  const [profile] = parseProfileJson(readFileSync(fileURLToPath(exampleUrl), 'utf8'));

  it('見出しは 35 列で、以前と同じ', () => {
    expect(profileHeader(profile)).toEqual(golden.header);
    expect(profileHeader(profile)).toHaveLength(35);
  });

  it('音訓の表を要る', () => {
    expect(needsReadings(profile)).toBe(true);
  });

  for (const s of golden.scenarios) {
    it(`行が完全に一致する: ${s.name}`, () => {
      const fields = s.fields ? parseFields(s.fields) : null;
      const canvas = page({ ...s.canvas, label: s.canvas.label });
      expect(exportRows(profile, canvas, s.source, fields, golden.readings)).toEqual(s.expected);
    });
  }
});

describe('exportRows', () => {
  const char = (t: string, o: number, extra: Partial<CharExportRow> = {}): CharExportRow => ({ b: [10, 20, 40, 60], t, s: 0.9, o, st: 'fixed', ...extra });
  const kao = (p: string, extra: Partial<KaoExportRow> = {}): KaoExportRow => ({ b: [1, 2, 11, 22], p, st: 'fixed', nt: null, ...extra });
  const prof = (over: Partial<ExportProfile> & Pick<ExportProfile, 'columns' | 'unit'>): ExportProfile => ({
    id: 'p', name: 'p', regionClasses: null, skip: [], ...over,
  });

  it('座標・幅・高さ・読み順・確認状態・コマ・史料の列', () => {
    const p = prof({
      unit: 'char',
      columns: [
        { header: 'a', source: [{ type: 'x1' }] },
        { header: 'w', source: [{ type: 'width' }] },
        { header: 'h', source: [{ type: 'height' }] },
        { header: 's', source: [{ type: 'score' }] },
        { header: 'o', source: [{ type: 'order' }] },
        { header: 'st', source: [{ type: 'status' }] },
        { header: 'l', source: [{ type: 'canvasLabel' }] },
        { header: 'i', source: [{ type: 'canvasId' }] },
        { header: 'ic', source: [{ type: 'iiifCanvasId' }] },
        { header: 't', source: [{ type: 'sourceTitle' }] },
        { header: 'u', source: [{ type: 'imageUrl' }] },
        { header: 'c', source: [{ type: 'constant', value: 'X' }] },
        { header: 'b', source: [{ type: 'blank' }] },
        { header: 'at', source: [{ type: 'autoText' }] },
      ],
    });
    const rows = exportRows(p, page({ chars: [char('大', 2, { at: '太' }), char('般', 1)] }), { title: '巻', metadata: [], links: [] }, null);
    expect(rows[0]).toEqual([10, 30, 40, 0.9, 1, 'fixed', '5', 'cv1', 'https://example.org/canvas/1', '巻', 'https://iiif.example.org/img/abc/full/full/0/default.jpg', 'X', '', '']);
    expect(rows[1][13]).toBe('太');
  });

  it('出どころを並べると、先に空でなかったものを使う', () => {
    const p = prof({ unit: 'char', columns: [{ header: 'h', source: [{ type: 'field', name: 'F' }, { type: 'canvasLabel' }, { type: 'constant', value: 'z' }] }] });
    const cv = page({ label: '', chars: [char('大', 1)] });
    expect(exportRows(p, cv, null, null)[0][0]).toBe('z');
    expect(exportRows(p, { ...cv, label: 'L' }, null, null)[0][0]).toBe('L');
    expect(exportRows(p, { ...cv, label: 'L', metadata: [{ label: 'F', value: 'M' }] }, null, null)[0][0]).toBe('M');
  });

  it('領域: 項目は領域 → コマ → 史料 → 領域の既定値の順。クラスで絞り、却下を除ける', () => {
    const fields = parseFields({ region: [{ label: '備考', default: '既定' }, { label: '種別' }] });
    const p = prof({
      unit: 'region',
      regionClasses: ['face'],
      skip: ['rejected'],
      columns: [
        { header: 'cls', source: [{ type: 'text' }] },
        { header: '備考', source: [{ type: 'field', name: '備考' }] },
        { header: '種別', source: [{ type: 'field', name: '種別' }] },
        { header: 'w', source: [{ type: 'width' }] },
        { header: 'mv', source: [{ type: 'machineVerdict' }] },
        { header: 'nt', source: [{ type: 'rejectReason' }] },
      ],
    });
    const cv = page({ kaos: [kao('face', { attrs: { 種別: '正面' }, mv: 'accept' }), kao('face', { st: 'rejected', nt: '影字' }), kao('hand')] });
    expect(exportRows(p, cv, null, fields)).toEqual([['face', '既定', '正面', 10, 'accept', '']]);
  });

  it('スキップ empty は読みが空の字を除く', () => {
    const p = prof({ unit: 'char', skip: ['empty'], columns: [{ header: 't', source: [{ type: 'text' }] }] });
    expect(exportRows(p, page({ chars: [char(' ', 1), char('般', 2)] }), null, null)).toEqual([['般']]);
  });

  it('音訓・文字コードは 1 字のときだけ。表に無い字は空', () => {
    const p = prof({
      unit: 'char',
      columns: ['onyomi', 'kunyomi', 'daikanwa', 'codepoint'].map((t) => ({ header: t, source: [{ type: t as 'onyomi' }] })),
    });
    const rows = exportRows(p, page({ chars: [char('大', 1), char('御下文', 2)] }), null, null, { 大: ['ダイ', 'おお', '5831'] });
    expect(rows[0]).toEqual(['ダイ', 'おお', '5831', '5927']);
    expect(rows[1]).toEqual(['', '', '', '']);
  });
});

describe('charCode', () => {
  it('1 字の符号位置を 16 進の大文字で', () => {
    expect(charCode('若')).toBe('82E5');
    expect(charCode('𠮟')).toBe('20B9F');
    expect(charCode('御下文')).toBe('');
  });
});

describe('iiifCropUrl', () => {
  it('領域の部分を枠の座標に差し替える', () => {
    expect(iiifCropUrl('https://iiif.example.org/img/abc/full/full/0/default.jpg', [10, 20, 40, 60])).toBe(
      'https://iiif.example.org/img/abc/10,20,30,40/full/0/default.jpg',
    );
    expect(iiifCropUrl('https://iiif.example.org/img/abc/full/!1000,1000/0/default.jpg', [0, 0, 5, 5])).toBe(
      'https://iiif.example.org/img/abc/0,0,5,5/full/0/default.jpg',
    );
  });
  it('IIIF の形でない URL は空', () => {
    expect(iiifCropUrl('https://example.org/a/b.jpg', [0, 0, 5, 5])).toBe('');
  });
});

describe('IIIF の原寸への換算（配信が full/full を縮めて返す場合）', () => {
  // 史料編纂所の実例 (2026-11-13): manifest と info.json は 7360×4912、取り込みは 5000×3337
  const hi = { width: 5000, height: 3337, iiifWidth: 7360, iiifHeight: 4912 };
  const box: [number, number, number, number] = [1000, 500, 1100, 650];

  it('倍率は 原寸 ÷ 取り込んだ大きさ。原寸が無ければ 1', () => {
    const [sx, sy] = iiifScale(hi);
    expect(sx).toBeCloseTo(1.472, 3);
    expect(sy).toBeCloseTo(4912 / 3337, 6);
    expect(iiifScale({ width: 5000, height: 3337 })).toEqual([1, 1]);
    expect(iiifScale({ width: 5000, height: 3337, iiifWidth: null, iiifHeight: null })).toEqual([1, 1]);
    // 高さだけ欠けたら横と同じ倍率
    expect(iiifScale({ width: 5000, height: 3337, iiifWidth: 7360 })).toEqual([1.472, 1.472]);
  });

  it('切り出し URL と xywh は原寸の画素になる', () => {
    expect(iiifXywh(box, iiifScale(hi))).toEqual([1472, 736, 147, 221]);
    expect(iiifCropUrl('https://iiif.example.org/img/abc/full/full/0/default.jpg', box, iiifScale(hi))).toBe(
      'https://iiif.example.org/img/abc/1472,736,147,221/full/0/default.jpg',
    );
  });

  it('書き出しの行: iiifCrop・iiifXywh は換算し、x1..y2 は取り込んだ画像の画素のまま', () => {
    const p: ExportProfile = {
      id: 'p',
      name: 'p',
      regionClasses: null,
      skip: [],
      unit: 'char',
      columns: [
        { header: 'x1', source: [{ type: 'x1' }] },
        { header: 'x2', source: [{ type: 'x2' }] },
        { header: 'crop', source: [{ type: 'iiifCrop' }] },
        { header: 'xywh', source: [{ type: 'iiifXywh' }] },
      ],
    };
    const cv = page({ ...hi, chars: [{ b: box, t: '大', s: 0.9, o: 1, st: 'fixed' }] });
    expect(exportRows(p, cv, null, null)[0]).toEqual([
      1000,
      1100,
      'https://iiif.example.org/img/abc/1472,736,147,221/full/0/default.jpg',
      '1472,736,147,221',
    ]);
    // 原寸が分からない古いコマは、これまでどおり
    const old = page({ width: 5000, height: 3337, chars: [{ b: box, t: '大', s: 0.9, o: 1, st: 'fixed' }] });
    expect(exportRows(p, old, null, null)[0].slice(2)).toEqual([
      'https://iiif.example.org/img/abc/1000,500,100,150/full/0/default.jpg',
      '1000,500,100,150',
    ]);
  });
});

describe('sortExportPages', () => {
  const pg = (sourceId: string, srcOrder: number | undefined, label: string, sortOrder?: number) => ({
    sourceId,
    canvas: page({ label, sortOrder }),
    source: srcOrder === undefined ? null : { title: sourceId, sortOrder: srcOrder, metadata: [], links: [] },
  });
  const keys = (ps: ReturnType<typeof pg>[]) => sortExportPages(ps).map((p) => `${p.sourceId}:${p.canvas.label}`);

  it('史料の並び → 画像の並び → ラベルの順（コマ ID 順に来ても直す）', () => {
    expect(keys([pg('s2', 0, '6', 3), pg('s1', 1, '4', 1), pg('s2', 0, '5', 2), pg('s2', 0, '3', 0), pg('s1', 1, 'b', 0), pg('s1', 1, 'a', 0)])).toEqual([
      's2:3', 's2:5', 's2:6', 's1:a', 's1:b', 's1:4',
    ]);
  });
  it('史料の並びが同じなら史料ごとにまとめ、史料の無いコマは最後', () => {
    expect(keys([pg('x', undefined, '1', 0), pg('b', 0, '1', 0), pg('a', 0, '2', 1), pg('b', 0, '2', 1), pg('a', 0, '1', 0)])).toEqual([
      'a:1', 'a:2', 'b:1', 'b:2', 'x:1',
    ]);
  });
});
