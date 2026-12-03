-- 0015: プロジェクトごとに、花押（kaos 層）の呼び名・属性欄・却下理由を選べるようにする
--
-- docs/usability/2026-09-personas.md S-11 と docs/WHY_NOT_CVAT.md §3 C6 への対応。
-- kaos 層は「矩形 + 自由文字列の属性」という汎用の形をしているが（docs/DATA_MODEL.md）、
-- 画面の文言（ツール名・パネル見出し・却下理由）は花押専用の文字列が 28 箇所コードに
-- 直書きされていた。そのため顔検出など別タスクに転用すると「草名」「影字」
-- 「人物（差出人）」のような花押研究者にしか通じない語がそのまま出ていた
-- (docs/usability/2026-09-face-dataset.md §3.2)。
--
-- **NULL = 未設定 = 花押の従来文言のまま。** 0014 の facets のように「既定値の文字列」を
-- 列にそのまま書き込む方式ではなく、あえて NULL を既定にした。
-- 画面側は「NULL なら 1 バイトも変えずに元のハードコード文言を出す」経路と
-- 「設定されていれば汎用のテンプレート文言で組み立てる」経路を分けて持つ
-- (web/src/domain/vocabulary.ts)。理由は英語の冠詞・大文字小文字が文脈ごとに違うため
-- (例: "Draw kaō box" は小文字、"Kaō boxes" は文頭で大文字、"This is not a kaō" は冠詞付き)
-- で、1 つの {obj} プレースホルダをどの既定値で埋めても全箇所が元の文言と
-- バイト単位で一致することは作れない。NULL 判定で経路を分けるほうが安全。
--
-- 日本語・英語の両方を画面（next-intl）にそのまま出すので、値は {"ja":..., "en":...} の
-- JSON オブジェクト（却下理由だけは配列）で持つ。0014 の facets と同じく、
-- 中身のチェックは付けずアプリ側 (API route) で検証する。
--
-- 本番には花押プロジェクトが 1 件あるだけ (123 史料 / 393 コマ / 花押 419 件)。
-- SQLite の ALTER TABLE ADD COLUMN はスキーマ変更のみで既存行を書き換えないため、
-- このプロジェクトの見た目は適用前後で一切変わらない。
ALTER TABLE projects ADD COLUMN object_label TEXT;
ALTER TABLE projects ADD COLUMN person_label TEXT;
ALTER TABLE projects ADD COLUMN person_placeholder TEXT;
ALTER TABLE projects ADD COLUMN reject_reasons TEXT;
