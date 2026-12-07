-- 2026-12-08: Library performance projection columns, partial/composite indexes,
-- trigger sync, library_members PK optimization, and quality governance columns.
-- Apply once after backing up D1 (`wrangler d1 export ...`).

-- 1. Lightweight projection columns on library_metadata (avoids scanning 7 source tables + content Blobs)
ALTER TABLE library_metadata ADD COLUMN source_title TEXT NOT NULL DEFAULT '';
ALTER TABLE library_metadata ADD COLUMN content_preview TEXT NOT NULL DEFAULT '';
ALTER TABLE library_metadata ADD COLUMN source_url TEXT;
ALTER TABLE library_metadata ADD COLUMN source_created_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE library_metadata ADD COLUMN source_updated_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE library_metadata ADD COLUMN source_archived INTEGER NOT NULL DEFAULT 0;
ALTER TABLE library_metadata ADD COLUMN effective_archived INTEGER
  GENERATED ALWAYS AS (CASE WHEN source_archived != 0 OR archived != 0 THEN 1 ELSE 0 END) VIRTUAL;
ALTER TABLE library_metadata ADD COLUMN has_decision INTEGER
  GENERATED ALWAYS AS (CASE WHEN length(trim(decision_question)) > 0 THEN 1 ELSE 0 END) VIRTUAL;

-- 2. Ingestion quality gate & content hygiene columns
ALTER TABLE library_metadata ADD COLUMN quality_status TEXT NOT NULL DEFAULT 'allow';
ALTER TABLE library_metadata ADD COLUMN quality_score INTEGER NOT NULL DEFAULT 100;
ALTER TABLE library_metadata ADD COLUMN quality_reasons_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE library_metadata ADD COLUMN content_fingerprint TEXT NOT NULL DEFAULT '';

-- 3. Pause revision bump trigger during one-time backfill so existing revisions stay unchanged
DROP TRIGGER IF EXISTS library_metadata_revision;

-- 4. O(N) per-table backfill using UPDATE ... FROM (never scan library_content in correlated subqueries)
UPDATE library_metadata
SET source_title = s.title,
    content_preview = substr(s.content, 1, 240),
    source_url = s.source_url,
    source_created_at = COALESCE(s.created_at, 0),
    source_updated_at = COALESCE(s.updated_at, 0),
    source_archived = COALESCE(s.archived, 0)
FROM notes s
WHERE library_metadata.kind = 'note' AND library_metadata.item_id = s.id;

UPDATE library_metadata
SET source_title = s.title,
    content_preview = substr(s.content, 1, 240),
    source_url = s.source_url,
    source_created_at = COALESCE(s.created_at, 0),
    source_updated_at = COALESCE(s.updated_at, 0),
    source_archived = (s.status != 'inbox')
FROM inbox_items s
WHERE library_metadata.kind = 'inbox' AND library_metadata.item_id = s.id;

UPDATE library_metadata
SET source_title = s.name,
    content_preview = substr(COALESCE(s.description, ''), 1, 240),
    source_url = s.url,
    source_created_at = COALESCE(s.created_at, 0),
    source_updated_at = COALESCE(s.updated_at, 0),
    source_archived = 0
FROM tools s
WHERE library_metadata.kind = 'tool' AND library_metadata.item_id = CAST(s.id AS TEXT);

UPDATE library_metadata
SET source_title = s.title,
    content_preview = substr(s.prompt, 1, 240),
    source_url = s.source_url,
    source_created_at = COALESCE(s.created_at, 0),
    source_updated_at = COALESCE(s.updated_at, 0),
    source_archived = 0
FROM prompts s
WHERE library_metadata.kind = 'prompt' AND library_metadata.item_id = CAST(s.id AS TEXT);

UPDATE library_metadata
SET source_title = substr(s.content, 1, 80),
    content_preview = substr(s.content, 1, 240),
    source_url = s.source_url,
    source_created_at = COALESCE(s.created_at, 0),
    source_updated_at = COALESCE(s.updated_at, 0),
    source_archived = (s.status = 'discarded')
FROM x_drafts s
WHERE library_metadata.kind = 'inspiration' AND library_metadata.item_id = s.id;

