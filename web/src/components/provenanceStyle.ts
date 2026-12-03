/**
 * 出所（provenance）の色。**画面ごとに書かない。**
 *
 * 確認済 / 却下 / 未確定 は身内のサイト（花押の検証報告・文字形ビューア）と
 * **同じ意味の色**を使う。検証報告で赤かったものが、こちらの画面でも赤に見えること —
 * 別々に書くと、片方だけ直して食い違う。値は `globals.css` の
 * `--color-ok / -ng / -pend` にあり、ここはその割り当てだけを持つ。
 */
import type { Provenance } from '@/storage/types';

/** 枠線の色（切り出しの札・矩形の凡例）。 */
export const PROV_BORDER: Record<Provenance, string> = {
  fixed: 'border-ok',
  rejected: 'border-ng',
  imported: 'border-neutral-300 dark:border-neutral-700',
  auto: 'border-neutral-300 dark:border-neutral-700',
};

/** 枠線 + 文字色（見出しの札）。 */
export const PROV_CHIP: Record<Provenance, string> = {
  fixed: 'border-ok text-ok',
  rejected: 'border-ng text-ng',
  imported: 'border-neutral-300 text-neutral-500 dark:border-neutral-700',
  auto: 'border-neutral-300 text-neutral-500 dark:border-neutral-700',
};

/** 「まだ結論が出ていない」を表す色（確認待ち・保留）。 */
export const PENDING_TEXT = 'text-pend';
