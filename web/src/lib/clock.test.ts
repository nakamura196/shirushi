import { describe, expect, it } from 'vitest';
import { formatDateTime } from './clock';

describe('formatDateTime', () => {
  it('時刻帯を添える', () => {
    const s = formatDateTime('2026-10-04T11:21:00Z');
    const tz = new Date('2026-10-04T11:21:00Z')
      .toLocaleString(undefined, { timeZoneName: 'short' })
      .split(' ')
      .pop();
    expect(tz).toBeTruthy();
    expect(s.endsWith(tz!)).toBe(true);
  });
});