UPDATE library_metadata
SET source_title = s.title,
    content_preview = substr(s.summary, 1, 240),
    source_url = s.public_url,
    source_created_at = COALESCE(s.first_seen_at, 0),
    source_updated_at = COALESCE(s.updated_at, 0),
    source_archived = (s.status != 'active')
FROM knowledge_artifacts s
WHERE library_metadata.kind = 'artifact' AND library_metadata.item_id = s.artifact_key;

UPDATE library_metadata
SET source_title = s.title,
    content_preview = substr(s.content, 1, 240),
    source_url = s.source_url,
    source_created_at = COALESCE(s.published_at, 0),
    source_updated_at = COALESCE(s.updated_at, 0),
    source_archived = (s.deleted_at IS NOT NULL)
FROM posts s
WHERE library_metadata.kind = 'post' AND library_metadata.item_id = s.slug;

-- Restore revision trigger
CREATE TRIGGER library_metadata_revision AFTER UPDATE ON library_metadata
WHEN NEW.revision = OLD.revision BEGIN
  UPDATE library_metadata SET revision = OLD.revision + 1
  WHERE kind = NEW.kind AND item_id = NEW.item_id;
END;

-- 5. Sync triggers for all 7 source tables (preserve revision semantics & narrow posts trigger)
DROP TRIGGER IF EXISTS library_note_insert;
CREATE TRIGGER library_note_insert AFTER INSERT ON notes BEGIN
  INSERT INTO library_metadata(
    kind, item_id, source_title, content_preview, source_url,
    source_created_at, source_updated_at, source_archived
  )
  VALUES (
    'note', CAST(NEW.id AS TEXT), NEW.title, substr(NEW.content, 1, 240), NEW.source_url,
    COALESCE(NEW.created_at, 0), COALESCE(NEW.updated_at, 0), COALESCE(NEW.archived, 0)
  )
  ON CONFLICT(kind, item_id) DO UPDATE SET
    source_title = excluded.source_title,
    content_preview = excluded.content_preview,
    source_url = excluded.source_url,
    source_created_at = excluded.source_created_at,
    source_updated_at = excluded.source_updated_at,
    source_archived = excluded.source_archived;
END;

DROP TRIGGER IF EXISTS library_note_update;
CREATE TRIGGER library_note_update AFTER UPDATE ON notes BEGIN
  INSERT INTO library_metadata(
    kind, item_id, source_title, content_preview, source_url,
    source_created_at, source_updated_at, source_archived
  )
  VALUES (
    'note', CAST(NEW.id AS TEXT), NEW.title, substr(NEW.content, 1, 240), NEW.source_url,
    COALESCE(NEW.created_at, 0), COALESCE(NEW.updated_at, 0), COALESCE(NEW.archived, 0)
  )
  ON CONFLICT(kind, item_id) DO UPDATE SET
    source_title = excluded.source_title,
    content_preview = excluded.content_preview,
    source_url = excluded.source_url,
    source_created_at = excluded.source_created_at,
    source_updated_at = excluded.source_updated_at,
    source_archived = excluded.source_archived,
    revision = revision + 1;
END;

DROP TRIGGER IF EXISTS library_inbox_insert;
CREATE TRIGGER library_inbox_insert AFTER INSERT ON inbox_items BEGIN
  INSERT INTO library_metadata(
    kind, item_id, source_title, content_preview, source_url,
    source_created_at, source_updated_at, source_archived
  )
  VALUES (
    'inbox', CAST(NEW.id AS TEXT), NEW.title, substr(NEW.content, 1, 240), NEW.source_url,
    COALESCE(NEW.created_at, 0), COALESCE(NEW.updated_at, 0), (NEW.status != 'inbox')
  )
  ON CONFLICT(kind, item_id) DO UPDATE SET
    source_title = excluded.source_title,
    content_preview = excluded.content_preview,
    source_url = excluded.source_url,
    source_created_at = excluded.source_created_at,
    source_updated_at = excluded.source_updated_at,
    source_archived = excluded.source_archived;
END;

