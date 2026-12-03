-- 0011: 「あっぱれ」を 2 つの印に分ける
--
-- ## なぜ変えるのか
--
-- 「あっぱれ」は**みんなで翻刻の用語をそのまま借りたもの**で、意味も「褒める」だった。
-- 名前だけ変えても浅いので、**この環境の単位（字 1 個・花押 1 個）に効く機能に作り替える**。
--
-- 褒める仕組みは、単位が「コマ 1 枚の翻刻」なら成立する（1 人の仕事に対する賛意になる）。
-- こちらの単位は注記 1 件なので、賛意を集めても「誰の仕事が良かったか」にはならず、
-- **作業に効かない表示**が増えるだけだった。
--
-- ## 2 つに分ける
--
--   exemplar（手本）… その字形・花押を**見本として残す**。並べた時に手本だけ集められる。
--                      人気投票ではなく**資料としての価値**を指す。教育にも、
--                      学習データの選別（きれいな正例を選ぶ）にも効く
--   second  （追認）… 他の人の判断、とくに**却下**への同意。1 クリックで
--                      「私も違うと思う」を残せる。**ダブルチェックの軽い版**で、
--                      レビュアが承認する時の材料になる（誰が同意したかが残る）
--
-- どちらも**点にはしない**。`contributions()` はこの表を引き続き一切見ない。
-- 点にすると相互に押し合う談合が起き、数が意味を失う（§3.3 と同じ理由）。
--
-- 1 人 1 回の保証は主キーで続ける。ただし**印の種類ごとに 1 回**なので、
-- 同じ注記に「手本」と「追認」の両方を付けられる（意味が違うので排他にしない）。

ALTER TABLE praises ADD COLUMN kind TEXT NOT NULL DEFAULT 'exemplar';

-- 主キーに kind を含める必要があるが、SQLite は主キーを後から変えられない。
-- 表を作り直して移す（本番のこの表は空だが、手元の環境では入っている場合がある）。
CREATE TABLE marks (
  project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  canvas_id   TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
  target_kind TEXT NOT NULL,               -- 'char' | 'kao' | 'canvas'
  target_id   TEXT NOT NULL,
  -- 'exemplar' = 手本にする / 'second' = 判断を追認する
  kind        TEXT NOT NULL,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  TEXT NOT NULL,
  -- **印の種類ごとに 1 人 1 回。** 二重に押せないことを DB で保証する
  -- (数が「何人がそう見たか」を意味しなくなると、表示する価値が消える)
  PRIMARY KEY (target_kind, target_id, kind, user_id)
);

INSERT INTO marks (project_id, canvas_id, target_kind, target_id, kind, user_id, created_at)
  SELECT project_id, canvas_id, target_kind, target_id, 'exemplar', user_id, created_at FROM praises;

DROP TABLE praises;

CREATE INDEX idx_marks_canvas ON marks(canvas_id, kind);
-- 「よく手本に選ばれた字形」をプロジェクト全体から集めるための索引。
CREATE INDEX idx_marks_target ON marks(project_id, kind, target_kind);
