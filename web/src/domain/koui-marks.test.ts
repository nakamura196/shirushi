import { describe, expect, it } from 'vitest';

import { insertMark, insertShu, markWarnings, parseReading } from './koui-marks';

const show = (text: string) =>
  parseReading(text).map((seg) =>
    seg
      .map(
        (u) =>
          u.marks.map((m) => `[${m.m}${m.shu ? '朱' : ''}]`).join('') +
          u.ch +
          (u.note !== undefined ? `(${u.note})` : '') +
          (u.siglum ? '*' : ''),
      )
      .join(' '),
  );

/** 文字列の中の | をカーソルとして、記号を入れる。 */
const press = (withCaret: string, m: '○' | '｜' | '●') => {
  const a = withCaret.indexOf('^');
  const z = withCaret.lastIndexOf('^');
  const text = withCaret.replaceAll('^', '');
  const r = insertMark(text, a, z === a ? a : z - 1, m);
  return r.text.slice(0, r.caret) + '^' + r.text.slice(r.caret);
};

describe('parseReading', () => {
  it('記号は次の字に付く', () => {
    expect(show('なりゆく—○な○りゆく池')).toEqual(['な り ゆ く', '[○]な [○]り ゆ く 池*']);
  });

  it('括弧は前の字の書入、朱は記号の印', () => {
    expect(show('あしかる—｜お（あ）しかる大')).toEqual(['あ し か る', '[｜]お(あ) し か る 大*']);
    expect(show('x—も｜う｜朱く（て朱）しつめて大')[1]).toBe('も [｜]う [｜朱]く(て朱) し つ め て 大*');
    expect(show('x—人○｜な')[1]).toBe('人 [○][｜]な');
    expect(show('x—の○（朱）大')[1]).toBe('の [○朱]大*');
  });

  it('括弧の中の — では区切らない (書入の中身)', () => {
    expect(show('さきの世—いかなりける陽國（なりける—なる國）—さきのよ')).toEqual([
      'さ き の 世',
      'い か な り け る 陽 國(なりける—なる國)',
      'さ き の よ',
    ]);
  });

  it('数字の並びは 1 字', () => {
    expect(show('x—……13あるまし')[1]).toBe('… … 13 あ る ま し');
    expect(show('x—次頁9いと')[1]).toBe('次 頁 9 い と');
  });

  it('〳〵 は 1 字', () => {
    expect(show('x—か〳〵大')[1]).toBe('か 〳〵 大*');
  });
});

describe('markWarnings', () => {
  it('決まりどおりなら何も出ない', () => {
    expect(markWarnings('かくて—かく○て陽')).toEqual([]);
    expect(markWarnings('のせ—の●せ（そ）う大')).toEqual([]);
  });
  it('略號の直前・末尾・括弧の直前を拾う', () => {
    expect(markWarnings('かくて—かくて○陽')).toEqual(['before-siglum']);
    expect(markWarnings('もう—もう｜く｜朱')).toEqual(['at-end']);
    expect(markWarnings('おしかる—お｜（あ）しかる大')).toEqual(['before-paren']);
  });
});

describe('insertMark', () => {
  it('カーソルの後の字の前に入れ、カーソルはその字の後へ', () => {
    expect(press('かく^て陽', '○')).toBe('かく○て^陽');
    expect(press('かく○て^陽', '○')).toBe('かく○て○陽^');
  });
  it('選んだ字ごとに入れる', () => {
    expect(press('むつひ^きこえ^池', '○')).toBe('むつひ○き○こ○え^池');
    expect(press('^お（あ）し^かる', '｜')).toBe('｜お（あ）｜し^かる');
  });
  it('○ は記号の列の先頭へ (○｜ の順)', () => {
    expect(press('人｜^な', '○')).toBe('人○｜な^');
    expect(press('人^｜な', '○')).toBe('人○｜な^');
  });
});

describe('insertShu', () => {
  it('記号を押した直後なら、記号の直後に入る', () => {
    const r = insertShu('｜く', 2, 2);
    expect(r.text).toBe('｜朱く');
    expect(r.caret).toBe(3);
  });
  it('ほかはカーソルに入れる', () => {
    expect(insertShu('くて', 1, 1).text).toBe('く朱て');
  });
});
