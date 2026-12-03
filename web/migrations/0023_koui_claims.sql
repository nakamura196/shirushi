-- 0023: 校異の確認の「作業中」の札 (docs/notes/koui-review.md、2026-11-05)
--
-- 頁 (コマ) を開いた人が札を持つ。札は claimed_at から 30 分で切れる (切れた札は消さずに無視する)。
-- 「続きから始める」は、他の人の切れていない札がある頁を飛ばす。確認画面は、他の人の札がある頁を
-- 開いたときに知らせる。リアルタイムの共同編集はしない。頁ごとに人を分けて、ぶつからないようにする。
--
-- 新しい表を足すだけなので、既存の行は 1 行も書き換わらない。札 1 枚 = 1 行、頁を開いている間に
-- 数分おきに 1 行を書き直すだけなので、書き込みの量は小さい。
CREATE TABLE IF NOT EXISTS koui_claims (
  canvas_id  TEXT PRIMARY KEY REFERENCES canvases(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  claimed_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_koui_claims_project ON koui_claims (project_id, claimed_at);
