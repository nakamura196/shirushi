import { describe, expect, it } from 'vitest';

import { toClassId } from './classId';

const names = { face: '顔', ignore: '迷う' };

describe('toClassId', () => {
  it('maps a display name to its class id', () => expect(toClassId('顔', names)).toBe('face'));
  it('keeps a raw id (old links)', () => expect(toClassId('face', names)).toBe('face'));
  it('keeps a person name and works without classes', () => {
    expect(toClassId('足利義満', names)).toBe('足利義満');
    expect(toClassId('顔', undefined)).toBe('顔');
    expect(toClassId('', names)).toBe('');
  });
});
