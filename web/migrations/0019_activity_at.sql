-- 0019: 未読数を「既読位置より後の、人の動き」だけから数えるための索引
--
-- 未読数 (storage/d1/notifications.ts の countUnreadByProject) はヘッダに出るので、
-- ページを開き直すたびに走る。これまでは時刻で絞れず、プロジェクトの activity を
-- 毎回すべて読んでいた (一括投入後の本番で 1 回 約 2 万行、2026-10-04)。
--
-- **部分索引にして、機械がまとめて書いた記録 (一括投入・控え・推論) を入れない。**
-- 通知はこれらを数えない (notifications.ts の HUMAN_KIND。条件は一字一句そろえる)。
-- 索引に入れないので、一括投入の書き込み行数も増えない。増えるのは人の作業 1 件につき 1 行。
CREATE INDEX idx_activity_human_at ON activity(project_id, at)
  WHERE kind NOT IN ('canvas.import', 'canvas.snapshot', 'canvas.infer');
