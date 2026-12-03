/**
 * Pure builders for the "anno-style" exports: IIIF Presentation 3 AnnotationPage, a manifest with
 * annotations, and TEI (facsimile/surface/zone). No I/O.
 *
 * Applies to notes (free annotations, migration 0032) and chars alike.
 *
 * Coordinates: Studio stores IMAGE pixels (canvas.width x canvas.height). IIIF selectors and TEI zones must be in
 * CANVAS pixels, which are the IIIF original size (canvas.iiifWidth x iiifHeight). The conversion is `iiifScale`
 * from exportRows.ts (the 1.47x thumbnail fix, #73); it is reused here, not duplicated.
 *
 * Shapes follow anno (iiif-annotator): `motivation: commenting`, a single TextualBody `body`, `target.selector` =
 * [FragmentSelector xywh, SvgSelector path], `target.source` = the Canvas (with `partOf` the Manifest), and
 * `metadata` / `tags` as top-level properties. TEI follows tei-iiif-editor: `surface` (sameAs = canvas, ulx/uly/lrx/lry,
 * xml:id, n) with `graphic`, `zone` (xml:id, ulx/uly/lrx/lry, `points`), and `lb corresp="#zone-id"` lines in the text.
 */

import { iiifScale } from './exportRows';
import type { NoteMetadataItem, NotePoint } from './notes';

export type AnnoKind = 'note' | 'char';
export type AnnoBox = [number, number, number, number];

/** One annotation in the common shape (a note or a char). Coordinates are image pixels. */
export interface ExportAnno {
  id: string;
  kind: AnnoKind;
  shape: 'rect' | 'polygon';
  /** Polygon points (image pixels). Null for rect. */
  points: NotePoint[] | null;
  /** Bounding box [x1, y1, x2, y2] in image pixels. */
  b: AnnoBox;
  body: string;
  bodyFormat: 'plain' | 'html';
  tags: string[];
  metadata: NoteMetadataItem[];
}

/** The parts of a canvas the builders need. */
export interface ExportCanvasInfo {
  id: string;
  label: string;
  imageUrl: string;
  width: number;
  height: number;
  iiifWidth?: number | null;
  iiifHeight?: number | null;
  sortOrder?: number;
}

export function noteAnno(n: {
  id: string;
  shape: 'rect' | 'polygon';
  points: NotePoint[] | null;
  b: AnnoBox;
  body: string;
  bodyFormat: 'plain' | 'html';
  tags: string[];
  metadata: NoteMetadataItem[];
}): ExportAnno {
  return { ...n, kind: 'note', points: n.shape === 'polygon' ? n.points : null };
}

/** A char becomes a rect annotation whose body is the character. Chars with no text are left out by the callers. */
export function charAnno(c: { id: string; b: AnnoBox; text: string }): ExportAnno {
  return { id: c.id, kind: 'char', shape: 'rect', points: null, b: c.b, body: c.text, bodyFormat: 'plain', tags: [], metadata: [] };
}

// ---------- coordinates ----------

const trim = (n: number): number => Math.round(n * 100) / 100;

/** Image pixels -> canvas pixels for the points of one annotation. Rect -> its 4 corners (TL, BL, BR, TR). */
export function canvasPoints(a: ExportAnno, scale: readonly [number, number]): NotePoint[] {
  const [sx, sy] = scale;
  const src: NotePoint[] =
    a.shape === 'polygon' && a.points
      ? a.points
      : [
          [a.b[0], a.b[1]],
          [a.b[0], a.b[3]],
          [a.b[2], a.b[3]],
          [a.b[2], a.b[1]],
        ];
  return src.map(([x, y]) => [trim(x * sx), trim(y * sy)] as NotePoint);
}

/** Bounding box in canvas pixels, integers, [x, y, w, h] (w, h >= 1). Covers the scaled points. */
export function canvasXywh(a: ExportAnno, scale: readonly [number, number]): [number, number, number, number] {
  const pts = canvasPoints(a, scale);
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const x = Math.max(0, Math.floor(Math.min(...xs)));
  const y = Math.max(0, Math.floor(Math.min(...ys)));
  const x2 = Math.ceil(Math.max(...xs));
  const y2 = Math.ceil(Math.max(...ys));
  return [x, y, Math.max(1, x2 - x), Math.max(1, y2 - y)];
}

// ---------- IIIF ----------

const SVG_NS = 'http://www.w3.org/2000/svg';

