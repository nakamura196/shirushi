-- 0041: canvas_views, who has looked at which canvas
--
-- `activity` records changes only. When a reviewer looks at an image and finds nothing to fix, nothing is
-- written, so "checked, nothing to change" and "never opened" cannot be told apart afterwards.
--
-- Not a new kind in `activity`: that table feeds the contribution counts, "last activity" and the
-- notifications, and all of them would have to learn to skip it.
--
-- One row per canvas and person (updated in place), so it does not grow with every visit.
-- No extra index: writes are billed per row including indexes, and the listing reads one project at a time.
--
-- Additive. Apply it BEFORE deploying the code: deleting a canvas, source or project also deletes from here.
CREATE TABLE IF NOT EXISTS canvas_views (
  project_id TEXT NOT NULL,
  canvas_id  TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
  user_id    TEXT NOT NULL,
  first_at   TEXT NOT NULL,
  last_at    TEXT NOT NULL,
  n          INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (project_id, canvas_id, user_id)
) WITHOUT ROWID;
