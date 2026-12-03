-- 0031: levels of the koui cheer-buddy (docs/notes/koui-review.md)
--
-- One row per (project, user). Counts only checked rows (provenance fixed / rejected), never speed.
-- koui_tally attributes a row to the LAST person who edited it, so a user's sum there can fall when
-- someone else re-edits their rows. Levels must never go down, so this table keeps a high-water mark:
-- best_checked (the highest sum seen) and best_level (the highest level reached). Both are stored so a
-- later change of the thresholds (src/domain/koui-level.ts) cannot lower a level already reached.
-- The thresholds below are the ones in KOUI_LEVEL_THRESHOLDS at the time of writing: 0 / 100 / 500 / 2000 / 5000 / 10000.
--
-- hidden = 1: do not show this user on the project page. character: 'sumi' | 'fude' | 'shu' (NULL = seeded by user id).
-- It is updated by d1/kouiTally.ts on every char write; it is never lowered, and per-canvas deletion does not touch it.
CREATE TABLE IF NOT EXISTS koui_level (
  project_id   TEXT NOT NULL,
  user_id      TEXT NOT NULL,
  best_checked INTEGER NOT NULL DEFAULT 0,
  best_level   INTEGER NOT NULL DEFAULT 1,
  hidden       INTEGER NOT NULL DEFAULT 0,
  character    TEXT,
  updated_at   TEXT NOT NULL,
  PRIMARY KEY (project_id, user_id)
);

-- Sums per (project, user) are read on every save.
CREATE INDEX IF NOT EXISTS idx_koui_tally_user ON koui_tally (project_id, user_id);

INSERT INTO koui_level (project_id, user_id, best_checked, best_level, updated_at)
SELECT project_id, user_id, SUM(checked),
       CASE WHEN SUM(checked) >= 10000 THEN 6
            WHEN SUM(checked) >= 5000 THEN 5
            WHEN SUM(checked) >= 2000 THEN 4
            WHEN SUM(checked) >= 500 THEN 3
            WHEN SUM(checked) >= 100 THEN 2
            ELSE 1 END,
       strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  FROM koui_tally
 WHERE user_id <> ''
 GROUP BY project_id, user_id;
