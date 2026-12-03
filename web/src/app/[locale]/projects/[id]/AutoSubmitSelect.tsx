'use client';

/**
 * 選んだらすぐ絞り込む select。フォーム自体は GET のままなので、
 * JS が動かなくても「絞り込む」ボタンで同じことができる。
 */
export function AutoSubmitSelect(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} onChange={(e) => e.currentTarget.form?.requestSubmit()} />;
}
