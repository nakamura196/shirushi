-- 0007: kaos に「モデル/インポート元が誰の花押だと言ったか」を残す (docs/DATA_MODEL.md)
--
-- 0006 で chars に入れたのと**まったく同じ仕組み**を kaos にも入れる。
-- 人が person を「足利尊氏」→「足利直義」と直すと kaos.person が上書きされ、
-- **モデルやインポート元が何と言っていたかは kaos から消えていた**。
-- 残っていたのは activity.before_json だけ。
--
-- 花押ではこれが特に効く。既知の系統的な誤検出が 2 つあり (草名 = 自筆の草書署名、
-- 影字 = 紙背からの裏写り)、それは rejected + 理由でハードネガティブとして残している。
-- 人物名の訂正もこれと同じで、**「モデルの出力 → 人の最終値」の対**が再学習に効く。
-- 単なる正解ラベルより「どこをどう間違えたか」が効くから。
--
-- そして activity には刈り込みの仕組みが無く無制限に増える。**教師データの核心を
-- 運用ログに依存させたままにすると、「重いから古い履歴を消そう」となった瞬間に失われる。**
-- そこで kaos 自身に持たせる。
--
-- 埋め戻し:
--   provenance = 'auto' | 'imported' の行は現在値がそのまま機械の値なので、下の UPDATE で埋まる。
--   既に人が直した行 (fixed / rejected) は activity から遡るしかない。
--   → scripts/backfill_machine_origin.mjs (**履歴が残っているうちにしか実行できない**)

-- モデル/インポート元が出した人物名。
-- **人が直しても二度と書き換えない** (storage/d1/annotations.ts の updateKao は auto_* に触らない)。
-- NULL = 機械由来ではない (人が手で足した花押) か、履歴から復元できなかった行。
-- 空文字 '' は「検出はしたが人物名を出さなかった」で、NULL とは意味が違う。
-- 検出器だけを回した場合はこの '' が普通の状態になる。
ALTER TABLE kaos ADD COLUMN auto_person TEXT;

-- 人が矩形を動かした場合の、**動かす前 (= モデルが出した) 位置**。
-- 動かしていなければ NULL — 現在値がそのまま機械の値なので、二重に持たない。
-- 4 列とも同時に入るか同時に NULL。判定は auto_x1 の有無で足りる。
ALTER TABLE kaos ADD COLUMN auto_x1 INTEGER;
ALTER TABLE kaos ADD COLUMN auto_y1 INTEGER;
ALTER TABLE kaos ADD COLUMN auto_x2 INTEGER;
ALTER TABLE kaos ADD COLUMN auto_y2 INTEGER;

-- 未検証の行は現在値がそのまま機械の値。ここで埋めておけば、この先の
-- 「人が初めて直す」で auto_person が確定した状態から始められる。
-- auto_person IS NULL の条件は保険 (migration は一度しか流れないが、二度流しても壊れない形にしておく)。
UPDATE kaos
   SET auto_person = person
 WHERE provenance IN ('auto', 'imported')
   AND auto_person IS NULL;

-- ★ 誤りの対だけを抜く。「モデルが別人だと言って人が直した花押」が 1 本のインデックスで引ける。
--   idx_chars_corrected (0006) と同じ形。部分インデックスなので直っていない大多数の行は
--   載らず、容量もほとんど食わない。
--
--   もう一方の誤り = 草名・影字の却下は、person が変わらないままなのでここには載らない。
--   そちらは既存の idx_kaos_provenance (project_id, provenance) で引ける。
--   **この 2 本で「人物名の取り違え」と「そもそも花押ではない」の両方が引ける**、が狙い。
CREATE INDEX idx_kaos_corrected ON kaos(project_id, person)
  WHERE auto_person IS NOT NULL AND auto_person <> person;
