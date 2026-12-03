'use client';

/**
 * 「表示 ▾」— 枠・名前・方眼の切り替えと、明るさなどの画像の調整を畳んで入れるメニュー。
 *
 * どちらも作業中に何度も触るものではないのに、ツールバーの 1 段を使っていた。
 * 写真の場所を広く取るため、押したときだけ開く (2026-09-28、建築写真の点検で指摘)。
 * 画像の調整は消さない — 花押など文書のプロジェクトでは要る。値はブラウザが覚えるので、
 * 閉じても効いたまま。効いているときはボタンに印 (●) を出す。外側を押すか Esc で閉じる。
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';

export interface ViewToggle {
  label: string;
  on: boolean;
  set: (v: boolean) => void;
}

export function ViewMenu({
  label,
  toggles,
  marked = false,
  children,
}: {
  label: string;
  toggles: ViewToggle[];
  /** 畳んだままでも気づいてほしい状態 (画像の調整が効いている) のとき true */
  marked?: boolean;
  /** 切り替えの下に置くもの (画像の調整) */
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="rounded-md border border-neutral-300 px-2.5 py-1 text-sm text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800"
      >
        {label}
        {marked && <span className="ml-1 text-brand-700 dark:text-brand-400">●</span>} ▾
      </button>
      {open && (
        // 横長の画面 (rail:) では帯が左の細い列になる。そこでは浮かせずに列の中で開く
        // (列はスクロールするので、浮かせると列の幅で切れる)。
        <div className="absolute right-0 z-20 mt-1 flex w-72 flex-col rounded-md border border-neutral-200 bg-white p-1 shadow-lg dark:border-neutral-700 dark:bg-neutral-900 rail:static rail:w-auto rail:shadow-none">
          {toggles.map((t) => (
            <button
              key={t.label}
              type="button"
              onClick={() => t.set(!t.on)}
              aria-pressed={t.on}
              className="rounded px-2 py-1 text-left text-sm text-neutral-700 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800"
            >
              {t.on ? '☑' : '☐'} {t.label}
            </button>
          ))}
          {children && (
            <div className="mt-1 border-t border-neutral-200 px-2 pb-1 pt-2 dark:border-neutral-700">{children}</div>
          )}
        </div>
      )}
    </div>
  );
}
