/**
 * 枠のどこを掴んだかの判定。描く道具のまま直前の枠を直すときの土台で、
 * 四隅は対角を固定点にして返し、内側より四隅を優先する。
 */
import { describe, expect, it } from 'vitest';
import type { BBox } from '@/storage/types';
import { drawToolGripFor, gripAt } from './CanvasStage';

const box: BBox = [100, 100, 200, 300];
const h = 10;

describe('gripAt', () => {
  it('四隅の近くは、対角を固定点にした corner を返す', () => {
    expect(gripAt(box, { x: 103, y: 96 }, h)).toMatchObject({ kind: 'corner', anchor: { x: 200, y: 300 } });
    expect(gripAt(box, { x: 197, y: 104 }, h)).toMatchObject({ kind: 'corner', anchor: { x: 100, y: 300 } });
    expect(gripAt(box, { x: 104, y: 297 }, h)).toMatchObject({ kind: 'corner', anchor: { x: 200, y: 100 } });
    expect(gripAt(box, { x: 205, y: 305 }, h)).toMatchObject({ kind: 'corner', anchor: { x: 100, y: 100 } });
  });

  it('角から h 以上離れた内側は inside を返す', () => {
    expect(gripAt(box, { x: 150, y: 200 }, h)).toEqual({ kind: 'inside' });
    expect(gripAt(box, { x: 110, y: 110 }, h)).toEqual({ kind: 'inside' });
  });

  it('枠の外で角からも離れていれば null を返す', () => {
    expect(gripAt(box, { x: 90, y: 200 }, h)).toBeNull();
    expect(gripAt(box, { x: 150, y: 320 }, h)).toBeNull();
  });
});

describe('drawToolGripFor', () => {
  const inside = gripAt(box, { x: 150, y: 200 }, h);
  const corner = gripAt(box, { x: 103, y: 96 }, h);

  it('character boxes keep the inside grip (move) and the corners', () => {
    expect(drawToolGripFor('char', inside)).toMatchObject({ kind: 'inside' });
    expect(drawToolGripFor('char', corner)).toMatchObject({ kind: 'corner' });
  });

  it('other boxes keep the corners only, so the inside draws a new box', () => {
    expect(drawToolGripFor('kao', inside)).toBeNull();
    expect(drawToolGripFor('note', inside)).toBeNull();
    expect(drawToolGripFor('kao', corner)).toMatchObject({ kind: 'corner' });
  });

  it('passes through no grip', () => {
    expect(drawToolGripFor('char', null)).toBeNull();
  });
});
