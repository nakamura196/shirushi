/**
 * 作業方針（プロジェクトの規約）を描くための、**最小の Markdown**。
 *
 * ## なぜ自前なのか
 *
 * 本文を書くのは**招待された人**で、それをそのまま他の参加者の画面に出す。
 * つまり本文は信用できない入力で、HTML をそのまま通すと XSS の口になる。
 *
 * ライブラリ（marked + sanitizer）を足す手もあるが、それは
 * 「任意の Markdown を安全に描く」という**ずっと大きい問題**を持ち込むことになる。
 * ここで要るのは規約が読める最低限だけなので、**扱える記法を絞って自前で持つ**。
 * 出力は文字列ではなく構造で返し、描画側は React 要素を組み立てる
 * （`dangerouslySetInnerHTML` を使わない ＝ 生の HTML が入り込む経路が無い）。
 *
 * ## 扱う記法
 *
 *   # 見出し（1〜3）
 *   - 箇条書き / 1. 番号付き
 *   > 引用
 *   ``` で囲んだ塊（中は素通し。図や手順をそのまま見せる）
 *   段落（空行で区切る）
 *   **強調** / `コード` / [文字](URL)
 *
 * 表・画像・HTML は**わざと扱わない**。規約に要らないうえ、対応するほど
 * 「安全に描く」責任が増える。
 */

export type Inline =
  | { t: 'text'; v: string }
  | { t: 'strong'; v: string }
  | { t: 'code'; v: string }
  | { t: 'link'; v: string; href: string };

export type Block =
  | { t: 'h'; level: 1 | 2 | 3; spans: Inline[] }
  | { t: 'p'; spans: Inline[] }
  | { t: 'quote'; spans: Inline[] }
  | { t: 'list'; ordered: boolean; items: Inline[][] }
  /** ``` で囲んだ塊。**中は一切解釈しない**（図や手順をそのまま見せるため） */
  | { t: 'pre'; text: string };

/** `**強調**` / `` `コード` `` / `[文字](URL)` だけを拾う。 */
export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  // 3 つをまとめて 1 本の正規表現で走らせる。**順番に効かせない**のが要点で、
  // 別々に置換すると「コードの中の ** 」まで強調になる。
  const re = /(\*\*([^*]+)\*\*)|(`([^`]+)`)|(\[([^\]]+)\]\(([^)\s]+)\))/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) out.push({ t: 'text', v: text.slice(last, m.index) });
    if (m[2] !== undefined) out.push({ t: 'strong', v: m[2] });
    else if (m[4] !== undefined) out.push({ t: 'code', v: m[4] });
    else if (m[6] !== undefined) {
      const href = m[7];
      // **http(s) 以外のスキームは通さない。** `javascript:` を書かれると、
      // 描画側が素直に href に入れた瞬間に踏める。
      if (/^https?:\/\//i.test(href)) out.push({ t: 'link', v: m[6], href });
      else out.push({ t: 'text', v: m[6] });
    }
    last = re.lastIndex;
  }
  if (last < text.length) out.push({ t: 'text', v: text.slice(last) });
  return out.length > 0 ? out : [{ t: 'text', v: '' }];
}

/** 本文を段落・見出し・箇条書きに割る。 */
export function parseMarkdown(md: string): Block[] {
  const lines = (md ?? '').replace(/\r\n?/g, '\n').split('\n');
  const blocks: Block[] = [];
  let para: string[] = [];

  const flushPara = () => {
    if (para.length === 0) return;
    blocks.push({ t: 'p', spans: parseInline(para.join(' ')) });
    para = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    if (trimmed === '') {
      flushPara();
      continue;
    }

    // ``` で囲んだ塊。**中は素通し** — 図（矢印で描いた流れ図）やコマンドを
    // そのまま見せたい。ここを解釈すると図の記号が強調やリンクとして食われる。
    if (trimmed.startsWith('```')) {
      flushPara();
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        body.push(lines[i]);
        i++;
      }
      blocks.push({ t: 'pre', text: body.join('\n') });
      continue; // 閉じが無いまま終わってもここで抜ける
    }

    const h = /^(#{1,3})\s+(.*)$/.exec(trimmed);
    if (h) {
      flushPara();
      blocks.push({ t: 'h', level: h[1].length as 1 | 2 | 3, spans: parseInline(h[2]) });
      continue;
    }

    const q = /^>\s?(.*)$/.exec(trimmed);
    if (q) {
      flushPara();
      blocks.push({ t: 'quote', spans: parseInline(q[1]) });
      continue;
    }

    const li = /^([-*]|\d+\.)\s+(.*)$/.exec(trimmed);
    if (li) {
      flushPara();
      const ordered = !/^[-*]$/.test(li[1]);
      const items: Inline[][] = [parseInline(li[2])];
      // 続く行も箇条書きなら同じ塊にまとめる（種類が変わったら切る）
      while (i + 1 < lines.length) {
        const next = /^([-*]|\d+\.)\s+(.*)$/.exec(lines[i + 1].trim());
        if (!next || !/^[-*]$/.test(next[1]) === !ordered) break;
        items.push(parseInline(next[2]));
        i++;
      }
      blocks.push({ t: 'list', ordered, items });
      continue;
    }

    para.push(trimmed);
  }
  flushPara();
  return blocks;
}
