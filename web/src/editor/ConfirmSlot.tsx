'use client';

/**
 * 選んだ枠の「正しい」ボタンの場所。
 *
 * **確認済みの枠でもこの場所を空けない。** 以前は確認済みだとボタンごと消え、
 * 下の却下ボタンが上にずれて押し間違いのもとになっていた (2026-09-28)。
 * 確認済みは同じ大きさの「確認済み」の表示に置き換え、直せることを書き添える。
 * 説明の欄も高さを固定し、文の長さの違いで下がずれないようにしてある。
 */
export function ConfirmSlot({
  confirmed,
  readOnly,
  onConfirm,
  labels,
}: {
  confirmed: boolean;
  readOnly: boolean;
  onConfirm: () => void;
  labels: { confirmBox: string; confirmBoxHint: string; confirmedBox: string; confirmedBoxHint: string };
}) {
  if (readOnly) return null;
  return (
    <div className="mt-4" data-testid="confirm-slot">
      {confirmed ? (
        <span className="inline-block rounded-md border border-emerald-700 px-4 py-2 text-sm font-semibold text-emerald-800 dark:text-emerald-300">
          ✓ {labels.confirmedBox}
        </span>
      ) : (
        <button
          type="button"
          onClick={onConfirm}
          className="rounded-md border border-emerald-700 bg-emerald-700 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-800"
        >
          ✓ {labels.confirmBox}
        </button>
      )}
      <p className="mt-1 min-h-8 text-xs text-neutral-500">
        {confirmed ? labels.confirmedBoxHint : labels.confirmBoxHint}
      </p>
    </div>
  );
}
