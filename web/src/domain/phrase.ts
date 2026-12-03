/**
 * 語句検索の照合部分。
 *
 * 1 文字の検索 (字形検索) は `chars(project_id, text)` のインデックスだけで済むが、
 * 「この語がどこに出るか」は 1 行 1 文字のテーブルに素直な問い合わせが無い。
 * SQL 側は候補コマを絞るところまでを担当し、読み順に並べた文字列との照合はここでやる。
 *
 * SQL の自己結合 (c2.reading_order = c1.reading_order + 1) で書く手もあるが、
 * **読み順に欠番が出た時 (文字を消した後など) に静かに取りこぼす**。
 * 照合を JS に出しておけば、読み順は「並び」としてしか使わないので欠番に強い。
 *
 * 未読の文字 (text = '') は語の切れ目として扱う。連結時に飛ばしてしまうと、
 * 間に読めていない字が挟まっているだけの並びを語として拾ってしまうため。
 */

import type { BBox } from '@/storage/types';

/** 照合に必要な最小限。読み順に並んでいなくてよい (この中で並べ替える)。 */
export interface PhraseChar {
  id: string;
  text: string;
  b: BBox;
  readingOrder: number;
}

export interface PhraseMatch {
  /** 一致した文字の id (読み順)。エディタでの選択に使う */
  charIds: string[];
  /** 一致した文字それぞれの矩形 */
  boxes: BBox[];
  /** 全体を囲む矩形。**行をまたぐと横に広くなる**ので、切り出し表示は boxes[0] を基準にする */
  b: BBox;
  /** 一致した文字列 (入力そのもの) */
  match: string;
  /** 前後の文脈。区切り (未読の文字・コマの端) では途切れる */
  before: string;
  after: string;
}

/**
 * 未読の文字の位置に置く番兵。ここで語がまたがらないようにする。
 * 検索語に出てこない符号なら何でもよいので U+0000 を使う。
 */
const BREAK = String.fromCharCode(0);

const union = (boxes: BBox[]): BBox => [
  Math.min(...boxes.map((b) => b[0])),
  Math.min(...boxes.map((b) => b[1])),
  Math.max(...boxes.map((b) => b[2])),
  Math.max(...boxes.map((b) => b[3])),
];

/**
 * 1 コマ分の文字から語句の出現をすべて拾う。
 *
 * 文字テーブルの 1 行は必ずしも 1 コードポイントとは限らない (合字や、まだ
 * 分割していない読みが入りうる) ので、連結した文字列上の位置から行へ戻す
 * 対応表を作りながら走査する。
 */
export function findPhrase(
  chars: PhraseChar[],
  phrase: string,
  opts: { context?: number; max?: number } = {},
): PhraseMatch[] {
  if (!phrase || phrase.includes(BREAK)) return [];
  const context = opts.context ?? 8;
  const max = opts.max ?? 20;

  const ordered = [...chars].sort((a, b) => a.readingOrder - b.readingOrder);

  let text = '';
  /** 連結文字列の 1 文字ごとに、それがどの行から来たか (番兵は -1) */
  const owner: number[] = [];
  for (const [i, c] of ordered.entries()) {
    const s = c.text === '' ? BREAK : c.text;
    text += s;
    for (let k = 0; k < s.length; k++) owner.push(c.text === '' ? -1 : i);
  }

  const out: PhraseMatch[] = [];
  let from = 0;
  for (;;) {
    const at = text.indexOf(phrase, from);
    if (at < 0 || out.length >= max) break;
    from = at + 1;

    const idx = [...new Set(owner.slice(at, at + phrase.length))].filter((i) => i >= 0);
    if (idx.length === 0) continue;
    const hit = idx.map((i) => ordered[i]);
    const boxes = hit.map((c) => c.b);
    out.push({
      charIds: hit.map((c) => c.id),
      boxes,
      b: union(boxes),
      match: phrase,
      before: text.slice(Math.max(0, at - context), at).split(BREAK).pop() ?? '',
      after: text.slice(at + phrase.length, at + phrase.length + context).split(BREAK)[0] ?? '',
    });
  }
  return out;
}
