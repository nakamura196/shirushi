-- 史料スタジオ 初期スキーマ (D1 / SQLite)
--
-- Firestore 版では「1 コマ 1 ドキュメント、文字はマップ」という歪んだ形を強いられていた。
-- ドキュメント読み取り課金と、配列要素を部分更新できない制約への対処だった。
-- SQL に戻したので、文字は素直に 1 行 1 文字で持てる。1 MiB 上限も無い。
--
-- そして本題はここ: 文字形の横断検索 (「この字の全字形を 57 万字から引く」) が
-- インデックス 1 本で効くようになる。Firestore がいちばん苦手だったところ。

-- --- ユーザー ---------------------------------------------------------------

CREATE TABLE users (
  id            TEXT PRIMARY KEY,
  -- Google の 'sub'。メールアドレスは変わりうるので、同一性はこちらで見る。
  google_sub    TEXT NOT NULL UNIQUE,
  email         TEXT NOT NULL,
  name          TEXT NOT NULL DEFAULT '',
  picture       TEXT,
  created_at    TEXT NOT NULL,
  last_seen_at  TEXT NOT NULL
);
CREATE INDEX idx_users_email ON users(email);

-- プログラムからの一括登録用。平文は保存せず SHA-256 だけを持つ。
CREATE TABLE api_keys (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name         TEXT NOT NULL DEFAULT '',
  prefix       TEXT NOT NULL,
  key_hash     TEXT NOT NULL UNIQUE,
  created_at   TEXT NOT NULL,
  last_used_at TEXT
);
CREATE INDEX idx_api_keys_user ON api_keys(user_id);

-- --- プロジェクト -----------------------------------------------------------