DROP TRIGGER IF EXISTS library_inbox_update;
CREATE TRIGGER library_inbox_update AFTER UPDATE ON inbox_items BEGIN
  INSERT INTO library_metadata(
    kind, item_id, source_title, content_preview, source_url,
    source_created_at, source_updated_at, source_archived
  )
  VALUES (
    'inbox', CAST(NEW.id AS TEXT), NEW.title, substr(NEW.content, 1, 240), NEW.source_url,
    COALESCE(NEW.created_at, 0), COALESCE(NEW.updated_at, 0), (NEW.status != 'inbox')
  )
  ON CONFLICT(kind, item_id) DO UPDATE SET
    source_title = excluded.source_title,
    content_preview = excluded.content_preview,
    source_url = excluded.source_url,
    source_created_at = excluded.source_created_at,
    source_updated_at = excluded.source_updated_at,
    source_archived = excluded.source_archived,
    revision = revision + 1;
END;

DROP TRIGGER IF EXISTS library_tool_insert;
CREATE TRIGGER library_tool_insert AFTER INSERT ON tools BEGIN
  INSERT INTO library_metadata(
    kind, item_id, source_title, content_preview, source_url,
    source_created_at, source_updated_at, source_archived
  )
  VALUES (
    'tool', CAST(NEW.id AS TEXT), NEW.name, substr(COALESCE(NEW.description, ''), 1, 240), NEW.url,
    COALESCE(NEW.created_at, 0), COALESCE(NEW.updated_at, 0), 0
  )
  ON CONFLICT(kind, item_id) DO UPDATE SET
    source_title = excluded.source_title,
    content_preview = excluded.content_preview,
    source_url = excluded.source_url,
    source_created_at = excluded.source_created_at,
    source_updated_at = excluded.source_updated_at,
    source_archived = excluded.source_archived;
END;

DROP TRIGGER IF EXISTS library_tool_update;
CREATE TRIGGER library_tool_update AFTER UPDATE ON tools BEGIN
  INSERT INTO library_metadata(
    kind, item_id, source_title, content_preview, source_url,
    source_created_at, source_updated_at, source_archived
  )
  VALUES (
    'tool', CAST(NEW.id AS TEXT), NEW.name, substr(COALESCE(NEW.description, ''), 1, 240), NEW.url,
    COALESCE(NEW.created_at, 0), COALESCE(NEW.updated_at, 0), 0
  )
  ON CONFLICT(kind, item_id) DO UPDATE SET
    source_title = excluded.source_title,
    content_preview = excluded.content_preview,
    source_url = excluded.source_url,
    source_created_at = excluded.source_created_at,
    source_updated_at = excluded.source_updated_at,
    source_archived = excluded.source_archived,
    revision = revision + 1;
END;

DROP TRIGGER IF EXISTS library_prompt_insert;
CREATE TRIGGER library_prompt_insert AFTER INSERT ON prompts BEGIN
  INSERT INTO library_metadata(
    kind, item_id, source_title, content_preview, source_url,
    source_created_at, source_updated_at, source_archived
  )
  VALUES (
    'prompt', CAST(NEW.id AS TEXT), NEW.title, substr(NEW.prompt, 1, 240), NEW.source_url,
    COALESCE(NEW.created_at, 0), COALESCE(NEW.updated_at, 0), 0
  )
  ON CONFLICT(kind, item_id) DO UPDATE SET
    source_title = excluded.source_title,
    content_preview = excluded.content_preview,
    source_url = excluded.source_url,
    source_created_at = excluded.source_created_at,
    source_updated_at = excluded.source_updated_at,
    source_archived = excluded.source_archived;
END;

DROP TRIGGER IF EXISTS library_prompt_update;
CREATE TRIGGER library_prompt_update AFTER UPDATE ON prompts BEGIN
  INSERT INTO library_metadata(
    kind, item_id, source_title, content_preview, source_url,
    source_created_at, source_updated_at, source_archived
  )
  VALUES (
    'prompt', CAST(NEW.id AS TEXT), NEW.title, substr(NEW.prompt, 1, 240), NEW.source_url,
    COALESCE(NEW.created_at, 0), COALESCE(NEW.updated_at, 0), 0
  )
  ON CONFLICT(kind, item_id) DO UPDATE SET
    source_title = excluded.source_title,
    content_preview = excluded.content_preview,
    source_url = excluded.source_url,
    source_created_at = excluded.source_created_at,
    source_updated_at = excluded.source_updated_at,
    source_archived = excluded.source_archived,
    revision = revision + 1;
