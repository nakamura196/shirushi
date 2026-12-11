import { describe, expect, it } from 'vitest';
import { continuationProblem, pageImage, pageNumber, parsePageNumber } from './kouiPages';

const ndl = (frame: string, region: string) => `https://dl.ndl.go.jp/api/iiif/3437689/R${frame}/${region}/full/0/default.jpg`;
// p.1374 / p.1375 = R0000081 right / left half (koui-apparatus data/pages)
const p1375 = { label: 'p.1375', imageUrl: ndl('0000081', '0,0,3445,4706'), width: 3445, height: 4706 };
const p1374 = { label: 'p.1374', imageUrl: ndl('0000081', '3445,0,3445,4706'), width: 3440, height: 4706 };

describe('pageNumber', () => {
  it('reads the last run of digits', () => {
    expect(pageNumber('p.1375')).toBe(1375);
    expect(pageNumber('1381')).toBe(1381);
    expect(pageNumber('cover')).toBeNull();
  });
});

describe('pageImage', () => {
  it('even page: the right half, region and size from the canvas of the same parity', () => {
    // 【續一三七六頁】 on p.1375 -> R0000082 right half
    expect(pageImage([p1375, p1374], 1376)).toEqual({
      page: 1376,
      label: 'p.1376',
      imageUrl: ndl('0000082', '3445,0,3445,4706'),
      width: 3440,
    });
  });

  it('odd page: the left half; frames further ahead', () => {
    expect(pageImage([p1375, p1374], 1381)?.imageUrl).toBe(ndl('0000084', '0,0,3445,4706'));
    expect(pageImage([p1374], 1375)?.imageUrl).toBeUndefined();
  });

  it('null without a canvas of the same parity, a page number or an NDL frame', () => {
    expect(pageImage([p1375], 1376)).toBeNull();
    expect(pageImage([{ ...p1374, label: 'cover' }], 1376)).toBeNull();
    expect(pageImage([{ ...p1374, imageUrl: 'https://example.org/a.jpg' }], 1376)).toBeNull();
    expect(pageImage([p1374], 0)).toBeNull();
    expect(pageImage([p1374], 2)).toBeNull(); // frame would be before the first
  });
});

describe('parsePageNumber', () => {
  it('reads digits, full-width digits and kanji digit by digit', () => {
    expect(parsePageNumber('1376')).toBe(1376);
    expect(parsePageNumber(' １３７６ ')).toBe(1376);
    expect(parsePageNumber('一三七六')).toBe(1376);
    expect(parsePageNumber('三八〇')).toBe(380);
    expect(parsePageNumber('【續一三七六頁】')).toBe(1376);
    expect(parsePageNumber('續380頁')).toBe(380);
  });

  it('null for anything else', () => {
    expect(parsePageNumber('')).toBeNull();
    expect(parsePageNumber('千三百七十六')).toBeNull();
    expect(parsePageNumber('p.1376')).toBeNull();
    expect(parsePageNumber('0')).toBeNull();
  });
});

describe('continuationProblem', () => {
  it('only pages after this one, and not too far', () => {
    expect(continuationProblem(1375, 1376)).toBeNull();
    expect(continuationProblem(1600, 1671)).toBeNull();
    expect(continuationProblem(1375, 1375)).not.toBeNull();
    expect(continuationProblem(1375, 1310)).not.toBeNull();
    expect(continuationProblem(100, 1376)).not.toBeNull();
    expect(continuationProblem(null, 5)).toBeNull();
  });
});
