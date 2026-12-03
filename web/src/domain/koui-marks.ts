/**
 * 校異の書き写しにある傍記号 (○｜●) の読み方と入れ方 (2026-11-05 決定)。
 *
 * 書き写しは 1 列の文字列なので、紙面で字の横にある記号を、字の前後どちらかに置くしかない。決まりは:
 *   ① ○｜● は、付く字の直前に置く。2 字以上にかかる線は字ごとに置く
 *   ② 書入の括弧「（あ）」は、記号の付いた字の直後
 *   ③ 朱は記号の直後 (｜朱は)。2 字以上にかかる線では、最後の記号の直後に 1 つ
 *   ④ 補入してミセケチにした字は ○｜ の順
 * 紙面では ○｜ は字の左傍、● は右傍 (凡例、docs/hanrei.md)。
 * 説明の資料は koui-apparatus の docs/slides/bouki/。
 *
 * ここでは文字列を「字と、字に付いた記号」の並びに読み (parseReading)、
 * 決まりから外れていそうな所を拾い (markWarnings)、記号ボタンの入れ方を決める (insertMark)。
 */

export type MarkChar = '○' | '｜' | '●';
export const MARKS: readonly MarkChar[] = ['○', '｜', '●'];
const isMark = (c: string): c is MarkChar => (MARKS as readonly string[]).includes(c);

/** 略號。koui-apparatus の scripts/sigla.py の全帖の略號と、河・別 (marks.py と同じ集合)。 */
export const SIGLA = new Set(
  Array.from('七三二佐俊保兼冬冷別前加勝図国國圖坂大定宮家富尾島平御慈明曼松桃榊横橫氏池河海為爲畊相秀肖西言讃谿鎭長阿陽靑青靜飯高鳳麥麦'),
);

export interface Mark {
  m: MarkChar;
  /** 朱で施された記号 (記号の直後の「朱」)。 */
  shu: boolean;
}

export interface Unit {
  /** 字。〳〵 は 2 文字で 1 つ。記号だけが残ったときは空。 */
  ch: string;
  marks: Mark[];
  /** 字の直後の書入「（…）」の中身。 */
  note?: string;
  /** 記号に付かない「朱」 (小さく赤で出す)。 */
  shu?: boolean;
  /** 異文の末尾の略號。 */
  siglum?: boolean;
}

/** — で区切った 1 つ分。0 番目は底本の見出し、1 番目から異文。 */
export type Segment = Unit[];

export function parseSegment(s: string): Segment {
  const cs = Array.from(s);
  const out: Unit[] = [];
  let pending: Mark[] = [];
  for (let i = 0; i < cs.length; ) {
    const c = cs[i];
    if (isMark(c)) {
      const mk: Mark = { m: c, shu: false };
      i++;
      if (cs[i] === '朱') {
        mk.shu = true;
        i++;
      } else if (cs[i] === '（' && cs[i + 1] === '朱' && cs[i + 2] === '）') {
        // 凡例の例「○（朱）」の形。朱の印として読む
        mk.shu = true;
        i += 3;
      }
      pending.push(mk);
      continue;
    }
    if (c === '（') {
      const j = cs.indexOf('）', i + 1);
      const end = j < 0 ? cs.length : j;
      const note = cs.slice(i + 1, end).join('');
      const last = out[out.length - 1];
      if (last && !pending.length && last.note === undefined && last.ch) last.note = note;
      else {
        out.push({ ch: '', marks: pending, note });
        pending = [];
      }
      i = end + 1;
      continue;
    }
    let ch = c;
    if (c === '〳' && cs[i + 1] === '〵') ch = '〳〵';
    else if (isDigit(c)) {
      // 数字の並び (「……13」「次頁9」) は 1 つの字として扱い、縦書きで立てて出す
      let k = i + 1;
      while (k < cs.length && isDigit(cs[k])) k++;
      ch = cs.slice(i, k).join('');
    }
    i += Array.from(ch).length;
    if (ch === '朱' && !pending.length) out.push({ ch, marks: [], shu: true });
    else out.push({ ch, marks: pending });
    pending = [];
  }
  if (pending.length) out.push({ ch: '', marks: pending });
  return out;
}

const isDigit = (c: string) => /^[0-9０-９]$/.test(c);

/** 数字だけの字 (縦書きで立てて出す)。 */
export const isNumber = (s: string) => s !== '' && Array.from(s).every(isDigit);

/**
 * — で区切る。ただし括弧の中の — では区切らない。
 * 「國（なりける—なる國）」は國の書入が「なりける—なる國」であって、異文の区切りではない
 * (先に — で切ると括弧が途中で切れ、紙面に無い閉じ括弧が出ていた。2026-11-20)。
 */
