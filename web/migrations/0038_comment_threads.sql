-- 保留への返信 (reply threads on holds)。
--
-- 保留 (asks_help=1 のコメント) は、これまで「立てる」「解く」しかできなかった。
-- 答える側が返す手段がなく、立てた人も答えが付いたことに気づけない。
-- そこで同じ comments 表に返信を載せる。**表を分けない**: 返信もコマのコメントなので、
-- 既存の一覧・通知 (notifications.ts が comments から導く) にそのまま現れる。
--
-- - parent_id: 返信 → 元の保留 (root) の id。root は NULL。**スレッドは 1 段だけ**。
--   親が消えたら返信も消す (アプリ側で行う。FK を張らないのは 0005 と同じ理由で、
--   既存行を書き換えずに列を足すだけに留めるため)。
-- - resolution: 解いたときの一行 (「どう決めたか」)。開き直したら消す。
-- - comment_reads: スレッドごとの既読位置。notification_reads (0007) と同じく
--   「どこまで読んだか」だけを持ち、未読かどうかは読むときに導く。
--   書き込み時に人数分の行をばら撒かない理由も 0007 と同じ。

ALTER TABLE comments ADD COLUMN parent_id TEXT;
ALTER TABLE comments ADD COLUMN resolution TEXT;

-- 返信を親ごとに古い順で引く (未読の判定・スレッド表示)
CREATE INDEX idx_comments_parent ON comments(parent_id, created_at) WHERE parent_id IS NOT NULL;

CREATE TABLE comment_reads (
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- root コメントの id (スレッド単位)
  comment_id TEXT NOT NULL,
  read_at    TEXT NOT NULL,
  PRIMARY KEY (user_id, comment_id)
);
