import { describe, expect, it } from 'vitest';

import { noteBodyText, noteHtmlToText, parseNoteHtml, safeHref, sanitizeNoteHtml } from './noteHtml';

describe('sanitizeNoteHtml', () => {
  it('keeps the allowed tags (CKEditor output)', () => {
    const html = '<p>一<strong>二</strong><i>三</i><u>四</u><br>五</p><ul><li>a</li><li>b</li></ul>';
    expect(sanitizeNoteHtml(html)).toBe(html);
  });

  it('keeps ruby and rt, drops rp with its content', () => {
    expect(sanitizeNoteHtml('<ruby>漢<rp>(</rp><rt>かん</rt><rp>)</rp></ruby>')).toBe('<ruby>漢<rt>かん</rt></ruby>');
  });

  it('drops scripts, styles and event handlers', () => {
    expect(sanitizeNoteHtml('<p onclick="x()">a<script>alert("<p>")</script><style>p{}</style></p>')).toBe('<p>a</p>');
    expect(sanitizeNoteHtml('<img src=x onerror=alert(1)>b')).toBe('b');
    expect(sanitizeNoteHtml('<iframe src="//evil"></iframe>c')).toBe('c');
  });

  it('keeps only http(s)/mailto links', () => {
    expect(sanitizeNoteHtml('<a href="https://ex.org/?a=1&amp;b=2" target="_blank">x</a>')).toBe(
      '<a href="https://ex.org/?a=1&amp;b=2">x</a>',
    );
    expect(sanitizeNoteHtml('<a href="javascript:alert(1)">x</a>')).toBe('x');
    expect(sanitizeNoteHtml('<a href="java\nscript:alert(1)">x</a>')).toBe('x');
    expect(safeHref('mailto:a@b.c')).toBe('mailto:a@b.c');
    expect(safeHref('/relative')).toBeUndefined();
  });

  it('turns blocks into p and unwraps nested blocks', () => {
    expect(sanitizeNoteHtml('<h2>見出し</h2><div>本文</div>')).toBe('<p>見出し</p><p>本文</p>');
    expect(sanitizeNoteHtml('<li><p>a</p><p>b</p></li>')).toBe('<li>a<br>b</li>');
  });

  it('unwraps unknown inline tags and drops attributes', () => {
    expect(sanitizeNoteHtml('<p><font color="red">赤</font><span style="color:red">字</span></p>')).toBe('<p>赤<span>字</span></p>');
  });

  it('escapes text and survives broken markup', () => {
    expect(sanitizeNoteHtml('a < b & c')).toBe('a &lt; b &amp; c');
    expect(sanitizeNoteHtml('<p>open <b>bold')).toBe('<p>open <b>bold</b></p>');
    expect(sanitizeNoteHtml('</b>x<!-- c -->y')).toBe('xy');
    expect(sanitizeNoteHtml('<p>a<p>b')).toBe('<p>a</p><p>b</p>');
  });

  it('is idempotent', () => {
    const once = sanitizeNoteHtml('<div><b>x</b> &nbsp;<a href="http://a">l</a></div><script>1</script>');
    expect(sanitizeNoteHtml(once)).toBe(once);
  });

  it('parses into a tree without raw HTML', () => {
    expect(parseNoteHtml('<p>a<br>b</p>')).toEqual([
      { t: 'el', tag: 'p', children: [{ t: 'text', v: 'a' }, { t: 'el', tag: 'br', children: [] }, { t: 'text', v: 'b' }] },
    ]);
  });
});

describe('noteHtmlToText', () => {
  it('turns blocks and br into lines and drops rt', () => {
    expect(noteHtmlToText('<p>一行目</p><p>二<br>行</p><ruby>漢<rt>かん</rt></ruby>')).toBe('一行目\n二\n行\n漢');
    expect(noteBodyText('<b>x</b>', 'plain')).toBe('<b>x</b>');
    expect(noteBodyText('<b>x</b>', 'html')).toBe('x');
  });
});
