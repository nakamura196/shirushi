/**
 * The HTML bodies of notes (anno's CKEditor output, 97% of imported bodies). Pure, no DOM, no I/O.
 *
 * ## Why our own parser and no sanitiser library
 *
 * Same reasoning as domain/markdown.ts: the body is untrusted input shown to other people, and we only
 * need a handful of simple tags. So instead of "sanitise arbitrary HTML into a string and inject it",
 * we parse into a small **allow-listed tree** and the editor builds React elements from it
 * (no `dangerouslySetInnerHTML`, so raw HTML has no way in). The same tree is serialised back to
 * HTML when saving, so stored bodies are always in the allow-listed form.
 *
 * Allowed: p, br, b, strong, i, em, u, span, a[href], ul, ol, li, ruby, rt.
 * - Block-like tags (div, h1-h6, blockquote, ...) become `p`; nested blocks are unwrapped.
 * - Other unknown tags are unwrapped (their text is kept).
 * - script/style/... and `rp` are dropped with their content.
 * - All attributes are dropped except `href` on `a`, and only http(s)/mailto links are kept.
 */

export const NOTE_HTML_TAGS = ['p', 'br', 'b', 'strong', 'i', 'em', 'u', 'span', 'a', 'ul', 'ol', 'li', 'ruby', 'rt'] as const;
export type NoteHtmlTag = (typeof NOTE_HTML_TAGS)[number];

export type NoteHtmlNode =
  | { t: 'text'; v: string }
  | { t: 'el'; tag: NoteHtmlTag; href?: string; children: NoteHtmlNode[] };

interface RawEl {
  tag: string;
  attrs: Record<string, string>;
  children: (RawEl | string)[];
}

const VOID = new Set(['br', 'hr', 'img', 'input', 'meta', 'link', 'wbr', 'col', 'area', 'base', 'source', 'track', 'embed', 'param']);
const RAW_TEXT = new Set(['script', 'style', 'textarea', 'title', 'xmp', 'noscript', 'iframe', 'noembed', 'noframes']);
const DROP = new Set([...RAW_TEXT, 'rp', 'template', 'object', 'svg', 'math', 'select', 'head', 'button', 'img']);
const TO_P = new Set([
  'p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre', 'section', 'article', 'header',
  'footer', 'figure', 'figcaption', 'address', 'dt', 'dd', 'tr', 'aside', 'main', 'nav',
]);
const ALLOWED = new Set<string>(NOTE_HTML_TAGS);
const BLOCK_PARENTS = new Set(['p', 'li']);

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
    }
    return NAMED[e.toLowerCase()] ?? m;
  });
}

