/**
 * 1 操作ずつの取り消し / やり直し (CVAT の Ctrl+Z / Ctrl+Shift+Z, docs/WHY_NOT_CVAT.md §3 C1)。
 *
 * **保存は今までどおり毎回 API に即送っている。** ここで持つのはサーバ側の別モデルではなく、
 * 「1 つ前に戻すには何を呼べばよいか」の手順そのもの (逆操作のクロージャ)。取り消しは
 * その手順を実行して既存の POST/PATCH/DELETE を呼び直すだけで、新しい保存の仕組みは足さない。
 *
 * フレームワークに依存しない素の TypeScript にしてあるのは vitest (node 環境) で
 * そのままテストするため。React 側の薄いラッパは `useUndoStack.ts`。
 */

export interface UndoStep {
  /** 直前の状態に戻す。失敗したら例外を投げてよい (スタックへ戻される)。 */
  undo: () => Promise<void>;
  /** もう一度この操作をやり直す。 */
  redo: () => Promise<void>;
}

export class UndoStack {
  private undoSteps: UndoStep[] = [];
  private redoSteps: UndoStep[] = [];

  constructor(private readonly maxSize = 50) {}

  get canUndo(): boolean {
    return this.undoSteps.length > 0;
  }

  get canRedo(): boolean {
    return this.redoSteps.length > 0;
  }

  /** テスト・デバッグ用。画面には出さない。 */
  get undoSize(): number {
    return this.undoSteps.length;
  }

  get redoSize(): number {
    return this.redoSteps.length;
  }

  /**
   * 新しい操作を積む。**やり直しの履歴は捨てる** — 取り消した後に別の操作をしたら、
   * 捨てた枝のやり直しはもう意味を持たない (エディタの分岐を追わない、CVAT と同じ単純さ)。
   */
  push(step: UndoStep): void {
    this.undoSteps.push(step);
    if (this.undoSteps.length > this.maxSize) this.undoSteps.shift();
    this.redoSteps = [];
  }

  /** コマの切り替え・一括操作 (再推論・一括投入) の後に呼ぶ。それらは別の取り消し経路 (控え) を持つ。 */
  clear(): void {
    this.undoSteps = [];
    this.redoSteps = [];
  }

  /**
   * 直前の操作を取り消す。何も無ければ何もしない (`false` を返す)。
   * `step.undo()` が失敗したら、**スタックへ戻してから**例外を投げる —
   * 押し間違いで操作が消えたように見えるのを防ぐ (もう一度押せば再試行できる)。
   */
  async undo(): Promise<boolean> {
    const step = this.undoSteps.pop();
    if (!step) return false;
    try {
      await step.undo();
    } catch (e) {
      this.undoSteps.push(step);
      throw e;
    }
    this.redoSteps.push(step);
    return true;
  }

  async redo(): Promise<boolean> {
    const step = this.redoSteps.pop();
    if (!step) return false;
    try {
      await step.redo();
    } catch (e) {
      this.redoSteps.push(step);
      throw e;
    }
    this.undoSteps.push(step);
    return true;
  }
}
