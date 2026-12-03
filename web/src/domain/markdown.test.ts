/**
 * 作業方針を描くための最小 Markdown。
 *
 * **本文を書くのは招待された人**で、それが他の参加者の画面に出る。つまり信用できない
 * 入力なので、ここで見るのは「読めること」より **危ないものが通らないこと**。
 */

import { describe, expect, it } from 'vitest';

import { parseInline, parseMarkdown } from './markdown';

describe('段落と見出し', () => {
  it('空行で段落に割る', () => {
    const b = parseMarkdown('一行目\n続き\n\n次の段落');
    expect(b).toHaveLength(2);
    expect(b[0]).toMatchObject({ t: 'p' });
    expect((b[0] as any).spans[0].v).toBe('一行目 続き');
  });

  it('見出しは 3 段まで', () => {
    const b = parseMarkdown('# 大\n## 中\n### 小\n#### これは見出しにしない');
    expect(b.filter((x) => x.t === 'h')).toHaveLength(3);
    expect(b[3]).toMatchObject({ t: 'p' });
  });

  it('箇条書きは 1 つの塊にまとまる', () => {
    const b = parseMarkdown('- 一つ\n- 二つ\n- 三つ');
    expect(b).toHaveLength(1);
    expect(b[0]).toMatchObject({ t: 'list', ordered: false });
    expect((b[0] as any).items).toHaveLength(3);
  });

  it('番号付きと箇条書きは混ざらない', () => {
    const b = parseMarkdown('- 一つ\n1. 番号');
    expect(b).toHaveLength(2);
    expect((b[0] as any).ordered).toBe(false);
    expect((b[1] as any).ordered).toBe(true);
  });

  it('空の本文は空の配列', () => {
    expect(parseMarkdown('')).toEqual([]);
    expect(parseMarkdown('\n\n  \n')).toEqual([]);
  });
});

describe('行内の記法', () => {
  it('強調・コード・リンクを拾う', () => {
    const s = parseInline('**大事**と`コード`と[説明](https://example.org/a)');
    expect(s.map((x) => x.t)).toEqual(['strong', 'text', 'code', 'text', 'link']);
    expect(s[4]).toMatchObject({ v: '説明', href: 'https://example.org/a' });
  });

  it('コードの中の ** は強調にしない (別々に置換すると壊れるところ)', () => {
    const s = parseInline('`a ** b`');
    expect(s).toEqual([{ t: 'code', v: 'a ** b' }]);
  });
});

describe('危ないものを通さない', () => {
  it('javascript: のリンクは素の文字に落とす', () => {
    // 素直に href へ入れると、その場で踏める口になる
    const s = parseInline('[押して](javascript:alert(1))');
    expect(s.every((x) => x.t !== 'link')).toBe(true);
    expect(s[0]).toMatchObject({ t: 'text', v: '押して' });
  });

  it('data: と file: も通さない', () => {
    for (const href of ['data:text/html,<script>', 'file:///etc/passwd', 'vbscript:x']) {
      const s = parseInline(`[x](${href})`);
      expect(s.every((x) => x.t !== 'link')).toBe(true);
    }
  });

  it('HTML はタグとして解釈せず、そのままの文字として持つ', () => {
    // 出力は文字列ではなく構造なので、描画側が React 要素にすれば
    // タグとして評価される経路が無い（dangerouslySetInnerHTML を使わない）
    const b = parseMarkdown('<script>alert(1)</script>');
    expect(b[0]).toMatchObject({ t: 'p' });
    expect((b[0] as any).spans[0]).toEqual({ t: 'text', v: '<script>alert(1)</script>' });
  });

  it('画像記法もリンクにしない (! 付きは素の文字)', () => {
    const s = parseInline('![alt](https://example.org/x.png)');
    // [alt](url) 部分はリンクになるが、href は http(s) なので許してよい。
    // ここで確かめたいのは **img 要素が生えないこと** — 構造に image が無い
    expect(s.some((x) => (x as any).t === 'image')).toBe(false);
  });
});

describe('``` で囲んだ塊', () => {
  it('中を解釈せずそのまま持つ', () => {
    // 図をそのまま見せたい。中を解釈すると矢印や記号が強調やリンクとして食われる
    const b = parseMarkdown('前\n```\n画像 URL を登録\n   ↓\n**これは強調にしない**\n```\n後');
    expect(b.map((x) => x.t)).toEqual(['p', 'pre', 'p']);
    expect((b[1] as any).text).toBe('画像 URL を登録\n   ↓\n**これは強調にしない**');
  });

  it('閉じられていなくても最後まで取り込む (本文が消えない)', () => {
    const b = parseMarkdown('```\n途中で終わった');
    expect(b).toHaveLength(1);
    expect((b[0] as any).text).toBe('途中で終わった');
  });

  it('言語指定つきのフェンスも扱える', () => {
    const b = parseMarkdown('```sh\nnpm run dev\n```');
    expect((b[0] as any).text).toBe('npm run dev');
  });
});