/** `<svg><path d="M x y L x y ... Z"/></svg>` (well formed; anno's own SvgSelector leaves the path element open). */
export function svgPathSelectorValue(pts: readonly NotePoint[]): string {
  const d = pts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'} ${x} ${y}`).join(' ') + ' Z';
  return `<svg xmlns="${SVG_NS}"><path d="${d}"/></svg>`;
}

export interface AnnotationPageOptions {
  /** Canvas id (the IIIF canvas, or a Studio URL when the canvas has no IIIF id). */
  canvasUri: string;
  /** Manifest the canvas belongs to, when known. Goes to `target.source.partOf` as anno does. */
  manifestUri?: string | null;
  /** Emit tags as extra `purpose: tagging` bodies (body becomes an array). Default: top-level `tags` as anno. */
  tagsAsBodies?: boolean;
}

export function iiifAnnotation(a: ExportAnno, canvas: ExportCanvasInfo, o: AnnotationPageOptions): Record<string, unknown> {
  const scale = iiifScale(canvas);
  const [x, y, w, h] = canvasXywh(a, scale);
  const text: Record<string, unknown> = {
    type: 'TextualBody',
    value: a.body,
    format: a.bodyFormat === 'html' ? 'text/html' : 'text/plain',
  };
  let body: unknown = text;
  if (o.tagsAsBodies && a.tags.length > 0) {
    body = [text, ...a.tags.map((t) => ({ type: 'TextualBody', value: t, purpose: 'tagging' }))];
  }
  const source: Record<string, unknown> = { id: o.canvasUri, type: 'Canvas' };
  if (o.manifestUri) source.partOf = { id: o.manifestUri, type: 'Manifest' };
  const out: Record<string, unknown> = {
    id: `${o.canvasUri}/annotations/${a.id}`,
    type: 'Annotation',
    motivation: a.kind === 'char' ? 'supplementing' : 'commenting',
    body,
    target: {
      selector: [
        { type: 'FragmentSelector', conformsTo: 'http://www.w3.org/TR/media-frags/', value: `xywh=${x},${y},${w},${h}` },
        { type: 'SvgSelector', value: svgPathSelectorValue(canvasPoints(a, scale)) },
      ],
      source,
    },
  };
  if (!o.tagsAsBodies && a.tags.length > 0) out.tags = a.tags;
  if (a.metadata.length > 0) out.metadata = a.metadata.map((m) => ({ label: m.label, value: m.value }));
  return out;
}

export function buildAnnotationPage(canvas: ExportCanvasInfo, annos: ExportAnno[], o: AnnotationPageOptions): Record<string, unknown> {
  return {
    '@context': 'http://iiif.io/api/presentation/3/context.json',
    id: `${o.canvasUri}/annotations`,
    type: 'AnnotationPage',
    items: annos.map((a) => iiifAnnotation(a, canvas, o)),
  };
}

type Json = Record<string, any>;

/**
 * Adds the pages to the matching canvases of a Presentation 3 manifest (`canvas.annotations`).
 * Canvases are matched by id. A page already on the canvas with the same id is replaced; other pages are kept.
 * Returns a copy; null if the input is not a Presentation 3 manifest.
 */
export function attachAnnotationsToManifest(manifest: unknown, pagesByCanvasUri: Map<string, Json>): Json | null {
  if (!manifest || typeof manifest !== 'object') return null;
  const m = JSON.parse(JSON.stringify(manifest)) as Json;
  if (!Array.isArray(m.items) || m.items.some((c: Json) => c?.type !== 'Canvas')) return null;
  for (const c of m.items as Json[]) {
    const page = pagesByCanvasUri.get(c.id);
    if (!page) continue;
    const { '@context': _ctx, ...inner } = page;
    const keep = Array.isArray(c.annotations) ? (c.annotations as Json[]).filter((p) => p?.id !== inner.id) : [];
    c.annotations = [...keep, inner];
  }
  return m;
}

/** A minimal Presentation 3 manifest from Studio's own canvases, for sources whose manifest cannot be reused. */
export function manifestFromCanvases(
  id: string,
  label: string,
  canvases: { uri: string; canvas: ExportCanvasInfo }[],
): Json {
  return {
    '@context': 'http://iiif.io/api/presentation/3/context.json',
    id,
    type: 'Manifest',
    label: { none: [label] },
    items: canvases.map(({ uri, canvas }) => {
      const w = canvas.iiifWidth || canvas.width;
      const h = canvas.iiifHeight || canvas.height;
      return {
        id: uri,
        type: 'Canvas',
        label: { none: [canvas.label] },
        width: w,
        height: h,
        items: [
          {
            id: `${uri}/page`,
            type: 'AnnotationPage',
            items: [
              {
                id: `${uri}/page/image`,
                type: 'Annotation',
                motivation: 'painting',
                body: { id: canvas.imageUrl, type: 'Image', width: canvas.width, height: canvas.height },
                target: uri,
              },
            ],
          },
        ],
      };
    }),
  };
}

