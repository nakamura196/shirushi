-- 0027: コマの削除の記録 (canvas_tombstones) と、変更の取り出し用の索引
--
-- 外部のシステムが「前回から変わったコマだけ」を取りに来る (GET .../export-profiles/{id}/pages)。
-- 字・領域・段階の変更は、どれも canvases.updated_at を進める (storage/d1 の countStatements ほか)
-- ので、コマ単位の更新時刻だけで変更が分かる。分からないのは「消えたコマ」だけなので、
-- 削除のときだけ記録を残す。字ごとの削除記録は要らない (コマの行を丸ごと取り直すため)。
--
-- 記録はトリガで書く。コマを消す道は複数ある (コマ・史料・プロジェクトの削除) ので、
-- アプリ側で書くと取りこぼす。時刻は canvases.updated_at と同じ形 (ISO 8601 の UTC、ミリ秒つき) にして、
-- 文字列のまま大小を比べられるようにする。
--
-- 同じ id のコマを入れ直したとき (再取り込み) は、記録を上書きする。読む側は「生きているコマ」を優先する。
CREATE TABLE canvas_tombstones (
  canvas_id  TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  deleted_at TEXT NOT NULL
);

CREATE INDEX idx_canvas_tombstones_project ON canvas_tombstones (project_id, deleted_at, canvas_id);

CREATE TRIGGER trg_canvases_tombstone AFTER DELETE ON canvases
BEGIN
  INSERT OR REPLACE INTO canvas_tombstones (canvas_id, project_id, deleted_at)
  VALUES (OLD.id, OLD.project_id, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

-- 変更の取り出し (project_id, updated_at, id の順) を索引で引く
CREATE INDEX idx_canvases_project_updated ON canvases (project_id, updated_at, id);
