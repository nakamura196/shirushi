import { describe, expect, it } from 'vitest';

import { SIMPLE_SOURCES } from '@/domain/exportProfile';
import { loadMessages } from '@/messages';
import { EXPORT_PROFILE_LABEL_KEYS, SOURCE_GROUPS } from './export-profile-labels';

type Tree = { [k: string]: string | Tree };

describe('書き出しの形式の設定画面の文言', () => {
  it('選べる出どころが、検証で受け付ける種類と過不足なく一致する', () => {
    const shown = SOURCE_GROUPS.flatMap((g) => g.types).sort();
    expect(shown).toEqual([...SIMPLE_SOURCES, 'constant', 'field'].sort());
  });

  for (const locale of ['ja', 'en']) {
    it(`${locale}: すべての鍵に文言がある`, async () => {
      const m = (await loadMessages(locale)) as unknown as { Studio: { export: { profiles: Tree } } };
      for (const k of EXPORT_PROFILE_LABEL_KEYS) {
        expect(m.Studio.export.profiles[k], `${locale}: ${k}`).toBeTypeOf('string');
      }
    });
  }
});
