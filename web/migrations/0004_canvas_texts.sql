-- 0004: 翻刻テキスト層 (docs/COLLABORATION.md §4, docs/TEXT_LAYER.md)
--
-- みんなで翻刻の中核 (翻刻エディタ・添削希望・編集コメント) は「コマ 1 枚の翻刻
-- テキスト」が単位で、こちらは「文字 1 個の bbox」が単位。単位が違うので、
-- 既存の chars を作り替えるのではなく **並置する層** として足す。
--
-- **char 層 (chars) が正のまま。** ここは chars から派生させられる追加レイヤーで、
-- text → char の書き戻しはしない。双方向に同期させると、片方を直した時に
-- もう片方が壊れる典型的な事故になるため (§4)。どちらを正とするかの決定は
-- まだ下していない。後からどちらにも倒せるよう、この層は
--   - chars に一切手を入れない (line_no も足さない)
--   - canvases.revision も動かさない
-- という「足すだけ」の形に留めてある。論点は docs/TEXT_LAYER.md。

CREATE TABLE canvas_texts (
  -- **1 コマ 1 行。** 版を積むテーブルにはしない。
  -- 「いつ誰がどう直したか」は activity (text.edit) に前後の本文ごと残るので、
  -- ここに履歴を持たせると同じものを 2 箇所に持つことになる。
  canvas_id     TEXT PRIMARY KEY REFERENCES canvases(id) ON DELETE CASCADE,
  -- 非正規化。プロジェクト単位の集計・削除を JOIN 無しで引くため (chars と同じ理由)。
  project_id    TEXT NOT NULL,
  body          TEXT NOT NULL DEFAULT '',
  -- 保存のたびに +1。**上書き事故を止めるための版**で、canvases.revision とは別物。
  -- 本文はコマ全体が 1 個の値なので、注記のような後勝ちにすると
  -- 他人の書いた段落がまるごと消える。PUT は revision 一致を条件にできる。
  revision      INTEGER NOT NULL DEFAULT 0,
  -- generated = chars から組んだ下書きのまま / manual = 人が書いた・直した
  origin        TEXT NOT NULL DEFAULT 'manual',
  -- 下書きを組んだ時点の canvases.revision。**char 層が先へ進んだかを判定するため**に
  -- 持つ。判定するだけで、追随はしない (自動で追随させると人が直した本文が消える)。
  char_revision INTEGER,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  updated_by    TEXT
);

-- プロジェクト内の翻刻テキストを新しい順に。進捗表示と、将来の全文検索の入口。
CREATE INDEX idx_canvas_texts_project ON canvas_texts(project_id, updated_at DESC);
