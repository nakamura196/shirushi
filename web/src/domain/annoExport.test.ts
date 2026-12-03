import { describe, expect, it } from 'vitest';

import {
  attachAnnotationsToManifest,
  buildAnnotationPage,
  buildTei,
  canvasXywh,
  charAnno,
  htmlToText,
  manifestFromCanvases,
  noteAnno,
  type ExportCanvasInfo,
} from './annoExport';

// Image 5000 wide, IIIF original 7360 wide (scale 1.472), as the 1.47x thumbnail case.
const canvas: ExportCanvasInfo = {
  id: 'abc123',
  label: 'p1',
  imageUrl: 'https://img.example/iiif/p1/full/full/0/default.jpg',
  width: 5000,
  height: 3000,
  iiifWidth: 7500,
  iiifHeight: 4500,
};
const same: ExportCanvasInfo = { ...canvas, iiifWidth: null, iiifHeight: null };
const uri = 'https://m.example/canvas/1';

const rect = noteAnno({
  id: 'n1', shape: 'rect', points: null, b: [100, 200, 300, 400], body: 'hello <b>x</b>', bodyFormat: 'html',
  tags: ['a', 'b'], metadata: [{ label: 'k', value: 'v' }],
});
// 4-point rotated polygon (TL, BL, BR, TR)
const poly = noteAnno({
  id: 'n2', shape: 'polygon', points: [[100, 100], [90, 200], [190, 210], [200, 110]], b: [90, 100, 200, 210],
  body: 'a & b', bodyFormat: 'plain', tags: [], metadata: [],
});

describe('canvasXywh', () => {
  it('scales image pixels to canvas pixels', () => {
    expect(canvasXywh(rect, [1.5, 1.5])).toEqual([150, 300, 300, 300]);
  });
  it('covers a rotated polygon', () => {
    expect(canvasXywh(poly, [1.5, 1.5])).toEqual([135, 150, 165, 165]);
  });
});

describe('buildAnnotationPage', () => {
  it('uses canvas coordinates when canvas size differs from the image', () => {
    const page = buildAnnotationPage(canvas, [rect], { canvasUri: uri, manifestUri: 'https://m.example/manifest' }) as any;
    expect(page.type).toBe('AnnotationPage');
    expect(page.id).toBe(`${uri}/annotations`);
    const a = page.items[0];
    expect(a.id).toBe(`${uri}/annotations/n1`);
    expect(a.motivation).toBe('commenting');
    expect(a.body).toEqual({ type: 'TextualBody', value: 'hello <b>x</b>', format: 'text/html' });
    expect(a.tags).toEqual(['a', 'b']);
    expect(a.metadata).toEqual([{ label: 'k', value: 'v' }]);
    expect(a.target.selector[0].value).toBe('xywh=150,300,300,300');
    expect(a.target.selector[1].type).toBe('SvgSelector');
    expect(a.target.selector[1].value).toBe(
      '<svg xmlns="http://www.w3.org/2000/svg"><path d="M 150 300 L 150 600 L 450 600 L 450 300 Z"/></svg>',
    );
    expect(a.target.source).toEqual({ id: uri, type: 'Canvas', partOf: { id: 'https://m.example/manifest', type: 'Manifest' } });
  });

  it('keeps coordinates unchanged when sizes match / unknown', () => {
    const a = (buildAnnotationPage(same, [rect], { canvasUri: uri }) as any).items[0];
    expect(a.target.selector[0].value).toBe('xywh=100,200,200,200');
    expect(a.target.source.partOf).toBeUndefined();
  });

  it('writes a rotated polygon as SvgSelector with the bbox as FragmentSelector', () => {
    const a = (buildAnnotationPage(canvas, [poly], { canvasUri: uri }) as any).items[0];
    expect(a.target.selector[0].value).toBe('xywh=135,150,165,165');
    expect(a.target.selector[1].value).toContain('d="M 150 150 L 135 300 L 285 315 L 300 165 Z"');
    expect(a.body.format).toBe('text/plain');
    expect(a.tags).toBeUndefined();
  });

  it('can emit tags as tagging bodies', () => {
    const a = (buildAnnotationPage(canvas, [rect], { canvasUri: uri, tagsAsBodies: true }) as any).items[0];
    expect(a.body).toHaveLength(3);
    expect(a.body[1]).toEqual({ type: 'TextualBody', value: 'a', purpose: 'tagging' });
    expect(a.tags).toBeUndefined();
  });

  it('exports a char as a supplementing rect', () => {
    const c = charAnno({ id: 'c1', b: [10, 20, 30, 60], text: '字' });
    const a = (buildAnnotationPage(canvas, [c], { canvasUri: uri }) as any).items[0];
    expect(a.motivation).toBe('supplementing');
    expect(a.body.value).toBe('字');
    expect(a.target.selector[0].value).toBe('xywh=15,30,30,60');
  });
});

