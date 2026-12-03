-- 0022: プロジェクトの作業の型 (projects.workflow)
--
-- NULL = ふつうの編集画面（今日までの挙動）。
-- 'koui' = 校異欄の書き写しを紙面と照らして確かめるプロジェクト。コマを開くと、
--          編集画面ではなく、行ごとに「合っている／直す／消す」を付ける専用の画面になる
--          (docs/notes/koui-review.md)。字 1 個 = 校異欄の 1 行。
--
-- 列を足すだけなので、既存の行は 1 行も書き換わらない。索引は張らない（1 プロジェクトに 1 値）。
ALTER TABLE projects ADD COLUMN workflow TEXT;