// ---------- TEI ----------

export const escapeXml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** HTML body -> plain text for TEI (tags dropped, block breaks become spaces, common entities decoded). */
export function htmlToText(html: string): string {
  return html
    .replace(/<(br|\/p|\/div|\/li)\s*\/?>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

/** xml:id must be an NCName: letters, digits, `_`, `-`, `.`, not starting with a digit. */
export const xmlId = (prefix: string, id: string): string => `${prefix}${id.replace(/[^A-Za-z0-9_.-]/g, '_')}`;

export interface TeiSurface {
  canvas: ExportCanvasInfo;
  canvasUri: string;
  annos: ExportAnno[];
}

export interface TeiOptions {
  title: string;
  /** `facsimile/@sameAs` */
  manifestUri?: string | null;
}

/**
 * TEI with `facsimile/surface/zone` and a `text` that links to the zones. One surface per canvas, in the order given.
 * Notes become `lb corresp` lines; chars become `seg corresp` runs in the order given. Zones carry the text too, as
 * tei-iiif-editor writes it. Polygons get `@points` (canvas pixels, `x,y x,y ...`); ulx/uly/lrx/lry is the bounding box.
 */
export function buildTei(surfaces: TeiSurface[], o: TeiOptions): string {
  const text: string[] = [];
  const facs: string[] = [];
  surfaces.forEach((s, i) => {
    const n = i + 1;
    const scale = iiifScale(s.canvas);
    const w = s.canvas.iiifWidth || s.canvas.width;
    const h = s.canvas.iiifHeight || s.canvas.height;
    text.push(`        <pb n="${n}"/>`);
    const notes = s.annos.filter((a) => a.kind === 'note');
    const chars = s.annos.filter((a) => a.kind === 'char');
    const bodyText = (a: ExportAnno) => escapeXml(a.bodyFormat === 'html' ? htmlToText(a.body) : a.body.trim());
    notes.forEach((a, j) => {
      text.push(`        <lb corresp="#${xmlId('z-', a.id)}" n="${j + 1}" type="line"/>${bodyText(a)}`);
    });
    if (chars.length > 0) {
      text.push(
        `        <lb n="${notes.length + 1}" type="chars"/>` +
          chars.map((a) => `<seg corresp="#${xmlId('z-', a.id)}">${bodyText(a)}</seg>`).join(''),
      );
    }

    facs.push(
      `    <surface lrx="${w}" lry="${h}" sameAs="${escapeXml(s.canvasUri)}" ulx="0" uly="0" xml:id="${xmlId('s-', s.canvas.id)}" n="${n}">`,
    );
    facs.push(
      `      <graphic url="${escapeXml(s.canvas.imageUrl)}" width="${s.canvas.width}" height="${s.canvas.height}"/>`,
    );
    for (const a of s.annos) {
      const [x, y, bw, bh] = canvasXywh(a, scale);
      const pts =
        a.shape === 'polygon' ? ` points="${canvasPoints(a, scale).map(([px, py]) => `${Math.round(px)},${Math.round(py)}`).join(' ')}"` : '';
      const t = bodyText(a);
      const attrs = `xml:id="${xmlId('z-', a.id)}" ulx="${x}" uly="${y}" lrx="${x + bw}" lry="${y + bh}"${pts}`;
      facs.push(t ? `      <zone ${attrs}>${t}</zone>` : `      <zone ${attrs}/>`);
    }
    facs.push('    </surface>');
  });

  const sameAs = o.manifestUri ? ` sameAs="${escapeXml(o.manifestUri)}"` : '';
  return `<?xml version="1.0" encoding="UTF-8"?>
<TEI xmlns="http://www.tei-c.org/ns/1.0">
  <teiHeader>
    <fileDesc>
      <titleStmt>
        <title>${escapeXml(o.title)}</title>
      </titleStmt>
      <publicationStmt>
        <p>Exported from Shirushi</p>
      </publicationStmt>
      <sourceDesc>
        <p>${escapeXml(o.manifestUri ?? o.title)}</p>
      </sourceDesc>
    </fileDesc>
  </teiHeader>
  <text>
    <body>
      <p>
${text.join('\n')}
      </p>
    </body>
  </text>
  <facsimile${sameAs}>
${facs.join('\n')}
  </facsimile>
</TEI>
`;
}
