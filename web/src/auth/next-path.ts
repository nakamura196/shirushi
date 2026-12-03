/**
 * ログイン後に戻る先。自サイト内のパス以外は受け付けない (外部へ飛ばす罠に使われないように)。
 * `//evil.example` は「/ で始まる」が、ブラウザは別サイトとして開くので弾く。
 */
export function safeNext(next: string | null | undefined): string {
  return next && next.startsWith('/') && !next.startsWith('//') ? next : '/projects';
}
