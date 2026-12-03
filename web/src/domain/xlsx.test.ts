import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';

import { buildXlsx, columnName } from './xlsx';

const open = (bytes: Uint8Array) => {
  const files = unzipSync(bytes);
  return Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strFromU8(v)]));
};

describe('columnName', () => {
  it('A〜Z の次は AA', () => {
    expect([0, 25, 26, 34, 701, 702].map(columnName)).toEqual(['A', 'Z', 'AA', 'AI', 'ZZ', 'AAA']);
  });
});

describe('buildXlsx', () => {
  it('Excel が読むのに要る 5 つの部品を入れる', () => {
    const files = open(buildXlsx('字典', [['親字'], ['大']]));
    expect(Object.keys(files).sort()).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'xl/_rels/workbook.xml.rels',
      'xl/workbook.xml',
      'xl/worksheets/sheet1.xml',
    ]);
    expect(files['xl/workbook.xml']).toContain('name="字典"');
  });

  it('文字列は文字列のまま、数値だけ数値で書く（文字コードを数値と取り違えさせない）', () => {
    const sheet = open(buildXlsx('s', [['82E5', 4611]]))['xl/worksheets/sheet1.xml'];
    expect(sheet).toContain('<c r="A1" t="inlineStr"><is><t xml:space="preserve">82E5</t></is></c>');
    expect(sheet).toContain('<c r="B1"><v>4611</v></c>');
  });

  it('記号を逃がし、XML に書けない制御文字を落とす', () => {
    const sheet = open(buildXlsx('s', [['a<b&"c"\u0001']]))['xl/worksheets/sheet1.xml'];
    expect(sheet).toContain('a&lt;b&amp;&quot;c&quot;</t>');
  });

  it('空のセルは書かない', () => {
    const sheet = open(buildXlsx('s', [['', null, 'x']]))['xl/worksheets/sheet1.xml'];
    expect(sheet).toContain('<row r="1"><c r="C1" t="inlineStr">');
  });

  it('シート名に使えない記号を除き、31 字で切る', () => {
    const wb = open(buildXlsx('a/b:c' + 'x'.repeat(40), [[]]))['xl/workbook.xml'];
    expect(wb).toMatch(/name="a b cx{26}"/);
  });
});
