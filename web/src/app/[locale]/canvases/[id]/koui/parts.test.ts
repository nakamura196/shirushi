import { describe, expect, it } from 'vitest';

import { partsFrom } from './parts';

describe('partsFrom (attrs「位置」)', () => {
  it('reads one rectangle per column piece', () => {
    expect(partsFrom('2453,1686,2498,1771 2382,782,2425,1164')).toEqual([
      [2453, 1686, 2498, 1771],
      [2382, 782, 2425, 1164],
    ]);
  });
  it('is empty when there is no value', () => {
    expect(partsFrom(undefined)).toEqual([]);
    expect(partsFrom('')).toEqual([]);
  });
  it('ignores a value it cannot read, so the row falls back to b', () => {
    expect(partsFrom('1,2,3')).toEqual([]);
    expect(partsFrom('1,2,3,4 x,2,3,4')).toEqual([]);
    expect(partsFrom('10,10,5,20')).toEqual([]);
  });
});
