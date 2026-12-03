/** 処理の途中で HTTP の状態コード付きで止めるための例外。Next に依存しない。 */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}
