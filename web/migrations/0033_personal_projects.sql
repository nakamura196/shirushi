-- Personal projects and collection projects (anno merge, step 2).
--
-- personal_of    : the user id this project is the personal project of. One per user
--                  (created on first use of /open, private). NULL for ordinary projects.
-- collection_url : the IIIF Collection URL this project was opened from. One per
--                  (owner, collection). NULL for ordinary projects.
--
-- Both are partial unique indexes, so only the few rows that use them are indexed
-- (no extra write for ordinary projects) and a concurrent first use cannot create twins.
ALTER TABLE projects ADD COLUMN personal_of TEXT;
ALTER TABLE projects ADD COLUMN collection_url TEXT;
CREATE UNIQUE INDEX idx_projects_personal ON projects(personal_of) WHERE personal_of IS NOT NULL;
CREATE UNIQUE INDEX idx_projects_collection ON projects(owner_id, collection_url) WHERE collection_url IS NOT NULL;
