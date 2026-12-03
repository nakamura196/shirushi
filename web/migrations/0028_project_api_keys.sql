-- プロジェクトの連携用キー。
--
-- 人 (users) ではなくプロジェクトに付く API キー。外のシステムがこのプロジェクトを
-- 読み取るためのもの。発行した人が抜けても、キーは止まらない。
-- できるのは、そのプロジェクトを閲覧者 (viewer) として読むことだけ。書き込みはできない。
-- 平文は発行の応答でしか見せない。持つのは SHA-256 だけ (lib/apikey.ts)。
CREATE TABLE project_api_keys (
  id           TEXT PRIMARY KEY,
  project_id   TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name         TEXT NOT NULL DEFAULT '',
  prefix       TEXT NOT NULL,
  key_hash     TEXT NOT NULL UNIQUE,
  -- 発行した人。抜けても (users から消えても) キーは残す。
  created_by   TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at   TEXT NOT NULL,
  last_used_at TEXT
);
CREATE INDEX idx_project_api_keys_project ON project_api_keys(project_id);
