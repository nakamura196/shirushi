-- 0030: 校異の確認の進み具合を、前もって数えておく (docs/notes/koui-review.md、2026-11-13)
--
-- これまでは入口 (KouiHome) を開くたびに、確かめた行 (provenance が fixed / rejected) を 2〜3 回なめていた。
-- 全帖で確かめた行が約 38 万になると、1 回の表示で約 100 万行を読む (D1 の読み取りの無料枠は 1 日 500 万行)。
-- そこで、字を書き換えるたびに、そのコマの分だけ数え直して控える (d1/kouiTally.ts)。
--
-- (1) コマの表に「確かめた行」「直した行」を足す。コマの行数 (n_chars) と同じ文で数え直すので、
--     書き込みの行数は増えない。数え直すのはどのプロジェクトでも同じ。
-- (2) 「コマ × 日 (日本時間) × 人」の件数の表。週・月の棒、順位、人ごとの件数はここから出す。
--     人と日は字の最後の更新者・更新時刻 (今までの数え方と同じ)。校異のプロジェクトだけに書く。
--     user_id は更新者が無い字で '' (主キーに NULL を入れない)。
--
-- 既存の分は、校異のプロジェクトだけここで数え入れる (字を 1 回なめる。書くのはコマの数 + 件数の表の行の数)。
-- ほかのプロジェクトのコマの 2 つの欄は 0 のまま始まり、そのコマに次に書き込んだときに正しくなる
-- (校異の画面のほかは、まだこの欄を読まない)。後から校異に切り替えたプロジェクトは、
-- 切り替えたときに数え入れる (d1/projects.ts)。
ALTER TABLE canvases ADD COLUMN n_checked INTEGER NOT NULL DEFAULT 0;
ALTER TABLE canvases ADD COLUMN n_changed INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS koui_tally (
  canvas_id  TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL,
  day        TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  checked    INTEGER NOT NULL,
  changed    INTEGER NOT NULL,
  last_at    TEXT NOT NULL,
  PRIMARY KEY (canvas_id, day, user_id)
);
CREATE INDEX IF NOT EXISTS idx_koui_tally_project ON koui_tally (project_id, day);

UPDATE canvases SET
  n_checked = (SELECT COUNT(*) FROM chars ch
                WHERE ch.canvas_id = canvases.id AND ch.provenance IN ('fixed', 'rejected')),
  n_changed = (SELECT COUNT(*) FROM chars ch
                WHERE ch.canvas_id = canvases.id AND ch.provenance IN ('fixed', 'rejected')
                  AND (ch.text <> COALESCE(ch.auto_text, ch.text) OR ch.provenance = 'rejected'))
WHERE project_id IN (SELECT id FROM projects WHERE workflow = 'koui');

INSERT INTO koui_tally (canvas_id, project_id, day, user_id, checked, changed, last_at)
SELECT ch.canvas_id, ch.project_id, date(ch.updated_at, '+9 hours'), COALESCE(ch.updated_by, ''),
       COUNT(*), SUM(ch.text <> COALESCE(ch.auto_text, ch.text) OR ch.provenance = 'rejected'),
       MAX(ch.updated_at)
  FROM chars ch
 WHERE ch.project_id IN (SELECT id FROM projects WHERE workflow = 'koui')
   AND ch.provenance IN ('fixed', 'rejected')
 GROUP BY ch.canvas_id, date(ch.updated_at, '+9 hours'), COALESCE(ch.updated_by, '');
