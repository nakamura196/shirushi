/**
 * 翻刻テキスト層の純関数 (docs/TEXT_LAYER.md)。
 *
 * ここが受け持つのは **char 層 → テキストの一方向の生成** と、
 * 生成した後に char 層が先へ進んだかの判定だけ。
 * **テキスト → char の書き戻しは書かない。** 双方向に同期させると、
 * 片方を直した時にもう片方が壊れる (docs/COLLABORATION.md §4)。
 *
 * 生成は「読み順に連結する」以上のことをしない。**改行を入れない**のは
 * 手を抜いたからではなく、`chars` が行構造を持っていないため。
 * 行を復元するには bbox から列を推定するか `chars` に `line_no` を足すかだが、
 * それは「どちらの層を正とするか」を決めてからでないと二重に持つことになる。
 * ここが未決であることを、生成物が 1 行になるという形で見えるようにしてある。
 */

/** 生成に必要な最小限。読み順に並んでいなくてよい (この中で並べ替える)。 */
export interface TextChar {
  text: string;
  readingOrder: number;
}

export interface TextDraft {
  body: string;
  /** 連結した文字の数 (未読も含む) */
  nChars: number;
  /** 読みが入っていない文字の数。下書きの信用度がこれで分かる */
  nUnread: number;
}

/**
 * 未読の文字 (text = '') を埋める記号。
 *
 * **暫定。** 記法 (ルビ・踊り字・割書・虫損) は未決で、みんなで翻刻の記法に
 * 合わせるのが移行性の面では有利、というところまでしか決まっていない
 * (docs/TEXT_LAYER.md)。ここで黙って落とすと「何文字あったか」が消えて
 * 後から突き合わせられなくなるので、位置だけは残す。
 */
export const UNREAD_MARK = '□';

/**
 * char 層から翻刻テキストの下書きを組む。
 *
 * 読み順は「並び」としてしか使わない (欠番があってもよい)。`domain/phrase.ts` の
 * 照合と同じ扱いで、文字を消した後の読み順の飛びで壊れないようにするため。
 */
export function charsToText(chars: TextChar[], opts: { unread?: string } = {}): TextDraft {
  const unread = opts.unread ?? UNREAD_MARK;
  const ordered = [...chars].sort((a, b) => a.readingOrder - b.readingOrder);

  let body = '';
  let nUnread = 0;
  for (const c of ordered) {
    if (c.text === '') {
      nUnread += 1;
      body += unread;
    } else {
      body += c.text;
    }
  }
  return { body, nChars: ordered.length, nUnread };
}

/**
 * 下書きを組んだ後に char 層が動いたか。
 *
 * `charRevision` が null (人が最初から書いた本文) なら **常に false**。
 * 生成物でない本文に「char 層と食い違っています」と出すのは筋が違う —
 * 一致していないのが当たり前だからで、そこを警告にすると警告が無視される。
 */
export function isTextStale(
  text: { charRevision: number | null } | null,
  canvasRevision: number,
): boolean {
  if (!text || text.charRevision === null) return false;
  return canvasRevision > text.charRevision;
}
