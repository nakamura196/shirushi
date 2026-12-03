-- 0032: 自由注記 (notes) の表。anno (iiif-annotator) の注記を Studio に取り込むための受け皿
--
-- なぜ chars / kaos の列を増やさず別の表にするか:
--   anno の注記は「矩形または多角形 + HTML の本文 + 項目 (label/value) + タグ」で、字 (1 字 1 行) でも
--   花押 (人物名) でもない。chars に列を足すと、字の数え直し (n_chars、校異の集計) や
--   書き出しがすべて notes を意識しなければならなくなる。別の表なら既存の経路は 1 行も変わらない。
--
-- 座標は chars / kaos と同じ「画像のピクセル」。
--   anno の座標はキャンバス座標なので、取り込み時に canvases の iiif_width / iiif_height で
--   画像のピクセルに直して入れる (サムネイルが 1.47 倍ずれた件、PR #73 と同じ取り違えを避けるため)。
--   points は多角形のときだけ JSON [[x,y],...] で持つ (小数可)。x1..y2 は points を囲む外接矩形で、
--   矩形のときは矩形そのもの。一覧の並べ替えと範囲の絞り込みはこの 4 列で行う。
--
-- 4 点の多角形 (回転した矩形) の頂点の順は 左上 → 左下 → 右下 → 右上 (anno docs/rotated-annotation.ja.md)。
--   取り込みでも書き出しでもこの順を崩さない。3 点以下・5 点以上は順の決まりなし (描いた順)。
--
-- 索引は idx_notes_canvas の 1 本だけ。
--   D1 / Turso の無料枠は「書き込んだ行数」に索引の分も数える (1 件追加 = 1 + 索引の数)。
--   数千件を一括で取り込むので、使う見込みの無い索引は足さない。
--   取り込みの取り消し (import_batch) は件数が少ない前提で、表の走査で足りる。
CREATE TABLE IF NOT EXISTS notes (
  id            TEXT PRIMARY KEY,
  canvas_id     TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
  project_id    TEXT NOT NULL,
  shape         TEXT NOT NULL CHECK (shape IN ('rect','polygon')),
  points        TEXT,
  x1            INTEGER NOT NULL,
  y1            INTEGER NOT NULL,
  x2            INTEGER NOT NULL,
  y2            INTEGER NOT NULL,
  body          TEXT NOT NULL DEFAULT '',
  body_format   TEXT NOT NULL DEFAULT 'plain' CHECK (body_format IN ('plain','html')),
  metadata      TEXT,
  tags          TEXT,
  provenance    TEXT NOT NULL DEFAULT 'fixed',
  source_ref    TEXT,
  import_batch  TEXT,
  created_by    TEXT,
  created_at    TEXT NOT NULL,
  updated_by    TEXT,
  updated_at    TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notes_canvas ON notes (canvas_id);
