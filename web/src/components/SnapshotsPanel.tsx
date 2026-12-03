'use client';

/**
 * 控えの一覧と復元 (docs/COLLABORATION.md §1.2)。
 *
 * 直後の取り消しはエディタ上部の帯で足りるが、**帯を閉じた後や、日をまたいでから
 * 気づいた場合**にここから戻す。控えは再推論・一括投入の直前にだけ作られるので、
 * 一覧が空 = 戻せる地点が無い。空のコマの控え (= 取り込む前) も並ぶ。
 */

import { useCallback, useEffect, useState } from 'react';

import { api } from '@/lib/client';
import { formatDateTime } from '@/lib/clock';
import type { CanvasSnapshot } from '@/storage/types';

export interface SnapshotLabels {
  snapshots: string;
  snapshotsEmpty: string;
  /** 注記が 1 件も無かった時点 (取り込み・自動検出の前)。件数の「0」の代わりに出す */
  snapshotBlank: string;
  restore: string;
  restoreConfirm: string;
  restoredAt: string;
  loading: string;
  /** 枠の層の呼び名。プロジェクトの設定に従う (未設定なら花押、種類を定義していれば「枠」) */
  regionWord: string;
  /** 文字の層を使うか。使わないプロジェクトでは文字の件数 (常に 0) を出さない */
  showChars: boolean;
}

export function SnapshotsPanel({
  canvasId,
  readOnly,
  revision,
  labels,
  onRestored,
  onError,
}: {
  canvasId: string;
  readOnly: boolean;
  /** 取り直しの契機であり、**復元時に送る版**でもある (409 の判定に使われる) */
  revision: number;
  labels: SnapshotLabels;
  onRestored: () => void;
  /** 409 (他の人が更新済み) をエディタ側の帯に出す */
  onError: (message: string) => void;
}) {
  const [items, setItems] = useState<CanvasSnapshot[]>([]);
  const [busy, setBusy] = useState(true);

  const fetchList = useCallback(
    () => api.get<{ snapshots: CanvasSnapshot[] }>(`/canvases/${canvasId}/snapshots?limit=10`),
    [canvasId],
  );

  useEffect(() => {
    let alive = true;
    fetchList()
      .then((r) => {
        if (!alive) return;
        setItems(r.snapshots);
        setBusy(false);
      })
      .catch(() => alive && setBusy(false));
    return () => {
      alive = false;
    };
    // revision を依存に入れて、推論・復元のあとに取り直す
  }, [fetchList, revision]);

  const restore = (id: string) => {
    // 現在の注記をすべて置き換える操作なので、必ず一度止める。
    if (!window.confirm(labels.restoreConfirm)) return;
    setBusy(true);
    // revision を送る。開いてから他の人が直していれば 409 で弾かれる
    // (黙って上書きすると、その人の作業がそのまま消える)。
    api
      .post(`/canvases/${canvasId}/snapshots/${id}`, { revision })
      .then(() => onRestored())
      .catch((e: unknown) => onError(e instanceof Error ? e.message : '復元に失敗しました'))
      .finally(() => setBusy(false));
  };

  if (busy && items.length === 0) {
    return (
      <section>
        <h2 className="font-semibold text-neutral-900 dark:text-neutral-100">{labels.snapshots}</h2>
        <p className="mt-2 text-sm text-neutral-500">{labels.loading}</p>
      </section>
    );
  }

  return (
    <section>
      <h2 className="font-semibold text-neutral-900 dark:text-neutral-100">{labels.snapshots}</h2>
      {items.length === 0 ? (
        <p className="mt-2 text-sm text-neutral-500">{labels.snapshotsEmpty}</p>
      ) : (
        <ul className="mt-2 space-y-2">
          {items.map((s) => (
            <li key={s.id} className="flex items-baseline justify-between gap-2 text-xs">
              <span className="text-neutral-600 dark:text-neutral-400">
                {formatDateTime(s.createdAt)}
                <span className="ml-2 text-neutral-500">
                  {s.nChars === 0 && s.nKaos === 0 ? (
                    labels.snapshotBlank
                  ) : (
                    <>
                      {labels.showChars && s.nChars}
                      {s.nKaos > 0 && `${labels.showChars ? ' / ' : ''}${labels.regionWord} ${s.nKaos}`}
                    </>
                  )}
                </span>
              </span>
              {!readOnly && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => restore(s.id)}
                  className="shrink-0 underline disabled:opacity-50"
                >
                  {labels.restore}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