describe('manifest', () => {
  const manifest = {
    '@context': 'http://iiif.io/api/presentation/3/context.json',
    id: 'https://m.example/manifest',
    type: 'Manifest',
    items: [
      { id: uri, type: 'Canvas', items: [], annotations: [{ id: 'other', type: 'AnnotationPage', items: [] }] },
      { id: 'https://m.example/canvas/2', type: 'Canvas', items: [] },
    ],
  };
  it('attaches pages to matching canvases and keeps other pages', () => {
    const page = buildAnnotationPage(canvas, [rect], { canvasUri: uri });
    const out = attachAnnotationsToManifest(manifest, new Map([[uri, page as any]]))!;
    expect(out.items[0].annotations.map((p: any) => p.id)).toEqual(['other', `${uri}/annotations`]);
    expect(out.items[0].annotations[1]['@context']).toBeUndefined();
    expect(out.items[1].annotations).toBeUndefined();
    // input untouched; re-running replaces rather than duplicates
    expect((manifest.items[0] as any).annotations).toHaveLength(1);
    const again = attachAnnotationsToManifest(out, new Map([[uri, page as any]]))!;
    expect(again.items[0].annotations).toHaveLength(2);
  });
  it('rejects non-Presentation-3 input', () => {
    expect(attachAnnotationsToManifest({ '@type': 'sc:Manifest', sequences: [] }, new Map())).toBeNull();
  });
  it('builds a manifest from canvases', () => {
    const m = manifestFromCanvases('https://s/x', 'S', [{ uri, canvas }]);
    expect(m.items[0].width).toBe(7500);
    expect(m.items[0].items[0].items[0].body.id).toBe(canvas.imageUrl);
  });
});

describe('buildTei', () => {
  const xml = buildTei(
    [{ canvas, canvasUri: uri, annos: [rect, poly, charAnno({ id: 'c1', b: [10, 20, 30, 60], text: '字' })] }],
    { title: 'T & S', manifestUri: 'https://m.example/manifest' },
  );
  it('has facsimile / surface / zone in canvas coordinates', () => {
    expect(xml).toContain('<facsimile sameAs="https://m.example/manifest">');
    expect(xml).toContain(`<surface lrx="7500" lry="4500" sameAs="${uri}" ulx="0" uly="0" xml:id="s-abc123" n="1">`);
    expect(xml).toContain('<graphic url="https://img.example/iiif/p1/full/full/0/default.jpg" width="5000" height="3000"/>');
    expect(xml).toContain('<zone xml:id="z-n1" ulx="150" uly="300" lrx="450" lry="600">hello x</zone>');
    expect(xml).toContain('points="150,150 135,300 285,315 300,165"');
    expect(xml).toContain('<zone xml:id="z-c1" ulx="15" uly="30" lrx="45" lry="90">字</zone>');
  });
  it('links the text to the zones and escapes', () => {
    expect(xml).toContain('<lb corresp="#z-n1" n="1" type="line"/>hello x');
    expect(xml).toContain('<lb corresp="#z-n2" n="2" type="line"/>a &amp; b');
    expect(xml).toContain('<seg corresp="#z-c1">字</seg>');
    expect(xml).toContain('<title>T &amp; S</title>');
  });
});

describe('htmlToText', () => {
  it('strips tags and decodes entities', () => {
    expect(htmlToText('<p>a&nbsp;&amp;<br/>b</p>')).toBe('a & b');
  });
});
