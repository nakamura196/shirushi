'use client';

/** `UndoStack` を React の再描画に接続する薄いラッパ。ロジック本体は undoStack.ts。 */
import { useCallback, useState } from 'react';

import { UndoStack, type UndoStep } from './undoStack';

export function useUndoStack(maxSize = 50) {
  // レンダーの外で 1 個だけ作る。ref ではなく useState の遅延初期化にしてあるのは、
  // レンダー中に ref.current を読むのを避けるため (react-hooks/refs)。
  const [stack] = useState(() => new UndoStack(maxSize));

  // UndoStack 自体は React state を持たないので、操作のたびに 1 つ数字を進めて
  // 再描画のきっかけにする (canUndo / canRedo を毎回読み直させる)。
  const [, bump] = useState(0);
  const rerender = useCallback(() => bump((n) => n + 1), []);
  const [busy, setBusy] = useState(false);

  const push = useCallback((step: UndoStep) => {
    stack.push(step);
    rerender();
  }, [stack, rerender]);

  const clear = useCallback(() => {
    stack.clear();
    rerender();
  }, [stack, rerender]);

  const undo = useCallback(async () => {
    setBusy(true);
    try {
      return await stack.undo();
    } finally {
      setBusy(false);
      rerender();
    }
  }, [stack, rerender]);

  const redo = useCallback(async () => {
    setBusy(true);
    try {
      return await stack.redo();
    } finally {
      setBusy(false);
      rerender();
    }
  }, [stack, rerender]);

  return { push, clear, undo, redo, busy, canUndo: stack.canUndo, canRedo: stack.canRedo };
}