export function splitSegments(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const c of text) {
    if (c === '（') depth++;
    else if (c === '）') depth = Math.max(0, depth - 1);
    if (c === '—' && depth === 0) {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  out.push(cur);
  return out;
}

export function parseReading(text: string): Segment[] {
  return splitSegments(text).map((s, k) => {
    const seg = parseSegment(s);
    if (k > 0) {
      for (let i = seg.length - 1; i >= 0; i--) {
        const u = seg[i];
        if (!SIGLA.has(u.ch) || u.note !== undefined) break;
        u.siglum = true;
        if (u.marks.length) break; // 記号の付いた略號は、略號の始まりとみなす (警告で拾う)
      }
    }
    return seg;
  });
}

export type MarkWarning = 'before-siglum' | 'at-end' | 'before-paren';

export const MARK_WARNING_TEXT: Record<MarkWarning, string> = {
  'before-siglum': '記号が略號の直前にあります。記号は、付く字の前に置きます（かくて○陽 → かく○て陽）',
  'at-end': '記号の後に字がありません。記号は、付く字の前に置きます',
  'before-paren': '記号が括弧の直前にあります。書入の括弧は字の後に置きます（お｜（あ） → ｜お（あ））',
};

/** 決まりから外れていそうな所。文字列だけで分かるもの (略號の直前・末尾・括弧の直前の記号) に限る。 */
export function markWarnings(text: string): MarkWarning[] {
  const w = new Set<MarkWarning>();
  for (const seg of parseReading(text)) {
    for (const u of seg) {
      if (!u.marks.length) continue;
      if (u.siglum) w.add('before-siglum');
      else if (!u.ch && u.note !== undefined) w.add('before-paren');
      else if (!u.ch) w.add('at-end');
    }
  }
  return [...w];
}

/** 字として数えないもの (記号を付ける先にならない)。 */
const NOT_BASE = new Set(['○', '｜', '●', '朱', '（', '）', '—']);

/**
 * 記号ボタンの入れ方。カーソルの後の字の前に入れる。
 *   - 字を選んでいれば、選んだ字ごとに入れる (括弧の中は飛ばす)
 *   - カーソルが記号の列の途中でも、その列が付く字に入れる。○ は列の先頭、ほかは字の直前 (○｜ の順になる)
 * 戻り値の caret は、記号を付けた (最後の) 字の後。続けて押すと次の字に付く。
 */
export function insertMark(
  text: string,
  start: number,
  end: number,
  m: MarkChar,
): { text: string; caret: number } {
  const cs = Array.from(text);
  // 位置は UTF-16 の単位で来るので、文字の番号に直す
  const toIdx = (pos: number) => Array.from(text.slice(0, pos)).length;
  const a = toIdx(start);
  const z = toIdx(end);

  const targets: number[] = [];
  if (z > a) {
    let depth = 0;
    for (let i = a; i < z; i++) {
      if (cs[i] === '（') depth++;
      else if (cs[i] === '）') depth = Math.max(0, depth - 1);
      else if (!depth && !NOT_BASE.has(cs[i]) && cs[i] !== '〵') targets.push(i);
    }
  } else {
    let p = a;
    while (p < cs.length && (isMark(cs[p]) || (cs[p] === '朱' && p > 0 && isMark(cs[p - 1])))) p++;
    if (p < cs.length && !NOT_BASE.has(cs[p])) targets.push(p);
  }

  if (!targets.length) {
    // 付ける字が無い (末尾など)。そのままカーソルに入れる (警告が出る)
    const out = [...cs.slice(0, a), m, ...cs.slice(z)];
    return { text: out.join(''), caret: [...cs.slice(0, a), m].join('').length };
  }

  const out = [...cs];
  // 後ろから入れると、前の番号がずれない
  for (let k = targets.length - 1; k >= 0; k--) {
    let at = targets[k];
    if (m === '○') {
      // 記号の列の先頭へ (補入してミセケチは ○｜)
      while (at > 0 && (isMark(out[at - 1]) || (out[at - 1] === '朱' && at > 1 && isMark(out[at - 2])))) at--;
    }
    out.splice(at, 0, m);
  }
  const last = targets[targets.length - 1];
  const chLen = cs[last] === '〳' && cs[last + 1] === '〵' ? 2 : 1;
  const lastAfter = last + targets.length + chLen;
  return { text: out.join(''), caret: out.slice(0, lastAfter).join('').length };
}

/**
 * 朱のボタン。カーソルの直前が「記号の列 + 字」なら、その列の直後 (字の前) に入れる。
 * 記号を押した直後 (カーソルが字の後) に朱を押しても、決まりどおり「｜朱く」になる。ほかはカーソルに入れる。
 */
export function insertShu(text: string, start: number, end: number): { text: string; caret: number } {
  const cs = Array.from(text);
  const a = Array.from(text.slice(0, start)).length;
  const z = Array.from(text.slice(0, end)).length;
  if (z === a) {
    let base = a - 1;
    if (base > 0 && cs[base] === '〵' && cs[base - 1] === '〳') base--;
    if (base > 0 && !NOT_BASE.has(cs[base]) && isMark(cs[base - 1])) {
      const out = [...cs.slice(0, base), '朱', ...cs.slice(base)];
      return { text: out.join(''), caret: out.slice(0, a + 1).join('').length };
    }
  }
  const out = [...cs.slice(0, a), '朱', ...cs.slice(z)];
  return { text: out.join(''), caret: out.slice(0, a + 1).join('').length };
}
