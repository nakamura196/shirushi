import { describe, expect, it } from 'vitest';

import type { NotePoint } from '@/domain/notes';
import {
  isDrawablePolygon,
  movePoint,
  normalizeQuadOrder,
  pointInPolygon,
  polygonBox,
  quadRotation,
  signedArea,
  translatePoints,
  vertexAt,
} from './noteGeometry';

const TL: NotePoint = [0, 0];
const BL: NotePoint = [0, 10];
const BR: NotePoint = [20, 10];
const TR: NotePoint = [20, 0];

describe('normalizeQuadOrder', () => {
  it('keeps TL -> BL -> BR -> TR as drawn', () => {
    expect(normalizeQuadOrder([TL, BL, BR, TR])).toEqual([TL, BL, BR, TR]);
    expect(signedArea([TL, BL, BR, TR])).toBeLessThan(0);
  });

  it('reverses the other winding but keeps the first vertex as top-left', () => {
    expect(normalizeQuadOrder([TL, TR, BR, BL])).toEqual([TL, BL, BR, TR]);
  });

  it('keeps the first vertex even when it is not the image top-left (vertical text)', () => {
    // anno's example 1: text top-left is at the image bottom-left.
    const drawn: NotePoint[] = [[9034.61, 15828.17], [10261.06, 15835.12], [10262.08, 15596.18], [9030.33, 15590.72]];
    expect(normalizeQuadOrder(drawn)).toEqual(drawn);
    expect(quadRotation(drawn)).toBe(91);
    // Same quad clicked the other way round: same rotation after normalising.
    const other: NotePoint[] = [drawn[0], drawn[3], drawn[2], drawn[1]];
    expect(quadRotation(normalizeQuadOrder(other))).toBe(91);
  });

  it('leaves other point counts alone', () => {
    const tri: NotePoint[] = [[0, 0], [10, 0], [5, 8]];
    expect(normalizeQuadOrder(tri)).toEqual(tri);
  });

  it('rotation of an upright quad is 0', () => {
    expect(quadRotation([TL, BL, BR, TR])).toBe(0);
    expect(quadRotation([TL, BL, BR])).toBeNull();
  });
});

describe('hit tests and edits', () => {
  const sq: NotePoint[] = [TL, BL, BR, TR];
  it('pointInPolygon', () => {
    expect(pointInPolygon({ x: 5, y: 5 }, sq)).toBe(true);
    expect(pointInPolygon({ x: 25, y: 5 }, sq)).toBe(false);
  });
  it('polygonBox rounds outwards', () => {
    expect(polygonBox([[0.4, 1.6], [10.2, 3], [5, 9.1]])).toEqual([0, 1, 11, 10]);
  });
  it('vertexAt picks the nearest within the radius', () => {
    expect(vertexAt(sq, { x: 19, y: 1 }, 3)).toBe(3);
    expect(vertexAt(sq, { x: 10, y: 5 }, 3)).toBe(-1);
  });
  it('translate / movePoint do not mutate', () => {
    const t = translatePoints(sq, 1.016, -2);
    expect(t[0]).toEqual([1.02, -2]);
    expect(sq[0]).toEqual([0, 0]);
    expect(movePoint(sq, 2, { x: 30, y: 40 })[2]).toEqual([30, 40]);
  });
  it('isDrawablePolygon rejects lines', () => {
    expect(isDrawablePolygon([[0, 0], [5, 5], [10, 10]])).toBe(false);
    expect(isDrawablePolygon(sq)).toBe(true);
  });
});
