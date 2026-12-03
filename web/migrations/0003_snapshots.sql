-- 0003: 破壊的操作の直前スナップショット (docs/COLLABORATION.md §1.2)
--
-- activity は 1 件ずつの追記なので、1 文字の巻き戻しはそれで足りる。
-- だが `canvas.infer` は件数しか残していなかった (after: {inserted, kept}) ため、
-- replaceMachineChars で消えた auto の文字の中身が失われ、
-- **「モデルを間違えて再推論した」を元に戻せなかった。**
--
-- コマ全体の版管理 (書き込みごとに版を作る) はしない。D1 の行数が跳ねるし、
-- 1 文字ずつ直していく編集とは相性が悪い。**破壊的操作の直前だけ**控えを取る。

CREATE TABLE canvas_snapshots (
  id         TEXT PRIMARY KEY,
  canvas_id  TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL,
  -- 何の直前に取ったか: infer | import
  kind       TEXT NOT NULL,
  -- 注記を詰めた JSON。列名つきオブジェクトではなく位置固定の配列で持つ
  -- (1 コマ 2 万字まで許しているので、キー名の繰り返しがそのまま容量になる)。
  -- 形は storage/d1/snapshot.ts の packChars / packKaos が決める。
  chars_json TEXT NOT NULL,
  kaos_json  TEXT NOT NULL,
  n_chars    INTEGER NOT NULL DEFAULT 0,
  n_kaos     INTEGER NOT NULL DEFAULT 0,
  created_by TEXT,
  created_at TEXT NOT NULL
);

-- 「このコマの直前の控え」を引く。新しい順。
CREATE INDEX idx_snapshots_canvas ON canvas_snapshots(canvas_id, created_at DESC);
-- プロジェクト削除時の掃除用 (canvases 経由の CASCADE が効かない経路のため)。
CREATE INDEX idx_snapshots_project ON canvas_snapshots(project_id);
