-- 0009: 「生成 AI が後から検証した結果」を一級市民にする (docs/CONFIDENCE.md §4)
--
-- 花押の判定には**段階がある**。実データを入れて初めて、いまの持ち方が
-- 段階を潰していることが分かった:
--
--   1. 検出器が矩形を出した           … provenance = auto / imported
--   2. 検出器の確信度                  … det_score
--   3. **生成 AI が後から検証した**     … ← 置き場が無く、note に文字列で押し込んでいた
--   4. 人が確認した                    … provenance = fixed / rejected + note (却下理由)
--   5. 監督者がコマ全体を承認した       … canvases.status = approved
--
-- 3 を `note` に `[not_kao] 理由…` の形で埋めると、次の 2 つが壊れる:
--
--   - **絞り込めない。** 「AI は非花押と言っているが人はまだ見ていない」は
--     レビューで最初に見るべき行列なのに、LIKE 検索でしか取れない
--   - **人の却下理由と混ざる。** 4 の「草名」「影字」と 3 の説明文が同じ欄に入り、
--     どちらが人の判断でどちらが機械の意見か区別できなくなる
--
-- **機械の意見で自動確定はしない** (CONFIDENCE.md §1)。ここに入れるのは
-- 人が判断するための材料であって、判定ではない。だから provenance には触らない。

-- 生成 AI の判定。**語彙をタスクに依存させない**: 'accept' | 'reject' | 'uncertain'。
-- NULL = 検証していない。
--
-- 'kao' / 'not_kao' と書きたくなるが、この道具は花押に限らずあらゆる物体検出の校正に
-- 使いたい (docs/TODO.md P)。「その矩形が対象クラスの実例か」は全タスク共通の問いなので、
-- ここは汎用の語にしておく。クラスそのもの (花押 / 印章 / 図像…) は別の軸で持つ。
ALTER TABLE kaos ADD COLUMN machine_verdict TEXT;
-- その判定の確信度 (0-1)。検出器の det_score とは別物なので分けて持つ。
ALTER TABLE kaos ADD COLUMN machine_conf REAL;
-- 理由の文章。**なぜそう判断したか**が人の確認を速くする (「翻刻に花押マーカーが無い」等)。
ALTER TABLE kaos ADD COLUMN machine_reason TEXT;
-- 誰が検証したか (モデル名・エージェント名)。後から精度を評価するために要る。
ALTER TABLE kaos ADD COLUMN machine_by TEXT;
ALTER TABLE kaos ADD COLUMN machine_at TEXT;

-- 埋め戻し: 既に note に `[verdict] 理由…` の形で入っているものを列へ移す。
-- 一括投入 (cli) がこの形で書いていたので、形が決まっている行だけを対象にする。
UPDATE kaos
   SET machine_verdict = CASE
         WHEN note LIKE '[kao]%'       THEN 'accept'
         WHEN note LIKE '[not_kao]%'   THEN 'reject'
         WHEN note LIKE '[uncertain]%' THEN 'uncertain'
       END,
       machine_reason = TRIM(SUBSTR(note, INSTR(note, ']') + 1)),
       machine_by = 'llm-recheck'
 WHERE machine_verdict IS NULL
   AND (note LIKE '[kao]%' OR note LIKE '[not_kao]%' OR note LIKE '[uncertain]%');

-- 移し終わったら note を空にする。**note は人が書く欄に戻す** —
-- 機械の意見が残っていると、人の却下理由と見分けが付かないままになる。
UPDATE kaos SET note = NULL WHERE machine_verdict IS NOT NULL AND note LIKE '[%]%';

-- 「AI が否定していて人がまだ見ていない」を引くための索引。
-- レビューで最初に開く行列なので、プロジェクト単位で引けるようにする。
CREATE INDEX IF NOT EXISTS idx_kaos_machine
    ON kaos(project_id, machine_verdict, provenance);
