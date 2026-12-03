-- 0002: レビュー・ワークフローと貢献集計の下地 (docs/COLLABORATION.md §2, §3)
--
-- Scripto (Omeka S) の「翻刻者は完了を *申告* できるが、*承認* はできない」を持ち込む。
-- これまでの done は editor なら誰でも立てられる旗だったので、
--   done      → approved      (reviewer / owner だけが立てられる)
--   (新設)    → needs_review  (editor が「見てください」と申告する)
-- に読み替える。
--
-- これは体裁の話ではなく、**書き出しの選別**のために要る。承認の段があって初めて
-- export が「承認済みコマの fixed だけを正例にする」を書ける (§2.1)。
-- そして §3 のゲーミフィケーションは、この承認を加点イベントにすることで
-- 「量を稼いでも承認されなければ点にならない」を成立させる。

UPDATE canvases SET status = 'approved' WHERE status = 'done';

-- 誰がいつ承認したか。status 列だけでは承認者を追えない。
-- (activity にも canvas.approve として残るが、現在値を引くのに履歴を舐めたくない)
ALTER TABLE canvases ADD COLUMN reviewed_by TEXT;
ALTER TABLE canvases ADD COLUMN reviewed_at TEXT;

-- 貢献集計 (ランキング・レベル) の前提。
-- 既存の idx_activity_project は (project_id, id DESC) なので、
-- 「この人がこのプロジェクトで何をしたか」は全走査になってしまう。
CREATE INDEX idx_activity_user ON activity(project_id, user_id, id DESC);

-- project_members.role は TEXT なので 'reviewer' の追加にスキーマ変更は要らない。
-- 順位は viewer < editor < reviewer < owner (src/auth/index.ts と src/lib/api.ts の RANK)。