END;

DROP TRIGGER IF EXISTS library_inspiration_insert;
CREATE TRIGGER library_inspiration_insert AFTER INSERT ON x_drafts BEGIN
  INSERT INTO library_metadata(
    kind, item_id, source_title, content_preview, source_url,
    source_created_at, source_updated_at, source_archived
  )
  VALUES (
    'inspiration', CAST(NEW.id AS TEXT), substr(NEW.content, 1, 80), substr(NEW.content, 1, 240), NEW.source_url,
    COALESCE(NEW.created_at, 0), COALESCE(NEW.updated_at, 0), (NEW.status = 'discarded')
  )
  ON CONFLICT(kind, item_id) DO UPDATE SET
    source_title = excluded.source_title,
    content_preview = excluded.content_preview,
    source_url = excluded.source_url,
    source_created_at = excluded.source_created_at,
    source_updated_at = excluded.source_updated_at,
    source_archived = excluded.source_archived;
END;

DROP TRIGGER IF EXISTS library_inspiration_update;
CREATE TRIGGER library_inspiration_update AFTER UPDATE ON x_drafts BEGIN
  INSERT INTO library_metadata(
    kind, item_id, source_title, content_preview, source_url,
    source_created_at, source_updated_at, source_archived
  )
  VALUES (
    'inspiration', CAST(NEW.id AS TEXT), substr(NEW.content, 1, 80), substr(NEW.content, 1, 240), NEW.source_url,
    COALESCE(NEW.created_at, 0), COALESCE(NEW.updated_at, 0), (NEW.status = 'discarded')
  )
  ON CONFLICT(kind, item_id) DO UPDATE SET
    source_title = excluded.source_title,
    content_preview = excluded.content_preview,
    source_url = excluded.source_url,
    source_created_at = excluded.source_created_at,
    source_updated_at = excluded.source_updated_at,
    source_archived = excluded.source_archived,
    revision = revision + 1;
END;

DROP TRIGGER IF EXISTS library_artifact_insert;
CREATE TRIGGER library_artifact_insert AFTER INSERT ON knowledge_artifacts BEGIN
  INSERT INTO library_metadata(
    kind, item_id, source_title, content_preview, source_url,
    source_created_at, source_updated_at, source_archived
  )
  VALUES (
    'artifact', CAST(NEW.artifact_key AS TEXT), NEW.title, substr(NEW.summary, 1, 240), NEW.public_url,
    COALESCE(NEW.first_seen_at, 0), COALESCE(NEW.updated_at, 0), (NEW.status != 'active')
  )
  ON CONFLICT(kind, item_id) DO UPDATE SET
    source_title = excluded.source_title,
    content_preview = excluded.content_preview,
    source_url = excluded.source_url,
    source_created_at = excluded.source_created_at,
    source_updated_at = excluded.source_updated_at,
    source_archived = excluded.source_archived;
END;

DROP TRIGGER IF EXISTS library_artifact_update;
CREATE TRIGGER library_artifact_update AFTER UPDATE ON knowledge_artifacts BEGIN
  INSERT INTO library_metadata(
    kind, item_id, source_title, content_preview, source_url,
    source_created_at, source_updated_at, source_archived
  )
  VALUES (
    'artifact', CAST(NEW.artifact_key AS TEXT), NEW.title, substr(NEW.summary, 1, 240), NEW.public_url,
    COALESCE(NEW.first_seen_at, 0), COALESCE(NEW.updated_at, 0), (NEW.status != 'active')
  )
  ON CONFLICT(kind, item_id) DO UPDATE SET
    source_title = excluded.source_title,
    content_preview = excluded.content_preview,
    source_url = excluded.source_url,
    source_created_at = excluded.source_created_at,
    source_updated_at = excluded.source_updated_at,
    source_archived = excluded.source_archived,
    revision = revision + 1;
END;

