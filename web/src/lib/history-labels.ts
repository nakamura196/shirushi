/**
 * プロジェクト全体の履歴 (components/HistoryPanel.tsx) に渡す文言を、サーバ側の翻訳関数から組む。
 * 確認待ちの画面とプロジェクトの画面の「最近の作業」で同じものを使う。
 *
 * 枠の層の呼び名はプロジェクトごとに変えられる (migrations/0015)。未設定なら
 * review.kind.* をそのまま使い、表示を変えない。
 */

import type { HistoryLabels } from '@/components/HistoryPanel';
import { genericLabels } from '@/domain/vocabulary';
import type { ResolvedVocabulary } from '@/domain/vocabulary';
import { ACTIVITY_KINDS } from '@/storage/types';

type T = (key: string) => string;

export function projectHistoryLabels(t: T, vocab: ResolvedVocabulary, lang: 'ja' | 'en'): HistoryLabels {
  const g = vocab.customized ? genericLabels(vocab, lang) : null;
  return {
    history: t('review.history'),
    historyEmpty: t('review.historyEmpty'),
    more: t('review.more'),
    loading: t('review.loading'),
    changedFrom: t('review.changedFrom'),
    changedTo: t('review.changedTo'),
    kind: {
      ...Object.fromEntries(ACTIVITY_KINDS.map((k) => [k, t(`review.kind.${k}`)])),
      // 位置も種類も変えずに確定したもの (domain/activity.ts)。記録上は edit と同じ kind。
      'kao.confirm': t('review.kindConfirm.kao'),
      'char.confirm': t('review.kindConfirm.char'),
      ...(g && {
        'kao.add': g.kindAdd,
        'kao.edit': g.kindEdit,
        'kao.confirm': g.kindConfirm,
        'kao.reject': g.kindReject,
        'kao.delete': g.kindDelete,
      }),
    },
  };
}
