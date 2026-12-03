/**
 * API リファレンス。/api/openapi の仕様を Scalar で描画するだけの 1 枚。
 *
 * ビューアは CDN から読む。アプリ本体のバンドルを膨らませないため
 * (onnxruntime を CDN から読んでいるのと同じ判断)。
 *
 * **版を固定し、integrity で中身も固定する。** このページはアプリと同じドメインで動くので、
 * 配布物が差し替えられると、開いた人の権限で API を呼ばれる。更新するときは版と一緒に
 * `curl -sL <URL> | openssl dgst -sha384 -binary | openssl base64 -A` の値へ替える。
 */
// 静的化させない。OpenNext のキャッシュに載ると本番で間欠的に 500 になる。
export const dynamic = 'force-dynamic';

import { SITE_CONFIG } from '@/constants/metadata';

export function GET(): Response {
  // 名乗りは直書きしない (SHIRYO_SITE_NAME_JA で差し替えられる)。
  const selfName = SITE_CONFIG.name.ja;
  const html = `<!doctype html>
<html lang="ja">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>API リファレンス｜${selfName}</title>
    <meta name="robots" content="noindex" />
  </head>
  <body>
    <script id="api-reference" data-url="/api/openapi"></script>
    <script>
      var configuration = { theme: 'default', hideDownloadButton: false };
      document.getElementById('api-reference').dataset.configuration = JSON.stringify(configuration);
    </script>
    <script
      src="https://cdn.jsdelivr.net/npm/@scalar/api-reference@1.76.0/dist/browser/standalone.js"
      integrity="sha384-oH1C0RwqcwbVXkC+r8A+4qRoyEUQdtxAzOwumkxZtQBBcsy61FOoPt7B50OVJYYQ"
      crossorigin="anonymous"
    ></script>
  </body>
</html>`;
  return new Response(html, {
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}
