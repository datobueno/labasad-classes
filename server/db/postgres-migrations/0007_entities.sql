CREATE TABLE entity_runs (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL UNIQUE REFERENCES documents(id) ON DELETE CASCADE,
  analysis_key TEXT NOT NULL, state TEXT NOT NULL CHECK (state IN ('pending','processing','completed','skipped','failed')),
  mock BOOLEAN NOT NULL, language TEXT, model TEXT, model_version TEXT,
  total_chars INTEGER NOT NULL CHECK (total_chars >= 0), completed_chars INTEGER NOT NULL DEFAULT 0,
  missing_pages JSONB NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
  token TEXT, lease_until TEXT, next_attempt_at TEXT NOT NULL, reason TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  CHECK (completed_chars >= 0 AND completed_chars <= total_chars)
);
CREATE INDEX entity_jobs_pending ON entity_runs(state, next_attempt_at, lease_until);
CREATE TABLE entity_blocks (
  id TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES entity_runs(id) ON DELETE CASCADE,
  start_offset INTEGER NOT NULL, end_offset INTEGER NOT NULL,
  context_start INTEGER NOT NULL, context_end INTEGER NOT NULL, completed BOOLEAN NOT NULL DEFAULT FALSE,
  CHECK (0 <= context_start AND context_start <= start_offset AND start_offset < end_offset AND end_offset <= context_end)
);
CREATE UNIQUE INDEX entity_block_range ON entity_blocks(run_id, start_offset);
CREATE TABLE entity_mentions (
  id TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES entity_runs(id) ON DELETE CASCADE,
  entity_id TEXT NOT NULL, text TEXT NOT NULL, label TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('person','organization','place')),
  start_offset INTEGER NOT NULL, end_offset INTEGER NOT NULL, page INTEGER NOT NULL, end_page INTEGER NOT NULL,
  CHECK (start_offset >= 0 AND end_offset > start_offset AND page >= 1 AND end_page >= page)
);
CREATE UNIQUE INDEX entity_mention_range ON entity_mentions(run_id, start_offset, end_offset, label);
CREATE INDEX entity_mention_group ON entity_mentions(run_id, entity_id, start_offset);
