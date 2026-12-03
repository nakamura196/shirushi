'use client';

import { formatDateTime } from '@/lib/clock';

/**
 * 日時を**見ている人のパソコンの時刻帯で**出す。サーバで描くと Workers の時刻帯 (UTC) になるので、
 * 書式だけはブラウザで行う。最初の描画では ISO のまま出し、ずれの警告を抑える。
 */
export function LocalDateTime({ iso }: { iso: string }) {
  return (
    <time dateTime={iso} suppressHydrationWarning>
      {typeof window === 'undefined' ? iso.slice(0, 16).replace('T', ' ') : formatDateTime(iso)}
    </time>
  );
}
