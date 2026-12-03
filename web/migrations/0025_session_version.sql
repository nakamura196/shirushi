-- 0025: ログアウトしたら、その人の発行済みの Cookie をすべて無効にする
--
-- Cookie は署名だけで確かめていたので、ログアウトしてブラウザから消しても、値を写し取られていれば
-- 使い続けられた。Cookie に発行時の世代番号を入れ、ログアウトで users の番号を 1 つ進める。
-- 番号の違う Cookie は通さない。
--
-- 列を足すだけなので既存の行は書き換わらない。リクエストごとに users は既に読んでいるので、
-- 読み取りも増えない。書き込みはログアウト 1 回につき 1 行。

ALTER TABLE users ADD COLUMN session_version INTEGER NOT NULL DEFAULT 0;
