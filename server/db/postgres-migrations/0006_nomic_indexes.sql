-- Complete document preparation is reusable across embedding models.
CREATE TABLE nomic_preparations (
  key TEXT PRIMARY KEY NOT NULL,
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  chunks JSONB NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX nomic_preparations_document ON nomic_preparations(document_id);
ALTER TABLE nomic_preparations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE nomic_preparations FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN REVOKE ALL ON TABLE nomic_preparations FROM anon; END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN REVOKE ALL ON TABLE nomic_preparations FROM authenticated; END IF;
END $$;
-- Derived, versioned data only. Canonical documents, annotations and GPT OSS checkpoints are unchanged.
CREATE TABLE nomic_indexes (
  key TEXT PRIMARY KEY NOT NULL,
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  model TEXT NOT NULL,
  snapshot JSONB NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX nomic_indexes_document ON nomic_indexes(document_id);
ALTER TABLE nomic_indexes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE nomic_indexes FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN REVOKE ALL ON TABLE nomic_indexes FROM anon; END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN REVOKE ALL ON TABLE nomic_indexes FROM authenticated; END IF;
END $$;
