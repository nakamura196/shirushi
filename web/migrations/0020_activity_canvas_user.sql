-- 0020: 「このコマに自分が関わったか」を 1 行で確かめるための索引
--
-- 未読数 (storage/d1/notifications.ts の countUnreadByProject) は、未読の候補があるコマごとに
-- 「自分がそのコマで人の作業をしたか」を確かめる。これまでは idx_activity_canvas で
-- そのコマの記録を頭から読んでおり、**関わっていないコマほど最後まで読む**ことになった。
-- 一括投入した owner は関わっていないコマが大半なので、本番で 1 回 約 3 万行を読んだ
-- (候補 1,331 件・コマ 113 枚、1 コマあたり約 23 行。2026-10-05)。
--
-- 0019 と同じく部分索引にして、機械がまとめて書いた記録を入れない (条件は HUMAN_KIND と一字一句そろえる)。
-- 一括投入の書き込み行数は増えない。増えるのは人の作業 1 件につき 1 行。
CREATE INDEX idx_activity_human_canvas_user ON activity(canvas_id, user_id)
  WHERE kind NOT IN ('canvas.import', 'canvas.snapshot', 'canvas.infer');
