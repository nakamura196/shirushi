-- 0026: 書き出しの形式 (projects.export_profiles) と、領域ごとの項目の値 (kaos.attrs)
--
-- 1. projects.export_profiles
--    書き出しの表の形をプロジェクトが決める。JSON の配列:
--      [{"id":"...","name":"...","unit":"char"|"region","regionClasses":[...],"skip":[...],
--        "columns":[{"header":"...","source":{"type":"..."}|[{...},{...}]}]}]
--    NULL = 形式なし (今日までと同じ。書き出し画面は JSON Lines だけ)。
--    形の検証は web/src/domain/exportProfile.ts が唯一の規則。
--
-- 2. kaos.attrs
--    領域 (花押などの枠) ごとの項目の値。chars.attrs (0021) と同じ持ち方:
--      {"項目名":"値"} の JSON。NULL = 何も入っていない。空の値と既定値と同じ値は入れない。
--    項目の定義は projects.fields.region (0018 の fields に段 "region" を足すだけで、列は増えない)。
--    索引は張らない (D1 の無料枠は書き込み 1 日 10 万行で、索引も 1 本ごとに数えられるため)。
--
-- 列を足すだけなので、既存の行は 1 行も書き換わらない。
-- 特定のプロジェクトへ形式を自動で入れることもしない (形式は利用者が JSON から読み込む)。
ALTER TABLE projects ADD COLUMN export_profiles TEXT;
ALTER TABLE kaos ADD COLUMN attrs TEXT;