CREATE TABLE projects (
  id          TEXT PRIMARY KEY,
  title       TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  owner_id    TEXT NOT NULL REFERENCES users(id),
  -- private = メンバーのみ / public = 誰でも閲覧可
  visibility  TEXT NOT NULL DEFAULT 'private',
  attribution TEXT NOT NULL DEFAULT '',
  license     TEXT NOT NULL DEFAULT 'CC-BY-4.0',
  -- 開いている画面が「誰かが変えたか」を知るための単調増加カウンタ
  revision    INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
CREATE INDEX idx_projects_owner ON projects(owner_id);

CREATE TABLE project_members (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role       TEXT NOT NULL,  -- owner | editor | viewer
  added_at   TEXT NOT NULL,
  PRIMARY KEY (project_id, user_id)
);
-- 「自分が参加しているプロジェクト」を引く
CREATE INDEX idx_members_user ON project_members(user_id);

-- まだログインしたことのない相手を、メールアドレスで招待しておく。
-- Firestore ではマップキーに "." や "@" が使えず emailKey() で潰していたが、
-- SQL なら小文字化した生のアドレスをそのまま持てる。
CREATE TABLE project_invites (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  email      TEXT NOT NULL,
  role       TEXT NOT NULL,
  invited_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (project_id, email)
);
CREATE INDEX idx_invites_email ON project_invites(email);

-- --- 史料とコマ -------------------------------------------------------------

CREATE TABLE sources (
  id            TEXT PRIMARY KEY,
  project_id    TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title         TEXT NOT NULL,
  source_url    TEXT,
  source_type   TEXT NOT NULL DEFAULT 'urls',  -- iiif | urls | import
  attribution   TEXT NOT NULL DEFAULT '',
  imported_from TEXT,
  sort_order    INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);
CREATE INDEX idx_sources_project ON sources(project_id, sort_order);

-- 画像そのものは保存しない。URL と、それを検証するための最小限のメタだけ。
CREATE TABLE canvases (
  -- sha256(iiif_canvas_id || image_url) の先頭 20 hex。
  -- 内容から決定的に導くので、同じ画像を二度登録しても重複しない (再インポートが冪等)。
  id             TEXT PRIMARY KEY,
  project_id     TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  source_id      TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  label          TEXT NOT NULL DEFAULT '',
  sort_order     INTEGER NOT NULL DEFAULT 0,
  image_url      TEXT NOT NULL,
  thumb_url      TEXT,
  -- 数十 KB の data URI。リンク切れ後も一覧が壊れないための保険。
  thumb_data     TEXT,
  iiif_canvas_id TEXT,
  -- 原寸ピクセル。注記の座標の基準なので必須。
  width          INTEGER NOT NULL,
  height         INTEGER NOT NULL,
  -- 登録時の画像ハッシュ。差し替え・リンク切れの検知用。
  sha256         TEXT,
  status         TEXT NOT NULL DEFAULT 'untouched',  -- untouched | in_progress | done
  n_chars        INTEGER NOT NULL DEFAULT 0,
  n_kaos         INTEGER NOT NULL DEFAULT 0,
  -- どのモデルが出した結果かを残す。モデル更新後に「この注記はどの版か」を辿るため。
  detector       TEXT,
  recognizer     TEXT,
  infer_method   TEXT,
  inferred_at    TEXT,
  inferred_by    TEXT,
  revision       INTEGER NOT NULL DEFAULT 0,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL,
  updated_by     TEXT
);
CREATE INDEX idx_canvases_source ON canvases(source_id, sort_order);
CREATE INDEX idx_canvases_project ON canvases(project_id, status);

-- --- 注記 -------------------------------------------------------------------
--
-- provenance が出所を持つ。再学習の教師データを選別するときの鍵。
--   auto     … ブラウザ推論 (未検証)
--   imported … CLI/API 投入 (未検証)
--   fixed    … 人が確認・修正した        → 正例
--   rejected … 人が「これは違う」と判定 → ハードネガティブ

CREATE TABLE chars (
  id            TEXT PRIMARY KEY,
  canvas_id     TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
  -- 非正規化。プロジェクト全体の横断検索を JOIN 無しで引くため。
  project_id    TEXT NOT NULL,
  -- bbox は原寸ピクセルの整数。正規化座標は使わない。
  x1 INTEGER NOT NULL, y1 INTEGER NOT NULL, x2 INTEGER NOT NULL, y2 INTEGER NOT NULL,
  text          TEXT NOT NULL DEFAULT '',
  det_score     REAL NOT NULL DEFAULT 1,
  rec_score     REAL,
  reading_order INTEGER NOT NULL DEFAULT 0,
  provenance    TEXT NOT NULL DEFAULT 'auto',
  updated_by    TEXT,
  updated_at    TEXT NOT NULL
);
CREATE INDEX idx_chars_canvas ON chars(canvas_id, reading_order);
-- ★ 文字形の横断検索。「この字の全字形を出す」が 1 本のインデックスで引ける。
--   既存の文字形ビューアと同じことを、この環境の中で直接やれるようになる。
CREATE INDEX idx_chars_text ON chars(project_id, text);
-- 学習データ書き出し (人手検証済みだけを抜く)
CREATE INDEX idx_chars_provenance ON chars(project_id, provenance);

CREATE TABLE kaos (
  id         TEXT PRIMARY KEY,
  canvas_id  TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL,
  x1 INTEGER NOT NULL, y1 INTEGER NOT NULL, x2 INTEGER NOT NULL, y2 INTEGER NOT NULL,
  person     TEXT NOT NULL DEFAULT '',
  -- 人物典拠 ID。既存の花押 DB と接続するための口。
  person_id  TEXT,
  det_score  REAL NOT NULL DEFAULT 1,
  provenance TEXT NOT NULL DEFAULT 'auto',
  -- 却下理由をここに書く ("草名" / "影字")
  note       TEXT,
  updated_by TEXT,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_kaos_canvas ON kaos(canvas_id);
-- ★ 人物別の花押一覧 (差出人ごとに並べる)
CREATE INDEX idx_kaos_person ON kaos(project_id, person);
-- ★ ハードネガティブの抽出 (rejected を理由付きで引く)
CREATE INDEX idx_kaos_provenance ON kaos(project_id, provenance);

-- --- 編集履歴 ---------------------------------------------------------------
--
-- 監査ログではなく、**これ自体が人手検証済みの教師データ**になる。
-- 後付けが効かないので初版から記録する。追記のみ (UPDATE / DELETE はしない)。

CREATE TABLE activity (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id  TEXT NOT NULL,
  canvas_id   TEXT,
  user_id     TEXT NOT NULL,
  kind        TEXT NOT NULL,  -- char.add / char.edit / kao.reject / canvas.infer ...
  ref_id      TEXT,
  before_json TEXT,
  after_json  TEXT,
  at          TEXT NOT NULL
);
CREATE INDEX idx_activity_canvas ON activity(canvas_id, id DESC);
CREATE INDEX idx_activity_project ON activity(project_id, id DESC);
