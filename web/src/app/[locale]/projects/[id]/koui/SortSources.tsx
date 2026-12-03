'use client';

import { useState } from 'react';

import { useRouter } from '@/i18n/routing';
import { api } from '@/lib/client';

/**
 * 帖 (史料) を題名の順に並べ直す。持ち主だけに出す。並びは「続きから始める」の行き先にも効く。
 * 帖は取り込んだ順に並ぶので、試しに 1 帖だけ先に入れると、それが先頭に来る。
 */
export function SortSources({ projectId }: { projectId: string }) {
  const router = useRouter();
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <span className="kh-sort">
      <button
        type="button"
        className="kh-sub"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            const r = await api.post<{ moved: number }>(`/projects/${projectId}/sources/order`);
            setMsg(r.moved ? `${r.moved} 帖を動かしました` : 'もう題名の順です');
            router.refresh();
          } catch {
            setMsg('並べ直せませんでした');
          } finally {
            setBusy(false);
          }
        }}
      >
        帖を題名の順に並べ直す
      </button>
      {msg && <small> {msg}</small>}
    </span>
  );
}
