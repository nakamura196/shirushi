import { describe, expect, it } from 'vitest';

import { ACTIVITY_KINDS } from '@/storage/types';
import { loadMessages } from './index';

/**
 * 文言を機能ごとのファイルに割った代償は「分かれている分、片方だけ直して
 * もう片方を忘れる」こと。次の 2 つは実行時にしか出ない壊れ方なので、ここで止める。
 *
 *   - ja にあって en に無いキー (逆も)
 *   - 2 つのファイルが同じキーを持っている (後勝ちで、どちらが効くか読めない)
 */

type Tree = { [k: string]: string | Tree };

function paths(t: Tree, prefix = ''): string[] {
  return Object.entries(t).flatMap(([k, v]) =>
    typeof v === 'object' && v !== null ? paths(v as Tree, `${prefix}${k}.`) : [`${prefix}${k}`],
  );
}

describe('messages', () => {
  it('ja と en が同じキーを持つ', async () => {
    const [ja, en] = await Promise.all([loadMessages('ja'), loadMessages('en')]);
    expect(paths(ja).sort()).toEqual(paths(en).sort());
  });

  it('どのキーも 1 つのファイルにしか無い', async () => {
    // FRAGMENTS を静的に読み直すのではなく、畳んだ結果と個別ファイルの合計を比べる。
    // 重複があれば合計の方が多くなる。
    for (const locale of ['ja', 'en']) {
      const merged = paths(await loadMessages(locale));
      const names = ['common', 'projects', 'editor', 'search', 'keys', 'review', 'text', 'social', 'gallery', 'workflow', 'metadata', 'export', 'fields', 'login', 'notes', 'geo'];
      const each = await Promise.all(
        names.map(async (n) => paths((await import(`./${locale}/${n}.json`)).default as Tree)),
      );
      expect(each.flat().sort()).toEqual(merged.sort());
    }
  });

  it('activity の種類がすべて文言を持ち、t() で引ける形になっている', async () => {
    // **キーに `.` を含めてはいけない。** next-intl は `.` を階層の区切りとして
    // 解釈するので、`{"kind": {"char.add": "…"}}` と書くと
    // `t('review.kind.char.add')` が MISSING_MESSAGE になり、**画面全体が落ちる**
    // (実際に一度落ちている)。ここでは実際に階層を辿って引けるかを見る。
    for (const locale of ['ja', 'en']) {
      const m = (await loadMessages(locale)) as unknown as Tree;
      for (const kind of ACTIVITY_KINDS) {
        const label = `review.kind.${kind}`
          .split('.')
          .reduce<unknown>((o, k) => (o as Tree | undefined)?.[k], (m as any).Studio);
        expect(label, `${locale}: ${kind}`).toBeTypeOf('string');
      }
    }
  });

  it('値が空のキーが無い', async () => {
    const ja = await loadMessages('ja');
    const empty = paths(ja).filter((p) => {
      const v = p.split('.').reduce<unknown>((o, k) => (o as Tree)?.[k], ja);
      return typeof v === 'string' && v.trim() === '';
    });
    expect(empty).toEqual([]);
  });
});
