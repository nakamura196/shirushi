import { describe, expect, it, vi } from 'vitest';

import { UndoStack, type UndoStep } from './undoStack';

function step(): UndoStep & { undoCalls: number; redoCalls: number } {
  const s = {
    undoCalls: 0,
    redoCalls: 0,
    undo: vi.fn(async () => {
      s.undoCalls++;
    }),
    redo: vi.fn(async () => {
      s.redoCalls++;
    }),
  };
  return s;
}

describe('UndoStack', () => {
  it('空の時は何もしない', async () => {
    const s = new UndoStack();
    expect(s.canUndo).toBe(false);
    expect(s.canRedo).toBe(false);
    expect(await s.undo()).toBe(false);
    expect(await s.redo()).toBe(false);
  });

  it('積んだ順と逆に取り消す (後入れ先出し)', async () => {
    const s = new UndoStack();
    const order: string[] = [];
    s.push({ undo: async () => void order.push('undo-1'), redo: async () => {} });
    s.push({ undo: async () => void order.push('undo-2'), redo: async () => {} });
    s.push({ undo: async () => void order.push('undo-3'), redo: async () => {} });

    await s.undo();
    await s.undo();
    expect(order).toEqual(['undo-3', 'undo-2']);
    expect(s.undoSize).toBe(1);
    expect(s.canUndo).toBe(true);
  });

  it('取り消した分はやり直せる', async () => {
    const a = step();
    const s = new UndoStack();
    s.push(a);

    await s.undo();
    expect(a.undoCalls).toBe(1);
    expect(s.canUndo).toBe(false);
    expect(s.canRedo).toBe(true);

    await s.redo();
    expect(a.redoCalls).toBe(1);
    expect(s.canUndo).toBe(true);
    expect(s.canRedo).toBe(false);
  });

  it('取り消した後に新しい操作を積むと、やり直しの履歴は捨てる', async () => {
    const a = step();
    const b = step();
    const s = new UndoStack();
    s.push(a);
    await s.undo();
    expect(s.canRedo).toBe(true);

    s.push(b);
    expect(s.canRedo).toBe(false);
    expect(s.undoSize).toBe(1);
  });

  it('上限を超えたら古い操作から捨てる', async () => {
    const s = new UndoStack(2);
    const calls: string[] = [];
    s.push({ undo: async () => void calls.push('1'), redo: async () => {} });
    s.push({ undo: async () => void calls.push('2'), redo: async () => {} });
    s.push({ undo: async () => void calls.push('3'), redo: async () => {} });
    expect(s.undoSize).toBe(2);

    await s.undo();
    await s.undo();
    expect(calls).toEqual(['3', '2']);
    expect(s.canUndo).toBe(false); // '1' はもう戻せない (上限で捨てられた)
  });

  it('undo が失敗したら、押す前の状態に戻す (再試行できるように)', async () => {
    const s = new UndoStack();
    let attempt = 0;
    s.push({
      undo: async () => {
        attempt++;
        if (attempt === 1) throw new Error('network error');
      },
      redo: async () => {},
    });

    await expect(s.undo()).rejects.toThrow('network error');
    expect(s.canUndo).toBe(true); // 失敗しても操作は消えない
    expect(s.canRedo).toBe(false); // 失敗した操作はやり直し側に積まれない

    await s.undo(); // 再試行
    expect(attempt).toBe(2);
    expect(s.canUndo).toBe(false);
    expect(s.canRedo).toBe(true);
  });

  it('redo が失敗したら、押す前の状態 (やり直し可能) に戻す', async () => {
    const s = new UndoStack();
    s.push({ undo: async () => {}, redo: async () => { throw new Error('conflict'); } });
    await s.undo();
    expect(s.canRedo).toBe(true);

    await expect(s.redo()).rejects.toThrow('conflict');
    expect(s.canRedo).toBe(true); // 失敗しても、まだやり直せる
    expect(s.canUndo).toBe(false);
  });

  it('clear で両方の履歴が消える (コマの切り替え・一括操作の後)', async () => {
    const s = new UndoStack();
    s.push({ undo: async () => {}, redo: async () => {} });
    s.push({ undo: async () => {}, redo: async () => {} });
    await s.undo();
    expect(s.canUndo).toBe(true);
    expect(s.canRedo).toBe(true);

    s.clear();
    expect(s.canUndo).toBe(false);
    expect(s.canRedo).toBe(false);
  });
});
