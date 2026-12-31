/**
 * OpenAPI 3.1 仕様。/api/openapi が返し、/api-docs が描画する。
 *
 * 資格情報は 2 通り (どちらも同じルートを通る):
 *   - API キー … Authorization: Bearer <key>   … CLI・他システム
 *   - セッション Cookie                        … ブラウザの画面
 * ここに書くのは前者。ブラウザから叩く時は Cookie が自動で付く。
 */

import { SITE_CONFIG } from '@/constants/metadata';

const bbox = {
  type: 'array',
  minItems: 4,
  maxItems: 4,
  items: { type: 'integer' },
  description: '[x1, y1, x2, y2]。**原寸ピクセルの整数**。x1 < x2 かつ y1 < y2。',
  example: [120, 240, 180, 300],
};

const provenance = {
  type: 'string',
  enum: ['auto', 'imported', 'fixed', 'rejected'],
  description:
    '注記の出所。auto=ブラウザ推論 / imported=API投入 (どちらも未検証)、' +
    'fixed=人が確認・修正 (再学習の正例)、rejected=人が「これは違う」と判定 ' +
    '(削除ではなくハードネガティブとして残す)。',
};

export function openApiSpec(origin: string) {
  return {
    openapi: '3.1.0',
    info: {
      title: `${SITE_CONFIG.name.ja} API`,
      version: '1.0.0',
      description: [
        '画像の上の注記 (領域・読み・クラス) を読み書きする REST API。',
        '対象は古文書の文字・花押に限りません (顔・印章・図像など、プロジェクトが定めるタスク)。',
        '',
        '**画像は保存しません。** 登録するのは URL と寸法・ハッシュだけです。',
        '`width` / `height` は注記の座標の基準になるため必須です。',
        '',
        '**コマの同一性は史料の中で決まります** — 鍵は `iiifCanvasId`、無ければ `imageUrl`。',
        '同じ史料に同じコマを二度登録しても同じコマを指すので、再実行しても重複しません。',
        'ID 自体はサーバが振る不透明な値です (別の史料・プロジェクトとは衝突しません)。',
        '',
        '**人手で検証済みの注記 (fixed / rejected) は再投入でも保持されます。**',
        '校訂結果を上書きで失わないためです。',
      ].join('\n'),
    },
    servers: [{ url: origin }],
    security: [{ ApiKeyAuth: [] }],
    tags: [
      { name: 'projects', description: 'プロジェクト・史料・メンバー' },
      { name: 'canvases', description: 'コマの登録と取得' },
      { name: 'annotations', description: '文字・花押の注記' },
      { name: 'search', description: '文字形検索・注記の書き出し (学習データ・他システムへの取り込み)' },
      { name: 'review', description: 'レビュー・編集履歴・貢献集計' },
      { name: 'keys', description: 'API キー' },
      { name: 'text', description: '翻刻テキスト層 (char 層と並置する追加レイヤー)' },
      { name: 'metadata', description: '史料・コマの書誌メタデータ (元のデータベースの情報)' },
    ],
    paths: {
      '/api/v1/projects': {
        get: {
          tags: ['projects'],
          summary: '自分が参加しているプロジェクト一覧 (画面の /projects と同じ中身)',
          description: [
            '各プロジェクトに、コマ数 `nCanvases`・承認済みのコマ数 `nApproved`・文字数 `nChars`・',
            '代表の画像の URL `coverUrl` (先頭の史料の先頭のコマ。コマが無ければ `null`)・自分宛ての未読 `unread`・',
            '**最新の作業 `lastActivity`** が付きます。',
            '',
            '`lastActivity` は `{ id, at, kind, userId, userName, canvasId, canvasLabel }`、まだ無ければ `null`。',
            '**人の作業だけ**を見ます (一括投入 `canvas.import`・控え `canvas.snapshot`・推論 `canvas.infer` は除く)。',
            'それ以前の履歴は `GET /api/v1/projects/{id}/activity` で辿れます (`before` に `lastActivity.id` を渡すと続きから)。',
            '',
            '`scope=all` は管理者だけ。参加していないプロジェクトを `others` に足して返します (閲覧のみ)。',
          ].join('\n'),
          parameters: [{ name: 'scope', in: 'query', schema: { type: 'string', enum: ['all'] }, description: '管理者のみ' }],
          responses: {
            '200': { description: '`{ projects: [...], others?: [...] }`' },
            '401': { $ref: '#/components/responses/Unauthorized' },
            '403': { description: '管理者でないのに scope=all' },
          },
        },
        post: {
          tags: ['projects'],
          summary: 'プロジェクトを作る (作成者が owner)',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['title'],
                  properties: { title: { type: 'string' }, description: { type: 'string' } },
                },
              },
            },
          },
          responses: { '201': { description: '作成' } },
        },
      },
      '/api/v1/projects/{id}': {
        parameters: [{ $ref: '#/components/parameters/Id' }],
        get: { tags: ['projects'], summary: 'プロジェクト・史料・メンバーをまとめて取得', responses: { '200': { description: 'OK' }, '404': { $ref: '#/components/responses/NotFound' } } },
        patch: {
          tags: ['projects'],
          summary: 'メタ情報を更新 (owner のみ)',
          description: [
            'kaos 層 (花押) の呼び名・属性欄・却下理由はプロジェクトごとに書き換えられます',
            '(migrations/0015)。',
            '',
            '`objectLabel` / `personLabel` / `personPlaceholder` / `rejectReasons` の各値は',
            '`{"ja": "...", "en": "..."}` の形です。**`ja` は必須、`en` は省略可**（省略／空文字なら',
            '英語ロケールでも `ja` の文字列がそのまま出ます）。これらのキーに `null` を渡すと',
            '未設定に戻り、中立な既定文言（対象 / object、メモ / Memo、却下理由は「対象ではない・その他」）が出ます。',
            '以前の既定は花押専用（花押 / kaō、人物（差出人）、草名・影字）でした。**既存の花押プロジェクト（花押の枠を持ち、',
            '呼び名もクラスも未設定だったもの）は、migrations/0039 で花押の語が明示的に書き込まれており、',
            '見た目は変わりません。** その後 `null` に戻すと中立な既定になります。',
            '',
            'さらに `layers` / `regionClasses` / `detectors` で**そのプロジェクトのタスクそのもの**を',
            '決められます (migrations/0016)。使う層（文字／領域）、領域のクラス一覧（名前・色・',
            'ショートカット・却下理由）、ブラウザ内検出に使うモデルです。',
            'どれも `null` を渡すと未設定に戻り、「両方の層 / 単一クラス / ブラウザ任せの検出器」',
            '= 0016 より前とまったく同じ挙動に戻ります。',
            '',
            '**`regionClasses[].id` は領域の `p`（ラベル欄）に入る値そのものです。**',
            'クラス表を別に持たない設計なので、すでに取り込んだデータの `p` と同じ値を `id` に',
            '与えると、その行がそのクラスとして扱われます (例: 顔検出で投入済みの `p: "face"`)。',
            'その代わり、**クラスを定義したプロジェクトでは `p` を個体識別（誰の花押か）には',
            '使えません** — 1 つの欄を分類と識別で共有できないためです。',
            '',
            '`fields` で**史料ごと・画像ごと・1 字ごとに入れる項目**を決められます (migrations/0018,',
            'docs/FIELD_DEFINITIONS.md)。**値はここに持ちません。** 史料・画像の値は資料情報',
            '(`PUT /sources/{id}/metadata` / `PUT /canvases/{id}/metadata`) の同じ項目名 (`label`) に入ります。',
            '定義を消しても値は消えません。`null` か項目 0 個で未設定に戻ります。',
          ].join('\n'),
          requestBody: {
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    title: { type: 'string' },
                    description: { type: 'string' },
                    visibility: { type: 'string', enum: ['private', 'public'] },
                    attribution: { type: 'string' },
                    license: { type: 'string' },
                    guidelines: { type: 'string', maxLength: 20000 },
                    facets: { type: 'array', items: { type: 'string' }, description: '史料一覧の絞り込み項目 (migrations/0014)' },
                    objectLabel: { $ref: '#/components/schemas/LocalizedTextOrNull' },
                    personLabel: { $ref: '#/components/schemas/LocalizedTextOrNull' },
                    personPlaceholder: { $ref: '#/components/schemas/LocalizedTextOrNull' },
                    rejectReasons: {
                      oneOf: [
                        { type: 'array', minItems: 1, maxItems: 10, items: { $ref: '#/components/schemas/LocalizedText' } },
                        { type: 'null' },
                      ],
                      description: '却下理由の選択肢。既定 (未設定) は「対象ではない・その他」（既存の花押プロジェクトは 0039 で「草名・影字・その他」に固定済み）。',
                    },
                    layers: { $ref: '#/components/schemas/TaskLayersOrNull' },
                    regionClasses: {
                      oneOf: [
                        {
                          type: 'array',
                          minItems: 1,
                          maxItems: 20,
                          items: { $ref: '#/components/schemas/RegionClass' },
                        },
                        { type: 'null' },
                      ],
                      description:
                        '領域の層のクラス一覧 (migrations/0016)。`null` = 未設定 = `objectLabel` 1 個ぶんの単一クラス。',
                    },
                    detectors: { $ref: '#/components/schemas/ProjectDetectorsOrNull' },
                    fields: {
                      oneOf: [
                        {
                          type: 'object',
                          properties: {
                            source: { type: 'array', maxItems: 50, items: { $ref: '#/components/schemas/FieldDef' } },
                            canvas: { type: 'array', maxItems: 50, items: { $ref: '#/components/schemas/FieldDef' } },
                            char: { type: 'array', maxItems: 50, items: { $ref: '#/components/schemas/FieldDef' } },
                            region: { type: 'array', maxItems: 50, items: { $ref: '#/components/schemas/FieldDef' } },
                          },
                          additionalProperties: false,
                        },
                        { type: 'null' },
                      ],
                      description:
                        '項目定義 (migrations/0018)。段は 史料 `source` / 画像 `canvas` / 1 字 `char` / 1 領域 `region`。' +
                        '同じ段の中で label は重複できません。値の入れ物は、字が `chars.attrs`、領域が `kaos.attrs` (migrations/0026)。',
                    },
                    exportProfiles: {
                      oneOf: [
                        { type: 'array', maxItems: 20, items: { $ref: '#/components/schemas/ExportProfile' } },
                        { type: 'null' },
                      ],
                      description:
                        '書き出しの形式 (migrations/0026)。**全体を置き換える**。`null` か空の配列で未設定に戻る。' +
                        '`/export/rows` で `profile=<id>` として使い、画面の書き出しでも選べる。',
                    },
                  },
                },
              },
            },
          },
          responses: { '200': { description: 'OK' } },
        },
        delete: { tags: ['projects'], summary: 'プロジェクトを削除 (owner のみ)', responses: { '200': { description: 'OK' } } },
      },
      '/api/v1/projects/{id}/sources': {
        parameters: [{ $ref: '#/components/parameters/Id' }],
        get: { tags: ['projects'], summary: '史料の一覧', responses: { '200': { description: 'OK' } } },
        post: {
          tags: ['projects'],
          summary: '史料を作る',
          description: '`reuse: true` なら同名があれば再利用する (再インポートで史料が増殖しないように)。',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['title'],
                  properties: {
                    title: { type: 'string' },
                    reuse: { type: 'boolean' },
                    sourceUrl: { type: 'string', nullable: true },
                    sourceType: { type: 'string', enum: ['iiif', 'urls', 'import'] },
                    importedFrom: { type: 'string', nullable: true },
                  },
                },
              },
            },
          },
          responses: { '201': { description: '作成' } },
        },
      },
      '/api/v1/projects/{id}/canvases': {
        parameters: [{ $ref: '#/components/parameters/Id' }],
        get: {
          tags: ['canvases'],
          summary: '史料に属するコマの一覧',
          parameters: [{ name: 'sourceId', in: 'query', required: true, schema: { type: 'string' } }],
          responses: { '200': { description: 'OK' } },
        },
        post: {
          tags: ['canvases'],
          summary: 'コマを一括登録 (最大 500 件)',
          description:
            '史料の中で (iiifCanvasId、無ければ imageUrl) が同じコマは既存として更新するので冪等。注記は壊さない。',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['sourceId', 'canvases'],
                  properties: {
                    sourceId: { type: 'string' },
                    canvases: {
                      type: 'array',
                      items: {
                        type: 'object',
                        required: ['imageUrl', 'width', 'height'],
                        properties: {
                          imageUrl: { type: 'string', format: 'uri' },
                          width: { type: 'integer', description: '原寸ピクセル。必須' },
                          height: { type: 'integer', description: '原寸ピクセル。必須' },
                          label: { type: 'string' },
                          sortOrder: { type: 'integer' },
                          iiifCanvasId: { type: 'string', nullable: true },
                          iiifWidth: {
                            type: 'integer',
                            nullable: true,
                            description: 'IIIF 配信の原寸の幅 (info.json)。width と違うとき、IIIF の領域指定は iiifWidth / width 倍で換算される',
                          },
                          iiifHeight: { type: 'integer', nullable: true, description: 'IIIF 配信の原寸の高さ (info.json)' },
                          thumbUrl: { type: 'string', nullable: true },
                          sha256: { type: 'string', nullable: true, description: '画像の差し替え検知用' },
                        },
                      },
                    },
                  },
                },
                example: {
                  sourceId: '<source id>',
                  canvases: [
                    {
                      label: '1',
                      imageUrl: 'https://example.ac.jp/files/original/xxxx.jpg',
                      width: 4000,
                      height: 3000,
                    },
                  ],
                },
              },
            },
          },
          responses: {
            '201': {
              description: '登録結果',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      created: { type: 'integer' },
                      updated: { type: 'integer' },
                      ids: { type: 'array', items: { type: 'string' } },
                    },
                  },
                },
              },
            },
          },
        },
      },
      '/api/v1/projects/{id}/canvas-status': {
        parameters: [{ $ref: '#/components/parameters/Id' }],
        post: {
          tags: ['canvases'],
          summary: 'コマの段階をまとめて動かす',
          description:
            '機械が付けた数百コマを一括で `needs_review` 等に進める用。`from` を省くと `to` 以外の' +
            'すべてが動くので、対象を絞る場合は指定を勧める。**`approved` へはまとめて動かせない** ' +
            '(承認は 1 枚ずつレビュアが中身を見て押す)。承認済みを動かせるのは reviewer 以上。',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['to'],
                  properties: {
                    to: {
                      type: 'string',
                      enum: ['untouched', 'in_progress', 'needs_review'],
                      description: '`approved` は不可 (400)。承認は個別に PATCH /canvases/{id} で行う',
                    },
                    from: {
                      type: 'string',
                      enum: ['untouched', 'in_progress', 'needs_review', 'approved'],
                      description: '省略時は to 以外の全段階が対象になる',
                    },
                    sourceId: { type: 'string', description: '省略時はプロジェクト全体が対象' },
                  },
                },
                example: { to: 'needs_review', from: 'untouched' },
              },
            },
          },
          responses: {
            '200': {
              description: '変更件数',
              content: {
                'application/json': {
                  schema: { type: 'object', properties: { changed: { type: 'integer' } } },
                },
              },
            },
          },
        },
      },
      '/api/v1/projects/{id}/search': {
        parameters: [{ $ref: '#/components/parameters/Id' }],
        get: {
          tags: ['search'],
          summary: '字形検索 / 語句検索 / 花押検索 / 一覧',
          description:
            '`q` の長さで振り分ける。1 文字ならその字の**字形**をプロジェクト全体から集め、' +
            '2 文字以上なら**語句**が出るコマを前後の文脈付きで返す。`q` を省略すると一覧 ' +
            '(kind=char なら字種、kind=kao なら人物)。既定では `rejected` を返さない。',
          parameters: [
            {
              name: 'q',
              in: 'query',
              schema: { type: 'string' },
              description: '1 文字 = 字形検索 / 2 文字以上 = 語句検索 / kind=kao では属性欄の値',
            },
            {
              name: 'kind',
              in: 'query',
              schema: { type: 'string', enum: ['char', 'kao'], default: 'char' },
            },
            {
              name: 'provenance',
              in: 'query',
              schema: {
                type: 'string',
                enum: ['verified', 'auto', 'imported', 'fixed', 'rejected'],
              },
              description: 'verified = 人が確認したもの (fixed) だけ',
            },
            {
              name: 'approved',
              in: 'query',
              schema: { type: 'string', enum: ['1'] },
              description:
                '承認済みのコマ (status = approved) だけ。`export?approved=1` と同じ基準。' +
                'provenance=verified (注記 1 件を人が直した) とは別の軸',
            },
            { name: 'source', in: 'query', schema: { type: 'string' }, description: '史料 id で絞る' },
            { name: 'limit', in: 'query', schema: { type: 'integer', default: 200, maximum: 500 } },
            {
              name: 'text',
              in: 'query',
              schema: { type: 'string' },
              deprecated: true,
              description: '`q` の旧名。互換のため受け続ける',
            },
          ],
          responses: { '200': { description: 'OK' } },
        },
      },
      '/api/v1/projects/{id}/export': {
        parameters: [{ $ref: '#/components/parameters/Id' }],
        get: {
          tags: ['search'],
          summary: '注記の書き出し (コマ単位。カーソルでページング)',
          description:
            'コマごとに、画像の情報と、字 (`chars`) と領域 (`kaos`。花押など) の注記を返す。' +
            '学習データにも、他のシステムへの取り込みにも使える。viewer 以上。\n\n' +
            '既定は人手検証済み (fixed / rejected) のみ。`all=1` で未検証も含む。' +
            'rejected は却下理由付きで返る = ハードネガティブ。' +
            '文字は `at` (モデルが出した読み) / `ab` (モデルが出した矩形。人が動かした時だけ) を' +
            '`t` / `b` と並べて返す = **モデルの出力と正解の対**。対が無い行では省かれる。' +
            '領域も同じで `ap` (モデルが出した属性欄の値・クラス) / `ab` を `p` / `b` と並べて返す。' +
            '却下 (草名・影字など) の行でも対は落とさない — なぜ間違えたかが追える。\n\n' +
            '**座標 `b` は `[x1, y1, x2, y2]`、単位は元の画像の画素 (原寸) の整数。** 原点は左上、x は右向き、y は下向き。\n\n' +
            '`nextAfter` が null になるまで、返された値を `after` に渡して続ける。コマはコマ ID の順に返り、' +
            '史料の並びや画像の並びとは一致しない (その順が要る時は `meta=1` を付けて受け取る側で並べ直す)。\n\n' +
            '列を決めた表 (Excel など) の行が欲しい時は `/export/rows` を使う。',
          parameters: [
            { name: 'after', in: 'query', schema: { type: 'string' }, description: '前ページ末尾の canvasId' },
            { name: 'limit', in: 'query', schema: { type: 'integer', default: 50, maximum: 200 } },
            { name: 'all', in: 'query', schema: { type: 'string', enum: ['1'] } },
            {
              name: 'approved',
              in: 'query',
              schema: { type: 'string', enum: ['1'] },
              description:
                'レビュアが承認したコマだけに絞る。fixed は「誰か 1 人が触った」でしかないので、' +
                '学習に使う取り出しはこちらを使う。',
            },
            {
              name: 'meta',
              in: 'query',
              schema: { type: 'string', enum: ['1'] },
              description:
                'コマの資料情報 (`sourceId` / `sortOrder` / `metadata` / `links`) と、そのページに出てくる史料の資料情報 ' +
                '(`sources`: 史料 ID → `title` / `sortOrder` / `metadata` / `links`) も返す。' +
                '`sortOrder` は史料の中での画像の並び (コマ) と、プロジェクトの史料の並び (史料)。',
            },
          ],
          responses: {
            '200': {
              description: 'OK',
              content: { 'application/json': { schema: { $ref: '#/components/schemas/ExportPage' } } },
            },
          },
        },
      },
      '/api/v1/projects/{id}/export/rows': {
        parameters: [{ $ref: '#/components/parameters/Id' }],
        get: {
          tags: ['search'],
          summary: '書き出しの形式に沿った表の行 (カーソルでページング)',
          description:
            'プロジェクトに設定した書き出しの形式 (`exportProfiles`) の `profile` で、列に沿った行を JSON で返す。' +
            '権限と絞り込み (`all` / `approved`) は `/export` と同じ。\n\n' +
            '**行の順はカーソル順**: コマ ID の順で、コマの中は字なら読み順、領域なら保存の順。' +
            '史料の並び・画像の並びとは一致しない。その順が要る時は `/export?meta=1` を取って並べ直す。\n\n' +
            '`nextAfter` が null になるまで、返された値を `after` に渡して続ける。行が 0 件のページもありうる。' +
            '`header` は全ページで同じ。数値は座標・幅・高さ・スコア・読み順などだけで、ほかは文字列。\n\n' +
            '音読み・訓読み・大漢和コードの列は、Unihan に基づく表から求める (親字が 1 字のときだけ)。',
          parameters: [
            { name: 'profile', in: 'query', required: true, schema: { type: 'string' }, description: '形式の id' },
            { name: 'after', in: 'query', schema: { type: 'string' }, description: '前ページ末尾の canvasId' },
            { name: 'limit', in: 'query', schema: { type: 'integer', default: 50, maximum: 200 }, description: 'コマの数' },
            { name: 'all', in: 'query', schema: { type: 'string', enum: ['1'] } },
            { name: 'approved', in: 'query', schema: { type: 'string', enum: ['1'] } },
          ],
          responses: {
            '200': {
              description: 'OK',
              content: { 'application/json': { schema: { $ref: '#/components/schemas/ExportRowsPage' } } },
            },
            '400': { description: 'profile が無い' },
            '404': { description: '形式が見つからない' },
          },
        },
      },
      '/api/v1/projects/{id}/export-profiles/{profileId}/pages': {
        parameters: [
          { $ref: '#/components/parameters/Id' },
          { name: 'profileId', in: 'path', required: true, schema: { type: 'string' }, description: '書き出しの形式の id' },
        ],
        get: {
          tags: ['search'],
          summary: '書き出しの形式の行を、コマ（ページ）単位で取り出す (JSON:API ＋ カーソル。差分の取り込み向け)',
          description:
            '他のシステムが、形式 (`exportProfiles`) の行を全件も差分も同じ形で取り込むための口。' +
            '[JSON:API 1.1](https://jsonapi.org/format/1.1/) と' +
            ' [Cursor Pagination プロファイル](https://jsonapi.org/profiles/ethanresnick/cursor-pagination/) に沿う。viewer 以上。\n\n' +
            '**リソースは 1 コマ (`type: "pages"`)**。`attributes.rows` に、そのコマの今の行を全部入れて返す' +
            ' (`/export/rows` と同じ行。人が確認した注記だけ)。' +
            '受け取る側の規則は 1 つ:「返ってきたコマごとに、保存していたそのコマの行を `rows` で置き換える」。\n\n' +
            '削除したコマは `rows: []` と `meta.deleted: true` (`attributes` は `rows` と `updatedAt` だけ)。' +
            '`filter[approved]=true` で承認されていないコマは `rows: []` と `meta.withheld: true`。' +
            '確認済みの注記が無いコマも `rows: []` (印なし)。どれも同じ規則で、保存していた行が消える。\n\n' +
            '並びは更新の古い順 (同時刻はコマ ID 順)。各リソースの `meta.page.cursor` を `page[after]` に渡すと続きが取れる。' +
            '`links.next` が null になったら、そこまでで追いついている。' +
            '全件を取るには `filter[updatedSince]` を付けずに最後まで辿る。差分だけ欲しいときは、' +
            '前回の最後のカーソルから続けるか、前回の取得を始めた時刻より少し前を `filter[updatedSince]` に渡す。\n\n' +
            '史料やコマの資料情報を直したときも、そのコマ (史料ならその史料のコマ全部) の更新時刻が進む。' +
            '**限界**: 書き出しの形式そのものの変更はコマの更新時刻を進めない。' +
            '形式を変えたら全件を取り直す。\n\n' +
            'エラーは、認証の 401 も含めてすべて JSON:API の形 (`errors`)。外のシステムの取り込みには、この入口を使う (ほかの入口はこのアプリ独自の形)。',
          parameters: [
            { name: 'page[size]', in: 'query', schema: { type: 'integer', default: 50, minimum: 1, maximum: 200 }, description: '1 ページのコマ数。200 を超えると 400 (プロファイルの max-size-exceeded。`meta.page.maxSize` に上限)' },
            { name: 'page[after]', in: 'query', schema: { type: 'string' }, description: '前のコマの `meta.page.cursor`。中身は意味を持たない文字列として、そのまま渡す' },
            { name: 'filter[updatedSince]', in: 'query', schema: { type: 'string', format: 'date-time' }, description: 'ISO 8601。この時刻以降 (含む) に更新・削除されたコマだけ' },
            { name: 'filter[approved]', in: 'query', schema: { type: 'string', enum: ['true', 'false'], default: 'false' }, description: 'true のとき、承認されていないコマは行を出さず `meta.withheld` を付ける' },
            { name: 'sort', in: 'query', schema: { type: 'string', enum: ['updatedAt'], default: 'updatedAt' }, description: '指定できるのは updatedAt だけ。ほかは 400' },
          ],
          responses: {
            '200': {
              description: 'OK (Content-Type: application/vnd.api+json; profile="https://jsonapi.org/profiles/ethanresnick/cursor-pagination/")',
              content: { 'application/vnd.api+json': { schema: { $ref: '#/components/schemas/ExportPagesDocument' } } },
            },
            '400': { description: '未対応の query (page[before]・未知の filter・sort など)、page[size] が上限超過、日時・カーソルが不正' },
            '404': { description: '形式が見つからない、または権限がない' },
          },
        },
      },
      '/api/v1/projects/{id}/activity': {
        parameters: [{ $ref: '#/components/parameters/Id' }],
        get: {
          tags: ['review'],
          summary: 'プロジェクトの編集履歴 / 貢献集計',
          description:
            '既定は履歴を新しい順にカーソルページング。`summary=1` で人ごとの貢献' +
            '(修正 / 却下 / レビュー) を返す。**却下は修正と同じだけ重い** — ' +
            'ハードネガティブは学習データの片翼なので、無報酬にすると誰も作らなくなる。' +
            '公開プロジェクトのメンバー外の人には `userName` を空で返す。',
          parameters: [
            { name: 'limit', in: 'query', schema: { type: 'integer', default: 50, maximum: 200 } },
            { name: 'before', in: 'query', schema: { type: 'integer' }, description: '前ページ末尾の activity id' },
            { name: 'summary', in: 'query', schema: { type: 'string', enum: ['1'] } },
            { name: 'since', in: 'query', schema: { type: 'string', format: 'date-time' }, description: 'summary=1 の時の集計開始' },
          ],
          responses: { '200': { description: 'OK' } },
        },
      },
      '/api/v1/projects/{id}/views': {
        parameters: [{ $ref: '#/components/parameters/Id' }],
        get: {
          tags: ['review'],
          summary: '誰がどのコマを見たか',
          description:
            'コマと人の組ごとに 1 行 (初めて見た時刻・最後に見た時刻・開いた回数)。reviewer 以上だけ。' +
            '記録を始める前の閲覧は残っていないので、行が無いことは「見ていない」の証明にはならない。',
          parameters: [
            { name: 'limit', in: 'query', schema: { type: 'integer', default: 500, maximum: 1000 } },
            { name: 'offset', in: 'query', schema: { type: 'integer', default: 0 } },
          ],
          responses: { '200': { description: 'OK' }, '404': { description: 'reviewer 未満 (存在も知らせない)' } },
        },
      },
      '/api/v1/projects/{id}/review-queue': {
        parameters: [{ $ref: '#/components/parameters/Id' }],
        get: {
          tags: ['review'],
          summary: '承認待ちのコマ (レビュアの作業待ち行列)',
          description:
            '`status = needs_review` のコマを返す。既定は**古い申告から順**で、直近の更新順ではなく、' +
            '待たせている順。読めるのは viewer 以上 — 申告した本人が「まだ処理されていない」' +
            'ことを確かめられないと、同じコマを二重に申告することになる。\n\n' +
            '`order=confidence` で**怪しい順** (閾値以下の未確認注記が多いコマから)。' +
            '各コマに `lowConfidence` (件数) と `minScore` (未確認注記の最低スコア) が付く。\n\n' +
            '**自信度は順番にしか使わない。** 花押 419 件の実測で、信頼度 0.9 以上でも 8.1% は' +
            '誤検出、0.3–0.5 帯は 54.8% とほぼコイントスだった。草名・影字のような系統的な誤りは' +
            '高信頼度のまま誤るので、自信度では弾けない。閾値で自動承認・自動却下をしてはいけない。',
          parameters: [
            { name: 'limit', in: 'query', schema: { type: 'integer', default: 50, maximum: 200 } },
            {
              name: 'order',
              in: 'query',
              schema: { type: 'string', enum: ['updated_at', 'confidence'], default: 'updated_at' },
              description:
                'updated_at = 古い申告から (既定、現状維持) / confidence = 怪しい順' +
                '(低信頼の未確認注記が多い順 → 最低スコアの低い順 → 古い申告から)',
            },
            {
              name: 'threshold',
              in: 'query',
              schema: { type: 'number', default: 0.5, minimum: 0, maximum: 1 },
              description:
                '「低い」とみなす目盛り。**判定の境界ではない** — 動かしても順位はほとんど' +
                '変わらない (使っているのは単調性だけで、較正は仮定していない)。範囲外は既定に戻す',
            },
          ],
          responses: { '200': { description: 'OK' } },
        },
      },
      '/api/v1/projects/{id}/low-confidence': {
        parameters: [{ $ref: '#/components/parameters/Id' }],
        get: {
          tags: ['review'],
          summary: '自信度の低い注記 (低い順)',
          description:
            '文字は `min(det_score, rec_score)`、花押は `det_score` の**昇順**で返す。' +
            '用途は「このコマの中で怪しい文字だけ順に見る」。\n\n' +
            '**人が結論を出した注記 (fixed / rejected) は返さない。** 却下しても det_score は' +
            '低いままなので、混ぜると片付けたはずの誤検出が永久に先頭へ居座る。\n\n' +
            '返すのは「先に見た方がよい順」であって「間違っているもの」ではない。' +
            '`max_score` は目盛りであって決定境界ではない (docs/CONFIDENCE.md)。',
          parameters: [
            { name: 'canvas', in: 'query', schema: { type: 'string' }, description: 'コマ id で絞る' },
            { name: 'source', in: 'query', schema: { type: 'string' }, description: '史料 id で絞る' },
            {
              name: 'max_score',
              in: 'query',
              schema: { type: 'number', default: 0.5, minimum: 0, maximum: 1 },
              description: 'これ**以下**を返す。範囲外は既定に戻す',
            },
            { name: 'limit', in: 'query', schema: { type: 'integer', default: 200, maximum: 500 } },
          ],
          responses: {
            '200': {
              description: 'OK',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      maxScore: { type: 'number' },
                      chars: {
                        type: 'array',
                        items: {
                          type: 'object',
                          properties: {
                            charId: { type: 'string' },
                            canvasId: { type: 'string' },
                            b: bbox,
                            text: { type: 'string' },
                            score: { type: 'number', description: 'min(detScore, recScore)' },
                            detScore: { type: 'number' },
                            recScore: { type: 'number', nullable: true },
                            provenance,
                          },
                        },
                      },
                      kaos: {
                        type: 'array',
                        items: {
                          type: 'object',
                          properties: {
                            kaoId: { type: 'string' },
                            canvasId: { type: 'string' },
                            b: bbox,
                            person: { type: 'string' },
                            score: { type: 'number', description: 'detScore と同じ' },
                            detScore: { type: 'number' },
                            provenance,
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
      '/api/v1/projects/{id}/help': {
        parameters: [{ $ref: '#/components/parameters/Id' }],
        get: {
          tags: ['review'],
          summary: '未解決の添削希望',
          description:
            '`needs_review` はコマ単位の申告だが、こちらは**もっと細かい粒度**の' +
            '「ここを見てほしい」。1 文字だけ分からない時にコマ全体を確認待ちにしなくて済む。' +
            '古い順 = 待たせている順。' +
            '公開プロジェクトのメンバー外の人には `userName` を空で返す。',
          parameters: [
            { name: 'limit', in: 'query', schema: { type: 'integer', default: 50, maximum: 200 } },
          ],
          responses: { '200': { description: 'OK' } },
        },
      },
      '/api/v1/projects/{id}/holds': {
        parameters: [{ $ref: '#/components/parameters/Id' }],
        get: {
          tags: ['review'],
          summary: 'Past holds with replies and resolution',
          description:
            'Holds (comments with `asksHelp`) including resolved ones, each with its `replies` (oldest first), ' +
            '`resolution` note, the row\'s current text (`rowText`) and 1-based `rowNumber` on the page. ' +
            '`rowText` / `rowNumber` are null when the row has been deleted. ' +
            '`lastActivityAt` is the newest of the hold, its latest reply and its resolution. ' +
            'Ordered by source, page and row (unlike `/help`, which is open holds oldest first). ' +
            'Public projects return it to non-members with `userName` replaced by a generic label.',
          parameters: [
            {
              name: 'status',
              in: 'query',
              schema: { type: 'string', enum: ['all', 'open', 'resolved'], default: 'all' },
            },
            { name: 'limit', in: 'query', schema: { type: 'integer', default: 200, maximum: 1000 } },
          ],
          responses: { '200': { description: 'OK' }, '400': { description: 'Unknown status' } },
        },
      },
      '/api/v1/projects/{id}/holds/{holdId}': {
        parameters: [
          { $ref: '#/components/parameters/Id' },
          { name: 'holdId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        get: {
          tags: ['review'],
          summary: 'One hold with replies and resolution',
          description:
            'The same fields as an item of `/holds` (with `replies` and `lastActivityAt`), plus the row\'s box ' +
            '(`rowBox`, canvas pixels, null when the row has been deleted) and the page image ' +
            '(`imageUrl`, `imageWidth`, `imageHeight`). 404 when `holdId` is not a hold in the project ' +
            '(a reply or a plain comment). Names are hidden from non-members as in `/holds`.',
          responses: { '200': { description: 'OK' }, '404': { description: 'No such hold' } },
        },
      },
      '/api/v1/canvases/{id}/comments': {
        parameters: [{ $ref: '#/components/parameters/Id' }],
        get: {
          tags: ['review'],
          summary: 'コマのコメント',
          description: '公開プロジェクトのメンバー外の人には `userName` を空で返す。',
          responses: { '200': { description: 'OK' } },
        },
        post: {
          tags: ['review'],
          summary: 'コメントを書く',
          description:
            '`targetKind` / `targetId` で**注記を名指しできる** (「この字が読めない」を字に刺せる)。' +
            '`asksHelp: true` で添削希望になる。**書けるのは実際のメンバーだけ** — ' +
            '公開プロジェクトは未ログインでも読めるが、読めることと書けることは別。',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['body'],
                  properties: {
                    body: { type: 'string', maxLength: 4000 },
                    targetKind: { type: 'string', enum: ['char', 'kao'], nullable: true },
                    targetId: { type: 'string', nullable: true },
                    asksHelp: { type: 'boolean' },
                    parentId: {
                      type: 'string',
                      nullable: true,
                      description:
                        '返信先の保留 (同じコマの親コメント)。返信は保留の targetKind / targetId を引き継ぎ、asksHelp は常に false。' +
                        '返信への返信と、別のコマの親は 400。',
                    },
                  },
                },
              },
            },
          },
          responses: { '201': { description: '作成' } },
        },
      },
      '/api/v1/comments/{id}': {
        parameters: [{ $ref: '#/components/parameters/Id' }],
        patch: {
          tags: ['review'],
          summary: '解決 / 未解決を切り替える',
          description:
            '**削除ではない。** やり取りは後から読む文脈になるので閉じるだけ。' +
            '本人とレビュア以上が開け閉めできる (答えた人が閉じられないと行列が片付かない)。' +
            '`resolved: true` と一緒に `resolution` (どう決めたか、500 文字まで) を渡せる。開き直すと消える。' +
            '返信は解決できない (400)。',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['resolved'],
                  properties: {
                    resolved: { type: 'boolean' },
                    resolution: { type: 'string', maxLength: 500 },
                  },
                },
              },
            },
          },
          responses: { '200': { description: 'OK' } },
        },
        delete: {
          tags: ['review'],
          summary: 'コメントを削除 (本人と owner のみ)',
          description:
            '保留を消すと返信も消える。他の人の返信が付いた保留は owner だけが消せる (409)。',
          responses: { '200': { description: 'OK' }, '409': { description: '他の人の返信が付いている' } },
        },
      },
      '/api/v1/comments/{id}/read': {
        parameters: [{ $ref: '#/components/parameters/Id' }],
        post: {
          tags: ['review'],
          summary: '保留のやり取りを既読にする',
          description: '自分の既読位置を「いま」に進める。親の保留だけが対象 (返信は 400)。',
          responses: { '200': { description: 'OK' } },
        },
      },
      '/api/v1/canvases/{id}/marks': {
        parameters: [{ $ref: '#/components/parameters/Id' }],
        get: { tags: ['review'], summary: '印 (手本 / 追認)の数 (自分が押したかも返る)', responses: { '200': { description: 'OK' } } },
        post: {
          tags: ['review'],
          summary: '印 (手本 / 追認)を押す / 外す (トグル)',
          description:
            '**点にはならない。表示だけ。** 点にすると相互に押し合う談合が発生し、' +
            'ランキングが機能しなくなる。1 人 1 回は DB の主キーで保証している。',
          responses: { '200': { description: 'OK' } },
        },
      },
      '/api/v1/projects/{id}/notifications': {
        parameters: [{ $ref: '#/components/parameters/Id' }],
        get: {
          tags: ['review'],
          summary: 'あなた宛の動きと未読数',
          description:
            '**通知は行として持たない。** activity と comments から導く。対象は' +
            '**自分が関わったコマ** (編集した / コメントした) への、他の人の動きだけ。' +
            'プロジェクトの全履歴まで流すと通知の意味が消えるため。',
          parameters: [
            { name: 'limit', in: 'query', schema: { type: 'integer', default: 30, maximum: 100 } },
          ],
          responses: { '200': { description: 'OK' } },
        },
        post: {
          tags: ['review'],
          summary: '既読位置を進める',
          description: '既読は「どこまで読んだか」の時刻 1 つ。個別の既読は持たない。',
          responses: { '200': { description: 'OK' } },
        },
      },
      '/api/v1/projects/{id}/members': {
        parameters: [{ $ref: '#/components/parameters/Id' }],
        get: {
          tags: ['projects'],
          summary: 'メンバーと招待の一覧',
          description: 'メンバーでない利用者には空の配列を返す (公開プロジェクトでも)。',
          responses: { '200': { description: 'OK' } },
        },
        post: {
          tags: ['projects'],
          summary: 'メールで招待 / 権限変更 (owner のみ)',
          description: '相手が未ログインでも招待できる。次にログインした時点でメンバーになる。',
          responses: { '200': { description: 'OK' }, '201': { description: '招待' } },
        },
        delete: {
          tags: ['projects'],
          summary: 'メンバーを外す / 招待を取り消す',
          description: 'owner は誰でも外せる。owner 以外のメンバーは、自分の userId を渡して自分だけ抜けられる。',
          responses: { '200': { description: 'OK' } },
        },
      },
      '/api/v1/canvases/{id}': {
        parameters: [{ $ref: '#/components/parameters/Id' }],
        get: { tags: ['canvases'], summary: 'コマ 1 件と注記一式', responses: { '200': { description: 'OK' } } },
        patch: {
          tags: ['review'],
          summary: '校訂の段階を動かす (申告 / 承認 / 差し戻し)',
          description:
            'untouched → in_progress → needs_review → approved。' +
            '**`approved` を立てられるのは reviewer 以上だけ**で、editor ができるのは ' +
            '`needs_review` (確認の依頼) まで。承認済みからの差し戻しも reviewer 以上に限る。' +
            '差し戻しは `reason` を付けられ、activity に残る。',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['status'],
                  properties: {
                    status: {
                      type: 'string',
                      enum: ['untouched', 'in_progress', 'needs_review', 'approved'],
                    },
                    reason: { type: 'string', description: '差し戻しの理由 (任意)' },
                  },
                },
              },
            },
          },
          responses: { '200': { description: 'OK' }, '403': { description: '権限不足' } },
        },
        delete: { tags: ['canvases'], summary: 'コマを削除', responses: { '200': { description: 'OK' } } },
      },
      '/api/v1/canvases/{id}/snapshots': {
        parameters: [{ $ref: '#/components/parameters/Id' }],
        get: {
          tags: ['review'],
          summary: '戻せる地点 (控え) の一覧',
          description:
            '控えは**再推論・一括投入の直前に自動で取られる**。元が空のコマでも取られる' +
            '（戻すと取り込み・推論の前の空の状態になる）。注記が多すぎる場合は取られないので、' +
            '**一覧が空 = 戻せない**。部分的な控えは復元時に残りを消すため、' +
            '中途半端に取るくらいなら取らない方針。\n\n' +
            '**1 コマにつき新しい 5 枚だけ残る**（控えを取るたびに古いものを刈る）。' +
            '日数では刈らない — 長く触っていないコマの控えは 1 枚きりで、' +
            'それが唯一の戻り先だから。',
          parameters: [{ name: 'limit', in: 'query', schema: { type: 'integer', default: 10, maximum: 50 } }],
          responses: { '200': { description: 'OK' } },
        },
      },
      '/api/v1/canvases/{id}/snapshots/{snapshotId}': {
        parameters: [
          { $ref: '#/components/parameters/Id' },
          { name: 'snapshotId', in: 'path', required: true, schema: { type: 'string' } },
        ],
        post: {
          tags: ['review'],
          summary: 'その地点に戻す (再推論・一括投入の取り消し)',
          description:
            '**現在の注記は provenance を問わずすべて置き換わる。** その時点に戻すのが目的なので、' +
            'fixed を残すと控えの中の fixed と二重になる。\n\n' +
            '戻す直前にもう 1 枚控えを取り、その id を `undoSnapshotId` で返すので、' +
            '**取り消しの取り消し**ができる。承認済みのコマを戻せるのは reviewer 以上。',
          requestBody: {
            required: false,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    revision: {
                      type: 'integer',
                      description:
                        '開いていた画面が見ていたコマの版。**食い違えば 409。** ' +
                        '復元は注記を丸ごと入れ替えるので、送らないと他の人がその間に直した分を ' +
                        '黙って消すことになる。省略すると検査しない (既存の呼び出しを壊さないため)。',
                    },
                  },
                },
              },
            },
          },
          responses: {
            '200': { description: 'OK' },
            '403': { description: '承認済みのコマを editor が戻そうとした' },
            '404': { description: '控えが無い / このコマの控えではない' },
            '409': { description: '他の人がこのコマを更新している (revision が食い違う)' },
          },
        },
      },
      '/api/v1/canvases/{id}/activity': {
        parameters: [{ $ref: '#/components/parameters/Id' }],
        get: {
          tags: ['review'],
          summary: 'そのコマの編集履歴',
          description:
            '`before` / `after` に前後の値が入るので、bbox 付きの差分が出せる。' +
            '追記のみなので id の降順がそのまま時系列の逆順。' +
            '公開プロジェクトのメンバー外の人には `userName` を空で返す。',
          parameters: [
            { name: 'limit', in: 'query', schema: { type: 'integer', default: 50, maximum: 200 } },
            { name: 'before', in: 'query', schema: { type: 'integer' } },
          ],
          responses: { '200': { description: 'OK' } },
        },
      },
      '/api/v1/canvases/{id}/view': {
        parameters: [{ $ref: '#/components/parameters/Id' }],
        post: {
          tags: ['review'],
          summary: 'そのコマを見たことを記録する',
          description:
            '編集画面が、画像を数秒表示したあとに 1 回送る。直す所が無かったコマも「見た」と分かるようにするため。' +
            'editor 以上のログイン中の人だけ。API キーでは送れない。',
          responses: { '200': { description: 'OK' }, '403': { description: 'API キーで送った' }, '404': { description: 'editor 未満 (存在も知らせない)' } },
        },
      },
      '/api/v1/canvases/{id}/annotations': {
        parameters: [{ $ref: '#/components/parameters/Id' }],
        get: { tags: ['annotations'], summary: 'そのコマの文字・花押', responses: { '200': { description: 'OK' } } },
        put: {
          tags: ['annotations'],
          summary: '注記を一括投入',
          description:
            '**人手で検証済み (fixed / rejected) の注記は残る。** `inference` を付けるとブラウザ推論の保存として扱う。',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    chars: { type: 'array', items: { $ref: '#/components/schemas/CharInput' } },
                    kaos: { type: 'array', items: { $ref: '#/components/schemas/KaoInput' } },
                    inference: {
                      type: 'object',
                      properties: {
                        detector: { type: 'string' },
                        recognizer: { type: 'string', nullable: true },
                        method: { type: 'string' },
                      },
                    },
                  },
                },
              },
            },
          },
          responses: { '200': { description: 'OK' } },
        },
      },
      '/api/v1/canvases/{id}/revision': {
        parameters: [{ $ref: '#/components/parameters/Id' }],
        get: {
          tags: ['canvases'],
          summary: '変更検知用のリビジョン',
          description: '開いているエディタがポーリングして他の人の編集を検知する。',
          responses: { '200': { description: 'OK' } },
        },
      },
      '/api/v1/canvases/{id}/chars': {
        parameters: [{ $ref: '#/components/parameters/Id' }],
        post: {
          tags: ['annotations'],
          summary: '文字を 1 件追加',
          description: '`attrs` (1 字ごとの項目の値) を渡すと一緒に保存する。取り消しが消した字を戻す時に使う。',
          responses: { '201': { description: '作成' } },
        },
        patch: {
          tags: ['annotations'],
          summary: '複数の字の項目 (attrs) をまとめて直す',
          description:
            '`{ ids, attrs }` — `ids` の全部の字へ同じ変更を重ねる (editor 以上、`ids` は 500 件まで)。' +
            '`attrs` は `{ 項目名: 値 }` で、値が null か空ならその項目を消す。' +
            '**値が変わらない字には書かない** (D1 の書き込み行数のため)。応答の `chars` は実際に変わった字だけ。' +
            '**provenance は動かさない。** このコマの字でない ID が 1 つでもあれば 400 で、何も書かない。' +
            '項目の定義はプロジェクトの `fields.char`。',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['ids', 'attrs'],
                  properties: {
                    ids: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 500 },
                    attrs: { $ref: '#/components/schemas/CharAttrsPatch' },
                  },
                },
                example: { ids: ['c1', 'c2'], attrs: { 区分: '熟語', 語彙: '御下文', 備考: null } },
              },
            },
          },
          responses: { '200': { description: '{ chars: 変わった字 }' }, '400': { description: '形の誤り / このコマの字でない ID' } },
        },
        delete: {
          tags: ['annotations'],
          summary: '機械が付けた文字をまとめて削除',
          description:
            '自動で付いた文字 (auto / imported) だけを消す。**人手で fixed / rejected にしたものと花押は残る。** 直前に控えを取り、応答の `snapshotId` を `POST /api/v1/canvases/{id}/snapshots/{snapshotId}` に渡すと元に戻る。',
          responses: { '200': { description: '{ deleted, kept, snapshotId }' } },
        },
      },
      '/api/v1/canvases/{id}/kaos': {
        parameters: [{ $ref: '#/components/parameters/Id' }],
        post: {
          tags: ['annotations'],
          summary: '領域 (花押など) を 1 件追加',
          description: '`attrs` (領域ごとの項目の値) を渡すと一緒に保存する。取り消しが消した領域を戻す時に使う。',
          responses: { '201': { description: '作成' } },
        },
        patch: {
          tags: ['annotations'],
          summary: '複数の領域の項目 (attrs) をまとめて直す',
          description:
            '`{ ids, attrs }` — `ids` の全部の領域へ同じ変更を重ねる (editor 以上、`ids` は 500 件まで)。' +
            '`PATCH /canvases/{id}/chars` の領域版で、規則は同じ。' +
            '値が変わらない領域には書かず、応答の `kaos` は実際に変わった領域だけ。' +
            '**provenance もコマの承認も動かさない。** このコマの領域でない ID が 1 つでもあれば 400 で、何も書かない。' +
            '項目の定義はプロジェクトの `fields.region`。',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['ids', 'attrs'],
                  properties: {
                    ids: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 500 },
                    attrs: { $ref: '#/components/schemas/CharAttrsPatch' },
                  },
                },
                example: { ids: ['k1'], attrs: { 種別: '正面', 備考: null } },
              },
            },
          },
          responses: { '200': { description: '{ kaos: 変わった領域 }' }, '400': { description: '形の誤り / このコマの領域でない ID' } },
        },
        put: {
          tags: ['annotations'],
          summary: '花押検出の結果を一括反映',
          description:
            '機械が付けた花押 (auto) だけを差し替える。**人手で fixed / rejected にしたものは残る** — rejected (草名・影字) は再学習のハードネガティブなので消さない。',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['kaos'],
                  properties: {
                    kaos: {
                      type: 'array',
                      items: {
                        type: 'object',
                        required: ['b'],
                        properties: {
                          b: {
                            type: 'array',
                            items: { type: 'number' },
                            minItems: 4,
                            maxItems: 4,
                            description: '[x1, y1, x2, y2]',
                          },
                          s: { type: 'number', description: '検出スコア' },
                        },
                      },
                    },
                    detector: { type: 'string', description: '例: yolov5-kao' },
                  },
                },
              },
            },
          },
          responses: { '200': { description: 'OK' } },
        },
      },
      '/api/v1/chars/{id}': {
        parameters: [{ $ref: '#/components/parameters/Id' }],
        patch: {
          tags: ['annotations'],
          summary: '文字を修正 (読み・矩形は provenance が fixed になる)',
          description:
            '`b` (矩形) / `t` (読み) / `shownText` / `attrs` (1 字ごとの項目の値) のどれかを渡す。' +
            '`shownText` は機械の処理が取り込みの後に読みを変えた行で、確認する人に最初に見せていた読み (null で消す)。「直した」の基準になる。' +
            '**`attrs` だけ、または `shownText` だけを渡した時は provenance を動かさない** (区分を付けても読みを確かめたことにはならないため)。' +
            '`attrs` は `{ 項目名: 値 }` の変更で、値が null か空ならその項目を消す。',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    b: bbox,
                    t: { type: 'string', description: '読み' },
                    shownText: { type: ['string', 'null'], description: '確認前に見せていた読み (migration 0040)' },
                    attrs: { $ref: '#/components/schemas/CharAttrsPatch' },
                  },
                },
              },
            },
          },
          responses: { '200': { description: '{ char }' } },
        },
        delete: { tags: ['annotations'], summary: '文字を削除', responses: { '200': { description: 'OK' } } },
      },
      '/api/v1/kaos/{id}': {
        parameters: [{ $ref: '#/components/parameters/Id' }],
        patch: {
          tags: ['annotations'],
          summary: '花押を修正 / 却下',
          description:
            '`reject` に理由 ("草名" / "影字" など) を渡すと provenance が rejected になる。**削除ではない** — ハードネガティブとして残す。',
          responses: { '200': { description: 'OK' } },
        },
        delete: { tags: ['annotations'], summary: '花押を完全に削除', responses: { '200': { description: 'OK' } } },
      },
      '/api/v1/projects/{id}/metadata': {
        parameters: [{ $ref: '#/components/parameters/Id' }],
        post: {
          tags: ['metadata'],
          summary: '書誌メタデータの一括投入',
          description:
            '**登録済みの史料・コマに後から書誌を足す**口 (新しいコマは作らない)。' +
            '1 件ごとに書き込み先を `sourceId` / `sourceTitle` / `canvasId` / `iiifCanvasId` / `imageUrl` の' +
            'どれか 1 つで指す。**プロジェクトの外は解決しない。**\n\n' +
            '`mode: "merge"` (既定) は送った項目名だけ差し替え、他の項目は残す。値が空の組はその項目を消す。' +
            'リンクは URL で同一視する。`mode: "replace"` は丸ごと置き換え。\n\n' +
            '見つからない指定は `notFound` で返し、他の件は書く。**値が変わらない件は書き込まない** ' +
            '(`unchanged`) ので、同じ内容を何度流しても D1 の書き込み行数を使わない。1 回 500 件まで。',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['items'],
                  properties: {
                    mode: { type: 'string', enum: ['merge', 'replace'], default: 'merge' },
                    items: {
                      type: 'array',
                      maxItems: 500,
                      items: {
                        allOf: [
                          { $ref: '#/components/schemas/ResourceMetadata' },
                          {
                            type: 'object',
                            properties: {
                              sourceId: { type: 'string' },
                              sourceTitle: { type: 'string' },
                              canvasId: { type: 'string' },
                              iiifCanvasId: { type: 'string' },
                              imageUrl: { type: 'string' },
                            },
                          },
                        ],
                      },
                    },
                  },
                },
                example: {
                  items: [
                    { sourceTitle: '某家文書 第1函2号', metadata: [{ label: '請求番号', value: 'A-12' }] },
                    {
                      iiifCanvasId: 'https://example.ac.jp/iiif/doc1/canvas/1',
                      metadata: [{ label: '紙番号', value: '1' }],
                      links: [{ label: '元のデータベース', url: 'https://example.ac.jp/db/doc1/1' }],
                    },
                  ],
                },
              },
            },
          },
          responses: {
            '200': { description: '{ updated, unchanged, notFound: [{ index, key }] }' },
            '400': { description: '形の誤り (書き込み先の指定が 1 つでない、URL が http(s) でない、など)' },
            '404': { $ref: '#/components/responses/NotFound' },
          },
        },
      },
      '/api/v1/sources/{id}/metadata': {
        parameters: [{ $ref: '#/components/parameters/Id' }],
        get: {
          tags: ['metadata'],
          summary: '史料 1 件の書誌メタデータ',
          responses: { '200': { description: 'ResourceMetadata' }, '404': { $ref: '#/components/responses/NotFound' } },
        },
        put: {
          tags: ['metadata'],
          summary: '史料 1 件の書誌メタデータを書き換え',
          description: '`mode` は一括投入と同じ (既定 merge)。',
          requestBody: {
            required: true,
            content: { 'application/json': { schema: { $ref: '#/components/schemas/ResourceMetadata' } } },
          },
          responses: { '200': { description: '書き換え後の ResourceMetadata と updated' } },
        },
      },
      '/api/v1/sources/{id}/metadata/iiif': {
        parameters: [{ $ref: '#/components/parameters/Id' }],
        post: {
          tags: ['metadata'],
          summary: 'IIIF マニフェストの書誌を史料とコマに入れる',
          description:
            'マニフェストの `metadata` / `requiredStatement` (v2 `attribution`) を組に、' +
            '`homepage` (v2 `related`) / `seeAlso` / `rights` (v2 `license`) をリンクにして史料へ。' +
            '各キャンバスの同じ項目は、**iiif canvas id が一致するコマ**へ。\n\n' +
            'マニフェストは既定で史料の登録元 (`sourceUrl`) を読む。登録元が空なら `manifestUrl` を渡す。' +
            '既定は merge なので、人が足した項目は消えない。',
          requestBody: {
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    manifestUrl: { type: 'string', description: '省略時は史料の sourceUrl' },
                    mode: { type: 'string', enum: ['merge', 'replace'], default: 'merge' },
                  },
                },
              },
            },
          },
          responses: {
            '200': { description: '{ manifestUrl, source, canvasesInManifest, updated, unchanged, notFound }' },
            '400': { description: 'マニフェストの URL が無い・読めない' },
            '502': { description: 'マニフェストの取得に失敗' },
          },
        },
      },
      '/api/v1/canvases/{id}/metadata': {
        parameters: [{ $ref: '#/components/parameters/Id' }],
        get: {
          tags: ['metadata'],
          summary: 'コマ 1 件の書誌メタデータ',
          responses: { '200': { description: 'ResourceMetadata' }, '404': { $ref: '#/components/responses/NotFound' } },
        },
        put: {
          tags: ['metadata'],
          summary: 'コマ 1 件の書誌メタデータを書き換え',
          description: '`mode` は一括投入と同じ (既定 merge)。注記の版 (revision) は進めない。',
          requestBody: {
            required: true,
            content: { 'application/json': { schema: { $ref: '#/components/schemas/ResourceMetadata' } } },
          },
          responses: { '200': { description: '書き換え後の ResourceMetadata と updated' } },
        },
      },
      '/api/v1/me': {
        get: {
          tags: ['keys'],
          summary: '自分のアカウント (画面の /account と同じ中身)',
          description: [
            '`{ user: { id, name, email, picture, isAdmin, createdAt }, keys: [...] }` を返します。',
            '`keys` は `GET /api/v1/keys` と同じ (平文は含まない)。',
            'API キーで叩くと、そのキーが誰のものかを確かめられます。',
          ].join('\n'),
          responses: { '200': { description: 'OK' }, '401': { $ref: '#/components/responses/Unauthorized' } },
        },
      },
      '/api/v1/home': {
        get: {
          tags: ['projects'],
          summary: 'トップページの中身 (お知らせ・公開プロジェクト)。未ログインでも読める',
          description: [
            '`{ user, news, publicProjects }` を返します。',
            '`user` はログインしていれば `{ id, name }`、未ログインなら `null`。',
            '`news` は新しい順に 3 件。各件に `ja` と `en` の両方が入ります。',
            '`publicProjects` は公開プロジェクトの一覧 (コマ数 `nCanvases` 付き)。',
          ].join('\n'),
          security: [{}, { ApiKeyAuth: [] }],
          responses: { '200': { description: 'OK' }, '401': { description: '付けた API キーが無効' } },
        },
      },
      '/api/v1/keys': {
        get: { tags: ['keys'], summary: '自分の API キー一覧 (平文は返らない)', responses: { '200': { description: 'OK' } } },
        post: {
          tags: ['keys'],
          summary: 'API キーを発行',
          description:
            '**平文はこの応答でしか見られない。** 発行はセッション (画面からのログイン) でのみ可能で、API キーからは発行できない。',
          responses: { '201': { description: '発行' }, '403': { description: 'API キーからは発行できない' } },
        },
        delete: { tags: ['keys'], summary: 'API キーを失効', responses: { '200': { description: 'OK' } } },
      },
      '/api/v1/canvases/{id}/text': {
        parameters: [{ $ref: '#/components/parameters/Id' }],
        get: {
          tags: ['text'],
          summary: 'コマ 1 枚の翻刻テキスト',
          description:
            '**文字 (chars) の側が正で、翻刻テキストはその横に並ぶ追加レイヤー。** ' +
            '`draft=1` を付けると、保存されている本文には触らずに文字から組んだ下書きを返す ' +
            '(読み順に連結するだけなので**改行は入らない** — 行の区切りは文字の側が持っていない)。' +
            '`stale` は「下書きを作った後に文字の側が動いたか」。**自動では追随しない** — ' +
            '追随させると人が直した本文が消えるため。',
          parameters: [
            {
              name: 'draft',
              in: 'query',
              schema: { type: 'string', enum: ['1'] },
              description: '文字から下書きを組んで一緒に返す (保存はしない)',
            },
          ],
          responses: { '200': { description: 'OK' }, '404': { $ref: '#/components/responses/NotFound' } },
        },
        put: {
          tags: ['text'],
          summary: '翻刻テキストを保存',
          description:
            '`revision` に読み込んだ時の版を渡すと、**その間に他の人が保存していたら 409 で止まる**。' +
            '本文はコマ全体で 1 個の値なので、注記のような後勝ちにすると他人の書いた段落がまるごと消える。' +
            '省略すると無条件の上書き (後勝ちで構わない一括投入のため)。' +
            '`fromChars: true` は文字から組んだ下書きをそのまま保存する。' +
            '**逆方向 (テキスト → 文字) の書き戻しは無い。**',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    body: { type: 'string', description: '本文 (10 万字まで)。fromChars=true なら省略可' },
                    fromChars: {
                      type: 'boolean',
                      description: '文字から読み順に連結した下書きを保存する (origin=generated)',
                    },
                    revision: {
                      type: 'integer',
                      description: '読み込んだ時の版。渡すと上書き事故を止められる',
                    },
                  },
                },
              },
            },
          },
          responses: {
            '200': { description: 'OK' },
            '409': { description: '読み込んだ後に他の人が保存した (現在の本文を添えて返す)' },
          },
        },
      },
    },
    components: {
      securitySchemes: {
        ApiKeyAuth: {
          type: 'http',
          scheme: 'bearer',
          description:
            '画面の「API キー」から発行したキーを `Authorization: Bearer <key>` で送る。' +
            'プロジェクトの設定で発行した連携用キー (`shp_…`) は、そのプロジェクトの書き出しの入口' +
            ' (`/export`, `/export/rows`, `/export-profiles/{profileId}/pages`) を読むときだけ使える。',
        },
      },
      parameters: {
        Id: { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
      },
      responses: {
        Unauthorized: { description: 'ログインまたは API キーが必要' },
        NotFound: {
          description:
            '存在しない、または権限がない。**権限不足も 404 で返す** (ID の存在を漏らさないため)。',
        },
      },
      schemas: {
        ResourceMetadata: {
          type: 'object',
          description:
            '書誌メタデータ。IIIF Presentation の `metadata` と同じく、**項目名を決め打ちしない** label / value の並び。',
          properties: {
            mode: { type: 'string', enum: ['merge', 'replace'], default: 'merge' },
            metadata: {
              type: 'array',
              maxItems: 100,
              items: {
                type: 'object',
                required: ['label', 'value'],
                properties: {
                  label: { type: 'string', maxLength: 200 },
                  value: { type: 'string', maxLength: 5000, description: 'merge で空にするとその項目を消す' },
                },
              },
            },
            links: {
              type: 'array',
              maxItems: 20,
              items: {
                type: 'object',
                required: ['url'],
                properties: {
                  label: { type: 'string', description: '省略時は URL' },
                  url: { type: 'string', description: 'http(s) のみ' },
                },
              },
            },
          },
        },
        CharInput: {
          type: 'object',
          required: ['b'],
          properties: {
            b: bbox,
            t: { type: 'string', description: '読み' },
            s: { type: 'number', description: '検出スコア 0-1' },
            r: { type: 'number', description: '認識スコア 0-1' },
            o: { type: 'integer', description: '読み順' },
            st: provenance,
            attrs: {
              type: 'object',
              additionalProperties: { type: 'string' },
              description:
                '1 字ごとの項目の値 (項目名 → 値)。定義はプロジェクトの `fields.char`。書き出し (`attrs`) と同じ形。省略可',
            },
          },
        },
        ExportBox: {
          type: 'array',
          minItems: 4,
          maxItems: 4,
          items: { type: 'integer' },
          description: '[x1, y1, x2, y2]。**元の画像の画素 (原寸) の整数**。原点は左上。x1 < x2 かつ y1 < y2。',
          example: [120, 240, 180, 300],
        },
        ExportChar: {
          type: 'object',
          required: ['b', 't', 's', 'o', 'st'],
          description: '字 1 件。',
          properties: {
            b: { $ref: '#/components/schemas/ExportBox' },
            t: { type: 'string', description: '人の最終値の読み' },
            s: { type: 'number', description: '検出スコア (0〜1)' },
            o: { type: 'integer', description: '読み順 (小さいほど先)' },
            st: { type: 'string', enum: ['auto', 'imported', 'fixed', 'rejected'], description: '出所・確認状態 (provenance)' },
            at: { type: 'string', description: 'モデルが出した読み。対が無い行 (人が手で足した字など) では省かれる' },
            ab: { $ref: '#/components/schemas/ExportBox', description: 'モデルが出した矩形。人が動かした時だけ付く (無ければ `b` がそのまま機械の値)' },
            attrs: { type: 'object', additionalProperties: { type: 'string' }, description: '1 字ごとの項目 (項目名 → 値)。何も入っていない字では省かれる' },
          },
        },
        ExportKao: {
          type: 'object',
          required: ['b', 'p', 'st', 'nt'],
          description: '領域 1 件 (花押・顔・印章など。プロジェクトが定めるタスクの対象)。',
          properties: {
            b: { $ref: '#/components/schemas/ExportBox' },
            p: { type: 'string', description: '人の最終値の属性欄の値。クラスを定義したプロジェクトでは、クラスの id' },
            st: { type: 'string', enum: ['auto', 'imported', 'fixed', 'rejected'], description: '出所・確認状態 (provenance)' },
            nt: { type: ['string', 'null'], description: '却下の理由 (草名・影字など)。rejected の行にだけ入り、ほかは null' },
            ap: { type: 'string', description: 'モデル/取り込み元が出した属性欄の値・クラス。対が無い行では省かれる' },
            ab: { $ref: '#/components/schemas/ExportBox', description: 'モデルが出した矩形。人が動かした時だけ付く' },
            attrs: { type: 'object', additionalProperties: { type: 'string' }, description: '領域ごとの項目 (項目名 → 値。migrations/0026)。何も入っていない領域では省かれる' },
            mv: { type: 'string', enum: ['accept', 'reject', 'uncertain'], description: '生成 AI による再検証の判定。機械と人が食い違った所が学習材料になる' },
            mc: { type: 'number', description: '再検証の確信度 (0〜1)' },
            mr: { type: 'string', description: '再検証の理由' },
            mb: { type: 'string', description: '再検証を行ったモデル名' },
          },
        },
        MetadataEntry: {
          type: 'object',
          required: ['label', 'value'],
          properties: { label: { type: 'string' }, value: { type: 'string' } },
        },
        MetadataLink: {
          type: 'object',
          required: ['label', 'url'],
          properties: { label: { type: 'string' }, url: { type: 'string' } },
        },
        ExportCanvas: {
          type: 'object',
          required: ['canvasId', 'imageUrl', 'label', 'width', 'height', 'iiifCanvasId', 'sha256', 'chars', 'kaos'],
          description: 'コマ 1 枚と、その注記。',
          properties: {
            canvasId: { type: 'string' },
            imageUrl: { type: 'string', description: '画像の URL。IIIF の画像 URL なら、切り出し URL を作れる' },
            label: { type: 'string', description: 'コマのラベル (丁・頁など)' },
            width: { type: 'integer', description: '元の画像の幅 (画素)。`b` の基準' },
            height: { type: 'integer', description: '元の画像の高さ (画素)' },
            iiifWidth: {
              type: ['integer', 'null'],
              description: 'IIIF 配信の原寸の幅 (info.json)。`b` を IIIF のキャンバス・領域指定の画素にするには iiifWidth / width 倍する。null なら倍率 1',
            },
            iiifHeight: { type: ['integer', 'null'], description: 'IIIF 配信の原寸の高さ (info.json)' },
            iiifCanvasId: { type: ['string', 'null'] },
            sha256: { type: ['string', 'null'] },
            chars: { type: 'array', items: { $ref: '#/components/schemas/ExportChar' } },
            kaos: { type: 'array', items: { $ref: '#/components/schemas/ExportKao' } },
            sourceId: { type: 'string', description: '`meta=1` のとき。所属する史料' },
            sortOrder: { type: 'integer', description: '`meta=1` のとき。史料の中での画像の並び' },
            metadata: { type: 'array', items: { $ref: '#/components/schemas/MetadataEntry' }, description: '`meta=1` のとき。コマの資料情報' },
            links: { type: 'array', items: { $ref: '#/components/schemas/MetadataLink' }, description: '`meta=1` のとき' },
          },
        },
        ExportPage: {
          type: 'object',
          required: ['items', 'nextAfter'],
          properties: {
            items: { type: 'array', items: { $ref: '#/components/schemas/ExportCanvas' } },
            sources: {
              type: 'object',
              description: '`meta=1` のとき。史料 ID → 史料の情報 (そのページに出てくる史料だけ)',
              additionalProperties: {
                type: 'object',
                properties: {
                  title: { type: 'string' },
                  sortOrder: { type: 'integer', description: 'プロジェクトの史料の並び' },
                  metadata: { type: 'array', items: { $ref: '#/components/schemas/MetadataEntry' } },
                  links: { type: 'array', items: { $ref: '#/components/schemas/MetadataLink' } },
                },
              },
            },
            nextAfter: { type: ['string', 'null'], description: '次ページの `after`。null なら終わり' },
          },
        },
        ExportSource: {
          type: 'object',
          required: ['type'],
          description:
            '列の値の出どころ。`type` が `field` なら `name`、`constant` なら `value` が要る。' +
            '`type` の種類: field (項目の値。1 件 → 画像 → 史料 → 既定値の順に探す) / constant / blank / ' +
            'text (字の読み・領域のクラスや属性欄の値) / autoText (機械が出した読み・属性欄の値) / x1 y1 x2 y2 (枠の座標) / width height / ' +
            'score (字のみ) / status / rejectReason (領域のみ) / order (字のみ) / machineVerdict machineConfidence machineReason (領域のみ) / ' +
            'canvasLabel imageUrl canvasId iiifCanvasId sourceTitle canvasLink sourceLink / ' +
            'iiifCrop (枠の IIIF 切り出し URL。IIIF の原寸の画素に換算) / iiifXywh (枠を IIIF の原寸の画素で "x,y,w,h"。x1..y2 は取り込んだ画像の画素) / codepoint (16 進の文字コード) / onyomi kunyomi daikanwa (Unihan に基づく。親字が 1 字のときだけ)。',
          properties: {
            type: {
              type: 'string',
              enum: [
                'field', 'constant', 'blank', 'text', 'autoText', 'x1', 'y1', 'x2', 'y2', 'width', 'height', 'score', 'status',
                'rejectReason', 'order', 'machineVerdict', 'machineConfidence', 'machineReason', 'canvasLabel', 'imageUrl',
                'canvasId', 'iiifCanvasId', 'sourceTitle', 'canvasLink', 'sourceLink', 'iiifCrop', 'iiifXywh', 'codepoint', 'onyomi',
                'kunyomi', 'daikanwa',
              ],
            },
            name: { type: 'string', maxLength: 200, description: '`field` の項目名' },
            value: { type: 'string', maxLength: 2000, description: '`constant` の固定値' },
          },
          example: { type: 'field', name: '文書名' },
        },
        ExportColumn: {
          type: 'object',
          required: ['header', 'source'],
          properties: {
            header: { type: 'string', maxLength: 200 },
            source: {
              description: '出どころ 1 件、または 1〜5 件の配列。配列は先に書いたものが空のとき次を使う (例: 項目「丁頁」が空なら画像のラベル)',
              oneOf: [
                { $ref: '#/components/schemas/ExportSource' },
                { type: 'array', minItems: 1, maxItems: 5, items: { $ref: '#/components/schemas/ExportSource' } },
              ],
            },
          },
        },
        ExportProfile: {
          type: 'object',
          required: ['id', 'name', 'unit', 'columns'],
          description: '書き出しの形式 1 件 (migrations/0026)。列は最大 100、形式は 1 プロジェクトに 20 まで。',
          properties: {
            id: { type: 'string', maxLength: 40, pattern: '^[A-Za-z0-9][A-Za-z0-9_-]*$', description: '`/export/rows?profile=` で指定する' },
            name: { type: 'string', maxLength: 200 },
            unit: { type: 'string', enum: ['char', 'region'], description: '1 行が表すもの。char = 1 字、region = 1 つの領域' },
            regionClasses: { type: 'array', maxItems: 50, items: { type: 'string' }, description: '`region` のときだけ。このクラスの領域だけを出す。省略はすべて' },
            skip: { type: 'array', items: { type: 'string', enum: ['rejected', 'empty'] }, description: '行に出さないもの。rejected = 却下したもの、empty = 読み・属性欄の値が空のもの' },
            columns: { type: 'array', minItems: 1, maxItems: 100, items: { $ref: '#/components/schemas/ExportColumn' } },
          },
        },
        ExportPagesDocument: {
          type: 'object',
          required: ['jsonapi', 'meta', 'data', 'links'],
          properties: {
            jsonapi: { type: 'object', description: '`{ version: "1.1", profile: [cursor-pagination の URL] }`' },
            meta: {
              type: 'object',
              properties: {
                header: { type: 'array', items: { type: 'string' }, description: '列の見出し。全ページで同じ' },
                unit: { type: 'string', enum: ['char', 'region'] },
              },
            },
            data: {
              type: 'array',
              items: {
                type: 'object',
                required: ['type', 'id', 'attributes', 'meta'],
                properties: {
                  type: { type: 'string', enum: ['pages'] },
                  id: { type: 'string', description: 'コマの ID' },
                  attributes: {
                    type: 'object',
                    description:
                      '`label` / `sourceId` / `sortOrder` / `iiifCanvasId` / `imageUrl` / `status` / `revision` / `updatedAt` / `rows`。' +
                      '削除されたコマは `rows` と `updatedAt` (削除の時刻) だけ。',
                    properties: {
                      rows: {
                        type: 'array',
                        items: { type: 'array', items: { oneOf: [{ type: 'string' }, { type: 'number' }] } },
                        description: 'そのコマの今の行の全部。保存していた行はこれで置き換える',
                      },
                      updatedAt: { type: 'string', format: 'date-time' },
                    },
                  },
                  meta: {
                    type: 'object',
                    properties: {
                      page: { type: 'object', properties: { cursor: { type: 'string' } } },
                      deleted: { type: 'boolean', description: '削除されたコマ' },
                      withheld: { type: 'boolean', description: '承認で外れたコマ (filter[approved]=true)' },
                    },
                  },
                },
              },
            },
            links: {
              type: 'object',
              properties: { self: { type: 'string' }, next: { type: ['string', 'null'], description: '続きがなければ null' } },
            },
          },
        },
        ExportRowsPage: {
          type: 'object',
          required: ['header', 'rows', 'nextAfter'],
          properties: {
            header: { type: 'array', items: { type: 'string' }, description: '列の見出し。全ページで同じ' },
            rows: {
              type: 'array',
              items: { type: 'array', items: { oneOf: [{ type: 'string' }, { type: 'number' }] } },
              description: '行。列の数は `header` と同じ。座標・幅・高さ・スコア・読み順は数値、ほかは文字列',
            },
            nextAfter: { type: ['string', 'null'] },
          },
          example: { header: ['親字', 'x1', 'y1'], rows: [['大', 120, 240]], nextAfter: null },
        },
        CharAttrsPatch: {
          type: 'object',
          additionalProperties: { type: ['string', 'null'] },
          maxProperties: 50,
          description:
            '1 字・1 領域ごとの項目の変更 (項目名 → 値)。値が null か空文字ならその項目を消す。' +
            '項目名は 100 文字、値は 2000 文字まで。はい・いいえの項目は "1" か空。' +
            '**空の値と既定値と同じ値は保存しない。** 定義に無い項目名もそのまま持つ。',
        },
        KaoInput: {
          type: 'object',
          required: ['b'],
          properties: {
            b: bbox,
            p: { type: 'string', description: '属性欄の値 (花押なら人物名)。クラスを定義したプロジェクトでは、クラスの id' },
            pid: { type: 'string', description: '人物典拠 ID' },
            s: { type: 'number' },
            st: provenance,
            nt: { type: 'string', description: '備考。却下理由をここに書く ("草名" / "影字")' },
          },
        },
        LocalizedText: {
          type: 'object',
          required: ['ja'],
          description:
            '日英 2 言語の表示文字列 (migrations/0015)。**`ja` は必須、`en` は省略可**。' +
            '`en` を省略／空文字にすると、英語ロケールでも `ja` がそのまま表示される。',
          properties: {
            ja: { type: 'string', minLength: 1, description: '1〜200 文字' },
            en: { type: 'string', description: '省略可。空なら ja にフォールバック' },
          },
        },
        LocalizedTextOrNull: {
          oneOf: [{ $ref: '#/components/schemas/LocalizedText' }, { type: 'null' }],
          description: '`null` を渡すと未設定に戻す (中立な既定文言に戻る。以前の花押専用の文言ではない)。',
        },
        TaskLayersOrNull: {
          oneOf: [
            {
              type: 'object',
              description:
                'このプロジェクトが使う層 (migrations/0016)。**両方 false は拒否**される' +
                '(注記を付ける手段が無くなるため)。',
              properties: {
                chars: { type: 'boolean', description: '文字の層 (矩形 + 読み + 読み順)。既定 true' },
                regions: { type: 'boolean', description: '領域の層 (矩形 + クラス)。既定 true' },
              },
            },
            { type: 'null' },
          ],
          description: '`null` = 未設定 = 両方使う (0016 より前と同じ)。',
        },
        FieldDef: {
          type: 'object',
          required: ['label'],
          description: '項目 1 件 (migrations/0018)。`label` が資料情報の項目名と一致すれば、その値がこの項目の値。',
          properties: {
            label: { type: 'string', maxLength: 200, description: '項目名。値を探す鍵' },
            name: { $ref: '#/components/schemas/LocalizedTextOrNull' },
            type: { type: 'string', enum: ['text', 'longtext', 'choice', 'flag'], default: 'text' },
            options: { type: 'array', items: { type: 'string' }, description: '`choice` の選択肢 (必須)' },
            default: { type: ['string', 'null'], description: '空のときに使う値。行には書き込まない。`flag` は "1" のみ' },
            required: { type: 'boolean', default: false },
            hint: { type: ['string', 'null'], maxLength: 200 },
          },
        },
        RegionClass: {
          type: 'object',
          required: ['id', 'name'],
          description: '領域の層のクラス 1 件 (migrations/0016)。CVAT のラベル定義に相当。',
          properties: {
            id: {
              type: 'string',
              minLength: 1,
              maxLength: 64,
              description:
                '**領域の `p`（ラベル欄）に入る値そのもの。** プロジェクト内で一意。' +
                'すでに投入済みのデータの `p` と同じ値にすると、その行がこのクラスになる。',
            },
            name: { $ref: '#/components/schemas/LocalizedText' },
            color: {
              oneOf: [{ type: 'string', pattern: '^#[0-9a-fA-F]{6}$' }, { type: 'null' }],
              description: '枠の色。`null` なら既定の色。',
            },
            key: {
              oneOf: [{ type: 'string', minLength: 1, maxLength: 1 }, { type: 'null' }],
              description:
                '1 文字のショートカット。`v c k h f , .` はエディタが使用中なので拒否される。',
            },
            reasons: {
              oneOf: [
                { type: 'array', minItems: 1, maxItems: 10, items: { $ref: '#/components/schemas/LocalizedText' } },
                { type: 'null' },
              ],
              description: 'このクラスだけの却下理由。`null` ならプロジェクトの `rejectReasons` を使う。',
            },
          },
        },
        ProjectDetectorsOrNull: {
          oneOf: [
            {
              type: 'object',
              description:
                'ブラウザ内検出に使うモデル (migrations/0016)。値は実装に登録された id で、' +
                '登録が無い id は拒否される。エディタのセレクトの初期値になる。',
              properties: {
                char: {
                  oneOf: [{ type: 'string' }, { type: 'null' }],
                  description: '文字検出のモデル id (例: `komonjo` / `codh`)',
                },
                region: {
                  oneOf: [{ type: 'string' }, { type: 'null' }],
                  description: '領域検出のモデル id (例: `kao` / `face`)',
                },
                note: {
                  oneOf: [{ type: 'string' }, { type: 'null' }],
                  description: '自由注記を自動で作るモデル id (例: `koten-ocr`)。省略すると `null`。',
                },
              },
            },
            { type: 'null' },
          ],
          description: '`null` = 未設定 = 開いた人のブラウザに覚えさせた選択を使う。',
        },
      },
    },
  };
}
