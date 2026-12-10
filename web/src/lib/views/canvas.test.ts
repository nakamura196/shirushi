import { describe, expect, it } from 'vitest';
import { continuingPage, pageNumber } from './canvas';

describe('pageNumber', () => {
  it('reads the last run of digits', () => {
    expect(pageNumber('p.1375')).toBe(1375);
    expect(pageNumber('1381')).toBe(1381);
    expect(pageNumber('cover')).toBeNull();
  });
});

describe('continuingPage', () => {
  const p1376 = { label: 'p.1376' };
  it('keeps the next page when the number follows on', () => {
    expect(continuingPage('p.1375', p1376)).toBe(p1376);
  });
  it('drops it across a gap in the data', () => {
    expect(continuingPage('p.1375', { label: 'p.1381' })).toBeNull();
  });
  it('drops it when either number is unknown', () => {
    expect(continuingPage('cover', p1376)).toBeNull();
    expect(continuingPage('p.1375', { label: 'back' })).toBeNull();
  });
  it('passes null through', () => {
    expect(continuingPage('p.1375', null)).toBeNull();
  });
});
