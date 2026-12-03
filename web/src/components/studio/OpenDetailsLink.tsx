'use client';

/**
 * たたんである <details> を開いて、そこまで動かすリンク。
 * ふつうの #アンカーだと、たたんだままの位置へ飛ぶだけで中身が見えない。
 * JS が動かないときは #アンカーのリンクとして動く (たたんだ欄の見出しまでは行ける)。
 */
export function OpenDetailsLink({
  targetId,
  className,
  children,
}: {
  targetId: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <a
      href={`#${targetId}`}
      className={className}
      onClick={(e) => {
        const el = document.getElementById(targetId);
        if (!(el instanceof HTMLDetailsElement)) return;
        e.preventDefault();
        el.open = true;
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }}
    >
      {children}
    </a>
  );
}