DROP TRIGGER IF EXISTS library_post_insert;
CREATE TRIGGER library_post_insert AFTER INSERT ON posts BEGIN
  INSERT INTO library_metadata(
    kind, item_id, source_title, content_preview, source_url,
    source_created_at, source_updated_at, source_archived
  )
  VALUES (
    'post', CAST(NEW.slug AS TEXT), NEW.title, substr(NEW.content, 1, 240), NEW.source_url,
    COALESCE(NEW.published_at, 0), COALESCE(NEW.updated_at, 0), (NEW.deleted_at IS NOT NULL)
  )
  ON CONFLICT(kind, item_id) DO UPDATE SET
    source_title = excluded.source_title,
    content_preview = excluded.content_preview,
    source_url = excluded.source_url,
    source_created_at = excluded.source_created_at,
    source_updated_at = excluded.source_updated_at,
    source_archived = excluded.source_archived;
END;

-- Keep narrow column list so view_count updates never touch library_metadata
DROP TRIGGER IF EXISTS library_post_update;
CREATE TRIGGER library_post_update
AFTER UPDATE OF slug, title, content, description, category, tags, status, source_url, is_hidden, deleted_at ON posts
BEGIN
  INSERT INTO library_metadata(
    kind, item_id, source_title, content_preview, source_url,
    source_created_at, source_updated_at, source_archived
  )
  VALUES (
    'post', CAST(NEW.slug AS TEXT), NEW.title, substr(NEW.content, 1, 240), NEW.source_url,
    COALESCE(NEW.published_at, 0), COALESCE(NEW.updated_at, 0), (NEW.deleted_at IS NOT NULL)
  )
  ON CONFLICT(kind, item_id) DO UPDATE SET
    source_title = excluded.source_title,
    content_preview = excluded.content_preview,
    source_url = excluded.source_url,
    source_created_at = excluded.source_created_at,
    source_updated_at = excluded.source_updated_at,
    source_archived = excluded.source_archived,
    revision = revision + 1;
END;

-- 6. Partial & composite indexes (leading equality columns + != predicates guarantee index hit with or without ANALYZE)
CREATE INDEX IF NOT EXISTS idx_lib_meta_default_newest
  ON library_metadata(effective_archived, source_created_at DESC, kind, item_id)
  WHERE effective_archived = 0 AND kind != 'inspiration' AND kind != 'post';

CREATE INDEX IF NOT EXISTS idx_lib_meta_default_updated
  ON library_metadata(effective_archived, source_updated_at DESC, kind, item_id)
  WHERE effective_archived = 0 AND kind != 'inspiration' AND kind != 'post';

CREATE INDEX IF NOT EXISTS idx_lib_meta_decisions
  ON library_metadata(has_decision, effective_archived, source_updated_at DESC, kind, item_id)
  WHERE effective_archived = 0 AND kind != 'inspiration' AND kind != 'post' AND has_decision = 1;

CREATE INDEX IF NOT EXISTS idx_lib_meta_kind_created
  ON library_metadata(effective_archived, kind, source_created_at DESC, item_id);

CREATE INDEX IF NOT EXISTS idx_lib_meta_content_type_created
  ON library_metadata(effective_archived, content_type, source_created_at DESC, kind, item_id);

CREATE INDEX IF NOT EXISTS idx_lib_meta_favorite_created
  ON library_metadata(favorite, effective_archived, source_created_at DESC, kind, item_id)
  WHERE effective_archived = 0 AND favorite = 1 AND kind != 'inspiration';

-- 7. Quality governance indexes
CREATE INDEX IF NOT EXISTS idx_library_meta_quality
  ON library_metadata(effective_archived, quality_status, kind, item_id);

CREATE INDEX IF NOT EXISTS idx_library_meta_fingerprint
  ON library_metadata(content_fingerprint)
  WHERE content_fingerprint != '';

-- 8. Reverse covering indexes for collection link tables + PK-friendly library_members view
CREATE INDEX IF NOT EXISTS idx_project_links_target
  ON project_links(kind, target_id, project_id);

CREATE INDEX IF NOT EXISTS idx_lib_col_links_item
  ON library_collection_links(kind, item_id, collection_id);

DROP VIEW IF EXISTS library_members;
CREATE VIEW library_members AS
SELECT project_id AS collection_id, kind,
  CASE WHEN kind = 'post'
    THEN COALESCE((SELECT slug FROM posts WHERE id = CAST(target_id AS INTEGER) AND CAST(id AS TEXT) = target_id), target_id)
    ELSE target_id
  END AS item_id
FROM project_links
UNION ALL
SELECT collection_id, kind, item_id FROM library_collection_links;
