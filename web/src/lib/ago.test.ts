import { describe, expect, it } from 'vitest';

import { ago } from './ago';

describe('ago', () => {
  const now = Date.parse('2026-12-18T12:00:00.000Z');
  it.each([
    ['2026-12-18T11:59:30.000Z', 'たった今'],
    ['2026-12-18T12:00:30.000Z', 'たった今'], // the writer's clock is ahead
    ['2026-12-18T11:01:00.000Z', '59 分前'],
    ['2026-12-18T11:00:00.000Z', '1 時間前'],
    ['2026-12-17T12:00:01.000Z', '23 時間前'],
    ['2026-12-13T12:00:00.000Z', '5 日前'],
  ])('%s -> %s', (iso, label) => expect(ago(iso, now)).toBe(label));
});
