-- コメントと「あっぱれ」(docs/COLLABORATION.md §5-5)。
--
-- みんなで翻刻の「編集コメント」「添削希望」に相当するものを、こちらの単位
-- (コマ / 注記 1 件) に合わせて入れる。あちらはコマ 1 枚の翻刻テキストが単位なので
-- コメントもテキストに紐づくが、こちらは **注記を名指しできる** のが違い。
-- 「この字が読めない」を字そのものに刺せる。
--
-- 注記の編集履歴 (activity) には載せない。あちらは再学習の教師データを選別するための
-- 記録で、会話とは別物。混ぜると「誰がどれだけ直したか」の集計に会話が混ざる。

CREATE TABLE comments (
  id          TEXT PRIMARY KEY,
  project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  canvas_id   TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
  -- 注記を名指しする時に使う。null ならコマ全体への話。
  -- 注記が消えてもコメントは残す (FK を張らない) — 「この字は消していい」という
  -- やり取りの跡が、消した瞬間に消えるのはおかしいため。
  target_kind TEXT,                        -- 'char' | 'kao' | NULL
  target_id   TEXT,
  user_id     TEXT NOT NULL REFERENCES users(id),
  body        TEXT NOT NULL,
  -- 「ここを見てほしい」。コマ単位の needs_review より細かい粒度で、
  -- 段階 (canvases.status) とは独立に立てられる。
  asks_help   INTEGER NOT NULL DEFAULT 0,
  -- 片付いたら閉じる。**削除はしない** — やり取りは後から読む文脈になる。
  resolved_at TEXT,
  resolved_by TEXT REFERENCES users(id),
  created_at  TEXT NOT NULL
);

-- エディタで 1 コマ分を古い順に読む
CREATE INDEX idx_comments_canvas ON comments(canvas_id, created_at);
-- 未解決の添削希望をプロジェクト横断で拾う (レビューの画面)
CREATE INDEX idx_comments_help ON comments(project_id, asks_help, resolved_at);

-- あっぱれ (他者の注記への賛意)。
--
-- **点にはしない。表示だけ** (§3.3)。点にすると相互に押し合う談合が発生し、
-- ランキングが機能しなくなる。集計 (contributions) はこの表を一切見ない。
CREATE TABLE praises (
  project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  canvas_id   TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
  target_kind TEXT NOT NULL,               -- 'char' | 'kao' | 'canvas'
  target_id   TEXT NOT NULL,
  user_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  TEXT NOT NULL,
  -- 1 人 1 回。**二重に押せないことを DB で保証する** (数を意味のある値に保つ)
  PRIMARY KEY (target_kind, target_id, user_id)
);

CREATE INDEX idx_praises_canvas ON praises(canvas_id);
