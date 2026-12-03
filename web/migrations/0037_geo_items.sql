-- 0037: place-point review (projects.workflow = 'geo'), docs/design/geo-review.md
--
-- One row per place item (a shrine or temple name with a map point), not a canvas or a char:
-- the coordinates are lat/lon, not pixels. `auto_*` keeps what the script chose, `lat/lon/source`
-- is the current value, `provenance` says whether a person fixed it, `revision` is the stale-save guard.
-- projects.workflow is a plain TEXT column (0022, no CHECK), so 'geo' needs no schema change.
--
-- New tables only; no existing row is rewritten.
CREATE TABLE IF NOT EXISTS geo_items (
  id          TEXT PRIMARY KEY,
  project_id  TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  item_key    TEXT NOT NULL,
  grp         TEXT NOT NULL,
  seq         INTEGER NOT NULL,
  name        TEXT NOT NULL,
  detail      TEXT,
  terms       TEXT,
  c_lat REAL, c_lon REAL,
  candidates  TEXT,
  auto_status TEXT,
  auto_lat REAL, auto_lon REAL, auto_source TEXT,
  lat REAL, lon REAL, source TEXT,
  site        TEXT,
  note        TEXT,
  provenance  TEXT NOT NULL DEFAULT 'imported',
  revision    INTEGER NOT NULL DEFAULT 0,
  updated_by  TEXT,
  updated_at  TEXT,
  UNIQUE (project_id, item_key)
);
CREATE INDEX IF NOT EXISTS idx_geo_items_order ON geo_items (project_id, seq);
CREATE INDEX IF NOT EXISTS idx_geo_items_prov  ON geo_items (project_id, provenance, auto_status);

-- Work-in-progress claim, one per item (koui claims are per page). Expires after 30 minutes;
-- an expired row is ignored, not deleted.
CREATE TABLE IF NOT EXISTS geo_claims (
  item_id    TEXT PRIMARY KEY REFERENCES geo_items(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  claimed_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_geo_claims_project ON geo_claims (project_id, claimed_at);
