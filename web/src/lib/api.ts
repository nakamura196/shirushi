/**
 * Next の API route 用の入口。中身は lib/api-route.ts (Next に依存しない)。
 * ここを読み込むと Next の request context (server/next-context.ts) が登録される。
 */

import '@/server/next-context';

export * from './api-route';
