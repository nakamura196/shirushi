import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { AnnotationListPanel, statusMark, toRows, type AnnotationListLabels } from './AnnotationListPanel';
import type { CharAnnotation, KaoAnnotation } from '@/storage/types';

const kao = (over: Partial<KaoAnnotation> = {}): KaoAnnotation =>
  ({
    id: 'k1',
    canvasId: 'c1',
    b: [0, 0, 10, 10],
    person: '',
    personId: null,
    detScore: 0.9,
    provenance: 'auto',
    note: null,
    autoPerson: null,
    autoB: null,
    machine: null,
    updatedBy: 'u1',
    updatedAt: '2026-09-17T00:00:00.000Z',
    ...over,
  }) as KaoAnnotation;

const noChars: CharAnnotation[] = [];

describe('toRows（注記の一覧の行）', () => {
  it('値が空のときは、呼び出し側から渡した文言を出す', () => {
    const [row] = toRows(noChars, [kao()], undefined, '（種類未選択）');
    expect(row.label).toBe('（種類未選択）');
  });

  it('文言を渡さないときだけ、従来の「（人物未入力）」に落ちる', () => {
    const [row] = toRows(noChars, [kao()]);
    expect(row.label).toBe('（人物未入力）');
  });

  // 人物名を入れた直後に却下理由を押すと「入力が消えた」ように見えていた回帰の防止。
  it('却下した行は、理由と一緒に入力してあった値も出す', () => {
    const [row] = toRows(noChars, [kao({ provenance: 'rejected', note: '草名', person: '浅井長政' })]);
    expect(row.label).toBe('✕ 草名 （浅井長政）');
  });

  it('値が空のまま却下したときは、理由だけを出す', () => {
    const [row] = toRows(noChars, [kao({ provenance: 'rejected', note: '影字' })]);
    expect(row.label).toBe('✕ 影字');
  });

  it('色は表示されている値で引く（複数クラスでは表示名が入る）', () => {
    const [row] = toRows(noChars, [kao({ person: '顔', provenance: 'fixed' })], { 顔: '#c2410c' });
    expect(row.color).toBe('#c2410c');
  });

  it('却下した行には色を付けない', () => {
    const [row] = toRows(noChars, [kao({ person: '顔', provenance: 'rejected', note: '人形・面' })], {
      顔: '#c2410c',
    });
    expect(row.color).toBeUndefined();
  });
});

// 2026-09-28 の指摘: 「正しい」を押しても一覧の行の見た目が変わらず、
// 確認済みか未確認かが一覧から分からなかった。
describe('注記の一覧の状態の印', () => {
  it('確認済みは ✓、自動・取り込み（未確認）は ○、却下は印なし（文言が ✕ で始まる）', () => {
    expect(statusMark('fixed')).toBe('✓');
    expect(statusMark('auto')).toBe('○');
    expect(statusMark('imported')).toBe('○');
    expect(statusMark('rejected')).toBe('');
  });

  it('一覧を描くと、行ごとに状態の印が出る', () => {
    const labels = {
      title: '注記の一覧',
      kindAll: 'すべて',
      kindChar: '文字',
      kindKao: '枠',
      provenanceAll: 'すべて',
      provenance: { auto: '自動', imported: '取り込み', fixed: '確認済み', rejected: '却下' },
      empty: 'なし',
      hide: '隠す',
      show: '出す',
      lock: '固定',
      unlock: '固定をやめる',
      count: '{n} 件',
    } satisfies AnnotationListLabels;
    const html = renderToStaticMarkup(
      createElement(AnnotationListPanel, {
        chars: noChars,
        kaos: [
          kao({ id: 'a', provenance: 'fixed', person: 'ドーム' }),
          kao({ id: 'b', provenance: 'imported', person: '柱' }),
          kao({ id: 'c', provenance: 'rejected', note: '重複', person: '柱' }),
        ],
        selection: null,
        hiddenIds: new Set<string>(),
        lockedIds: new Set<string>(),
        onSelect: () => {},
        onToggleHide: () => {},
        onToggleLock: () => {},
        labels,
      }),
    );
    const marks = [...html.matchAll(/data-status="(\w+)"[^>]*>([^<]*)</g)].map((m) => [m[1], m[2]]);
    expect(marks).toEqual([
      ['fixed', '✓'],
      ['imported', '○'],
      ['rejected', ''],
    ]);
  });
});
