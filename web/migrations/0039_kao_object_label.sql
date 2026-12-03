-- 0039: 語彙の既定を花押専用から中立な「対象」に変えるための、既存プロジェクトの固定
--
-- アプリの既定文言（object_label などが NULL の時）は、花押専用だったものから
-- 中立なものに変わった (web/src/storage/types.ts の DEFAULT_* と messages/*.json):
--   対象の呼び名   花押 / kaō                   → 対象 / object
--   属性欄の見出し 人物（差出人） / Person (sender) → メモ / Memo
--   入力例         例: 足利義満                 → 例: 自由に記入
--   却下理由       草名・影字・その他           → 対象ではない・その他
-- これまで NULL のまま花押の文言で使われてきたプロジェクトが、突然文言を変えられないよう、
-- **花押の領域 (kaos) を持つプロジェクトにだけ**、これまでの語を明示的に書き込む。
-- 値の形は 0015 と同じ ({"ja","en"} の JSON。却下理由だけは配列)。
--
-- 対象を絞る条件:
--   - object_label が未設定
--   - region_classes が未設定（クラスを定義した顔検出などは、クラス名が表示名になるので触らない）
--   - kaos に 1 行でもある（文字だけのプロジェクトや、作ったばかりの空のプロジェクトは
--     新しい中立の既定のままにする）
--
-- **1 本の UPDATE で 4 列を同時に書く。** object_label を別の UPDATE で先に埋めると、
-- 後の UPDATE が対象を拾えなくなるため。各列は COALESCE で「今 NULL の時だけ」書く
-- (利用者が先に個別設定していた列は上書きしない)。
-- 何度流しても同じ結果になる（object_label が埋まれば条件から外れる）。
UPDATE projects
   SET object_label       = '{"ja":"花押","en":"kaō"}',
       person_label       = COALESCE(person_label, '{"ja":"人物（差出人）","en":"Person (sender)"}'),
       person_placeholder = COALESCE(person_placeholder, '{"ja":"例: 足利義満","en":"e.g. Kanazawa Sadaaki"}'),
       reject_reasons     = COALESCE(reject_reasons, '[{"ja":"草名","en":"sōmyō"},{"ja":"影字","en":"kageji"},{"ja":"その他","en":"other"}]')
 WHERE object_label IS NULL
   AND region_classes IS NULL
   AND EXISTS (SELECT 1 FROM kaos WHERE kaos.project_id = projects.id);
