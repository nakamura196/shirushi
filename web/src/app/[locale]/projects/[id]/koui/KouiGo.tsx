'use client';

import { useState } from 'react';

import { Link, useRouter } from '@/i18n/routing';
import { api } from '@/lib/client';

/**
 * 「続きから始める」。押した瞬間に次の空いている頁を選び、札を取ってから開く (migrations/0023)。
 * 入口を開いた時点の行き先 (fallbackId) で開くと、同じ時刻に入口を開いた人が同じ頁に集まるため。
 * 直す権限の無い人 (札を取れない) は、入口が選んだ頁をそのまま開く。
 */
export function KouiGo({
  projectId,
  fallbackId,
  canEdit,
  sourceId,
  label = '続きから始める →',
}: {
  projectId: string;
  fallbackId: string;
  canEdit: boolean;
  /** 渡すと、その帖の中だけで次の頁を選ぶ (帖の画面) */
  sourceId?: string;
  label?: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  if (!canEdit) {
    return (
      <Link className="kh-go" href={`/canvases/${fallbackId}`}>
        {label}
      </Link>
    );
  }
  return (
    <button
      type="button"
      className="kh-go"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          const r = await api.post<{ canvasId: string | null }>(
            `/projects/${projectId}/koui-next`,
            sourceId ? { sourceId } : {},
          );
          // null = 残りの頁は全部、他の人が作業中。そのときは入口が選んだ頁を開く (開いた先で知らせが出る)
          router.push(`/canvases/${r.canvasId ?? fallbackId}`);
        } catch {
          router.push(`/canvases/${fallbackId}`);
        }
      }}
    >
      {busy ? '頁を選んでいます…' : label}
    </button>
  );
}
