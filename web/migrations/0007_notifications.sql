-- 通知 (docs/COLLABORATION.md §5-5)。
--
-- **通知そのものは行として持たない。** 持つのは「どこまで読んだか」だけで、
-- 中身は activity と comments から毎回導く。
--
-- 書き込み時に人数分の行をばら撒く (fan-out) 方式にすると、
--   - 注記の編集・承認・コメントのすべての書き込み経路に配布処理が要る
--   - 後から「これも通知したい」と思っても、過去のぶんは二度と作れない
--   - 参加者が増えるほど書き込みが重くなる
-- ここは読み手が少ない (プロジェクトのメンバー数) ので、読む時に引く方が素直。
--
-- 既読の起点が無い人には **メンバーになった日時** を使う。参加前の履歴が
-- 未読として大量に降ってくるのを防ぐため (project_members.added_at)。

CREATE TABLE notification_reads (
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id   TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  -- この時刻より後の動きが未読
  last_read_at TEXT NOT NULL,
  PRIMARY KEY (user_id, project_id)
);