const ATTR_RE = /([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;

/** Tokenise and build a loose tree (tolerant of unclosed and stray tags, like a browser). */
function parseRaw(html: string): RawEl {
  const root: RawEl = { tag: '#root', attrs: {}, children: [] };
  const stack: RawEl[] = [root];
  const top = () => stack[stack.length - 1];
  let i = 0;
  const n = html.length;
  while (i < n) {
    const lt = html.indexOf('<', i);
    if (lt < 0) {
      top().children.push(decodeEntities(html.slice(i)));
      break;
    }
    const nextCh = html[lt + 1] ?? '';
    if (!/[a-zA-Z/!?]/.test(nextCh)) {
      // A bare "<" is text.
      top().children.push(decodeEntities(html.slice(i, lt + 1)));
      i = lt + 1;
      continue;
    }
    if (lt > i) top().children.push(decodeEntities(html.slice(i, lt)));
    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      i = end < 0 ? n : end + 3;
      continue;
    }
    const gt = html.indexOf('>', lt);
    if (gt < 0) {
      // Unterminated tag: drop the rest (a browser would too).
      break;
    }
    if (nextCh === '!' || nextCh === '?') {
      i = gt + 1;
      continue;
    }
    const inner = html.slice(lt + 1, gt);
    if (inner[0] === '/') {
      const name = inner.slice(1).trim().split(/\s/)[0].toLowerCase();
      for (let k = stack.length - 1; k > 0; k--) {
        if (stack[k].tag === name) {
          stack.length = k;
          break;
        }
      }
      i = gt + 1;
      continue;
    }
    const m = /^([a-zA-Z][a-zA-Z0-9-]*)/.exec(inner);
    if (!m) {
      i = gt + 1;
      continue;
    }
    const tag = m[1].toLowerCase();
    const attrs: Record<string, string> = {};
    const rest = inner.slice(m[1].length);
    for (const a of rest.matchAll(ATTR_RE)) {
      const key = a[1].toLowerCase();
      if (!(key in attrs)) attrs[key] = decodeEntities(a[2] ?? a[3] ?? a[4] ?? '');
    }
    i = gt + 1;
    if (RAW_TEXT.has(tag)) {
      // Skip the content up to the matching end tag; it may contain "<".
      const close = html.toLowerCase().indexOf(`</${tag}`, i);
      const closeGt = close < 0 ? -1 : html.indexOf('>', close);
      i = closeGt < 0 ? n : closeGt + 1;
      top().children.push({ tag, attrs, children: [] });
      continue;
    }
    const el: RawEl = { tag, attrs, children: [] };
    // An open <p> closes when a new block or <li> starts (HTML's implied end tag).
    if ((TO_P.has(tag) || tag === 'li' || tag === 'ul' || tag === 'ol') && top().tag === 'p') stack.pop();
    if (tag === 'li') {
      for (let k = stack.length - 1; k > 0; k--) {
        if (stack[k].tag === 'ul' || stack[k].tag === 'ol') break;
        if (stack[k].tag === 'li') {
          stack.length = k;
          break;
        }
      }
    }
    top().children.push(el);
    if (!VOID.has(tag) && !inner.trimEnd().endsWith('/')) stack.push(el);
  }
  return root;
}

/** Only absolute http(s) and mailto links. Control characters and spaces are stripped first (`java\nscript:`). */
export function safeHref(href: string | undefined): string | undefined {
  if (!href) return undefined;
  const h = href.replace(/[\u0000- \u007f-\u009f]/g, '');
  return /^(https?:\/\/|mailto:)/i.test(h) ? h : undefined;
}

function pushText(out: NoteHtmlNode[], v: string) {
  if (!v) return;
  const last = out[out.length - 1];
  if (last && last.t === 'text') last.v += v;
  else out.push({ t: 'text', v });
}

function clean(children: (RawEl | string)[], parent: string, out: NoteHtmlNode[]): NoteHtmlNode[] {
  for (const c of children) {
    if (typeof c === 'string') {
      // Whitespace between list items is layout, not content.
      if ((parent === 'ul' || parent === 'ol') && !c.trim()) continue;
      pushText(out, c);
      continue;
    }
    if (DROP.has(c.tag)) continue;
    if (c.tag === 'hr') {
      out.push({ t: 'el', tag: 'br', children: [] });
      continue;
    }
    let tag: string | null = TO_P.has(c.tag) ? 'p' : ALLOWED.has(c.tag) ? c.tag : null;
    // No blocks inside blocks: unwrap, but keep a line break so the lines don't run together.
    if (tag === 'p' && (BLOCK_PARENTS.has(parent) || parent === 'a' || parent === 'ruby')) {
      if (out.length > 0) out.push({ t: 'el', tag: 'br', children: [] });
      tag = null;
    }
    if (tag === null) {
      clean(c.children, parent, out);
      continue;
    }
    if (tag === 'br') {
      out.push({ t: 'el', tag: 'br', children: [] });
      continue;
    }
    if (tag === 'a') {
      const href = safeHref(c.attrs.href);
      if (!href || parent === 'a') {
        clean(c.children, parent, out);
        continue;
      }
      out.push({ t: 'el', tag: 'a', href, children: clean(c.children, 'a', []) });
      continue;
    }
    const kids = clean(c.children, tag, []);
    // Empty inline wrappers carry nothing; an empty <p> is kept (it is a blank line in CKEditor).
    if (kids.length === 0 && tag !== 'p' && tag !== 'li') continue;
    out.push({ t: 'el', tag: tag as NoteHtmlTag, children: kids });
  }
  return out;
}

/** Parse any HTML into the allow-listed tree. */
export function parseNoteHtml(html: string): NoteHtmlNode[] {
  return clean(parseRaw(html).children, '#root', []);
}

const escText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escAttr = (s: string) => escText(s).replace(/"/g, '&quot;');

export function serializeNoteHtml(nodes: NoteHtmlNode[]): string {
  return nodes
    .map((n) => {
      if (n.t === 'text') return escText(n.v);
      if (n.tag === 'br') return '<br>';
      const open = n.tag === 'a' && n.href ? `<a href="${escAttr(n.href)}">` : `<${n.tag}>`;
      return `${open}${serializeNoteHtml(n.children)}</${n.tag}>`;
    })
    .join('');
}

/** Parse and re-serialise: the stored form of an HTML body. */
export function sanitizeNoteHtml(html: string): string {
  return serializeNoteHtml(parseNoteHtml(html));
}

/** Plain text of an HTML body (list labels, search, previews). Blocks and <br> become line breaks; <rt> is dropped. */
export function noteHtmlToText(html: string): string {
  const walk = (nodes: NoteHtmlNode[]): string =>
    nodes
      .map((n) => {
        if (n.t === 'text') return n.v;
        if (n.tag === 'br') return '\n';
        if (n.tag === 'rt') return '';
        const inner = walk(n.children);
        return n.tag === 'p' || n.tag === 'li' ? `${inner}\n` : inner;
      })
      .join('');
  return walk(parseNoteHtml(html))
    .replace(/ /g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Plain text of a note body in either format. */
export function noteBodyText(body: string, format: 'plain' | 'html'): string {
  return format === 'html' ? noteHtmlToText(body) : body;
}
