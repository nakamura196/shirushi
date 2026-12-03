import createMiddleware from 'next-intl/middleware';
import { NextResponse, type NextRequest } from 'next/server';

import { legacyRedirect } from './config/legacy-host';
import { routing } from './i18n/routing';

// NOTE: Next 16 renamed middleware.ts → proxy.ts, but proxy always runs on the
// Node.js runtime, which @opennextjs/cloudflare does not yet support. The classic
// edge-runtime middleware.ts still works and OpenNext supports it, so we use it
// until OpenNext ships Node-proxy support (then this can move back to proxy.ts).
const intl = createMiddleware(routing);

export default function middleware(request: NextRequest) {
  // 旧ドメインは、API も含めて全部ここで新ドメインへ送る (config/legacy-host.ts)。
  // POST も保つよう 308 (恒久的な転送・送信方法はそのまま)。
  // 宛先のホスト名は Host ヘッダから取る。nextUrl は開発サーバでは localhost に置き換わっている。
  const url = new URL(request.nextUrl);
  url.host = request.headers.get('host') ?? url.host;
  const moved = legacyRedirect(url);
  if (moved) return NextResponse.redirect(moved, 308);

  // 言語の振り分けは、以前の matcher と同じ範囲だけ (API・_next・拡張子付きは除く)。
  const path = request.nextUrl.pathname.slice(1);
  if (/^(api|_next)/.test(path) || path.includes('.')) return NextResponse.next();
  return intl(request);
}

export const config = {
  // 旧ドメインの転送のため API も通す。ビルド済みの静的ファイルだけは除く。
  matcher: ['/((?!_next/static|_next/image).*)'],
};
