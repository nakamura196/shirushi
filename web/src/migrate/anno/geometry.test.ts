import { describe, expect, it } from 'vitest';

import { geometryFromTarget, parsePathD, parseXywh, scaleGeometry } from './geometry';

const target = (xywh?: string, svg?: string) => ({
  source: 'c',
  selector: [...(xywh ? [{ type: 'FragmentSelector', value: xywh }] : []), ...(svg ? [{ type: 'SvgSelector', value: svg }] : [])],
});

describe('parseXywh', () => {
  it('reads plain and pixel: forms, rejects empty boxes', () => {
    expect(parseXywh('xywh=10,20,30,40')).toEqual([10, 20, 40, 60]);
    expect(parseXywh('http://x/c#xywh=pixel:1.5,2,3,4')).toEqual([1.5, 2, 4.5, 6]);
    expect(parseXywh('xywh=1,2,0,4')).toBeNull();
    expect(parseXywh(undefined)).toBeNull();
  });
});

describe('parsePathD', () => {
  it('handles M/L/H/V/Z, relative commands and implicit L after M', () => {
    expect(parsePathD('M0 0 L10 0 L10 10 Z').rings).toEqual([[[0, 0], [10, 0], [10, 10]]]);
    expect(parsePathD('m1,1 9,0 v9 h-9 z').rings).toEqual([[[1, 1], [10, 1], [10, 10], [1, 10]]]);
  });
  it('keeps end points of curves and flags them', () => {
    const r = parsePathD('M0 0 C5 0 10 5 10 10 L0 10 Z');
    expect(r.curve).toBe(true);
    expect(r.rings[0]).toEqual([[0, 0], [10, 10], [0, 10]]);
  });
  it('splits rings on a second M', () => {
    expect(parsePathD('M0 0 L1 0 L1 1 Z M5 5 L9 5 L9 9 Z').rings).toHaveLength(2);
  });
});

describe('geometryFromTarget', () => {
  it('an axis-aligned SVG polygon becomes a rect', () => {
    const g = geometryFromTarget(target('xywh=100,200,50,60', '<svg><polygon points="100,200 100,260 150,260 150,200"></polygon></svg>'));
    expect(g?.geometry).toEqual({ shape: 'rect', b: [100, 200, 150, 260] });
  });
  it('xywh only is a rect', () => {
    expect(geometryFromTarget(target('xywh=1,2,3,4'))?.geometry).toEqual({ shape: 'rect', b: [1, 2, 4, 6] });
  });
  it('a rotated 4-point polygon keeps anno vertex order (TL, BL, BR, TR)', () => {
    const g = geometryFromTarget(target('xywh=200,300,120,140', '<svg><polygon points="220,300 200,420 300,440 320,320"></polygon></svg>'));
    expect(g?.geometry).toEqual({ shape: 'polygon', points: [[220, 300], [200, 420], [300, 440], [320, 320]] });
  });
  it('a closing point equal to the first is dropped', () => {
    const g = geometryFromTarget(target(undefined, '<svg><path d="M0 0 L10 2 L8 9 L0 0"></path></svg>'));
    expect(g?.geometry).toEqual({ shape: 'polygon', points: [[0, 0], [10, 2], [8, 9]] });
  });
  it('several paths: the largest ring wins and is flagged', () => {
    const g = geometryFromTarget(target(undefined, '<svg><path d="M0 0 L1 0 L1 1 Z"></path><path d="M10 10 L50 12 L45 60 L12 50 Z"></path></svg>'));
    expect(g?.flags.multiPath).toBe(2);
    expect(g?.geometry.shape).toBe('polygon');
    expect((g?.geometry as { points: number[][] }).points[0]).toEqual([10, 10]);
  });
  it('an unusable SVG falls back to the xywh rect', () => {
    const g = geometryFromTarget(target('xywh=1,2,3,4', '<svg><circle cx="1" cy="1" r="3"></circle></svg>'));
    expect(g?.geometry).toEqual({ shape: 'rect', b: [1, 2, 4, 6] });
    expect(g?.flags.svgFallback).toBe(true);
  });
  it('no selector → null', () => {
    expect(geometryFromTarget({ source: 'c', selector: [] })).toBeNull();
  });
});

describe('scaleGeometry (canvas → image pixels)', () => {
  it('scales x and y independently when canvas ≠ image size', () => {
    // canvas 1000×1500, served image 2000×3000 → ×2; non-uniform: 3000×2000 canvas, 1500×1200 image.
    expect(scaleGeometry({ shape: 'rect', b: [100, 200, 150, 260] }, 2, 2)).toEqual({ shape: 'rect', b: [200, 400, 300, 520] });
    expect(scaleGeometry({ shape: 'polygon', points: [[300, 400], [900, 400], [900, 600]] }, 0.5, 0.6)).toEqual({ shape: 'polygon', points: [[150, 240], [450, 240], [450, 360]] });
  });
});
