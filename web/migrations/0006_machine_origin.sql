-- 0005: chars に「モデルが何と読んだか」を残す (docs/DATA_MODEL.md)
--
-- 人が「侯」→「候」と直すと chars.text が上書きされ、**モデルの出力は chars から消えていた**。
-- 残っていたのは activity.before_json だけ。
--
-- これが問題なのは、再学習でいちばん価値があるのが**「モデルの出力と正解の対」**だから。
-- 単なる正解ラベルより「どこをどう間違えたか」の対が効く。花押で草名・影字を
-- rejected として残しているのと同じ発想を、文字の読みにも入れる。
--
-- そして activity には刈り込みの仕組みが無く無制限に増える。**教師データの核心を
-- 運用ログに依存させたままにすると、「重いから古い履歴を消そう」となった瞬間に失われる。**
-- そこで chars 自身に持たせる。
--
-- 埋め戻し:
--   provenance = 'auto' | 'imported' の行は現在値がそのまま機械の値なので、下の UPDATE で埋まる。
--   既に人が直した行 (fixed / rejected) は activity から遡るしかない。
--   → scripts/backfill_machine_origin.mjs (**履歴が残っているうちにしか実行できない**)

-- モデルが出した読み。
-- **人が直しても二度と書き換えない** (storage/d1/annotations.ts の updateChar は auto_* に触らない)。
-- NULL = 機械由来ではない (人が手で足した文字) か、履歴から復元できなかった行。
-- 空文字 '' は「モデルは検出したが読みを出さなかった」で、NULL とは意味が違う。
ALTER TABLE chars ADD COLUMN auto_text TEXT;

-- 人が矩形を動かした場合の、**動かす前 (= モデルが出した) 位置**。
-- 動かしていなければ NULL — 現在値がそのまま機械の値なので、二重に持たない。
-- 4 列とも同時に入るか同時に NULL。判定は auto_x1 の有無で足りる。
ALTER TABLE chars ADD COLUMN auto_x1 INTEGER;
ALTER TABLE chars ADD COLUMN auto_y1 INTEGER;
ALTER TABLE chars ADD COLUMN auto_x2 INTEGER;
ALTER TABLE chars ADD COLUMN auto_y2 INTEGER;

-- 未検証の行は現在値がそのまま機械の値。ここで埋めておけば、この先の
-- 「人が初めて直す」で auto_text が確定した状態から始められる。
-- auto_text IS NULL の条件は保険 (migration は一度しか流れないが、二度流しても壊れない形にしておく)。
UPDATE chars
   SET auto_text = text
 WHERE provenance IN ('auto', 'imported')
   AND auto_text IS NULL;

-- ★ 誤りの対だけを抜く。「モデルが間違えて人が直した文字」が 1 本のインデックスで引ける。
--   再学習で最も効く部分集合なので、全表走査にしない。部分インデックスなので
--   直っていない大多数の行は載らず、容量もほとんど食わない。
CREATE INDEX idx_chars_corrected ON chars(project_id, text)
  WHERE auto_text IS NOT NULL AND auto_text <> text;
