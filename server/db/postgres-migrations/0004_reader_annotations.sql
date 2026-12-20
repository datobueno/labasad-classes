CREATE TABLE reader_annotations (
  highlight_id TEXT PRIMARY KEY REFERENCES highlights(id) ON DELETE CASCADE,
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  annotation_id TEXT NOT NULL,
  version INTEGER NOT NULL CHECK(version = 1),
  file_digest TEXT NOT NULL,
  position JSONB NOT NULL,
  sort_index TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX reader_annotation_identity ON reader_annotations(document_id, annotation_id);
ALTER TABLE reader_annotations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE reader_annotations FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN REVOKE ALL ON TABLE reader_annotations FROM anon; END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN REVOKE ALL ON TABLE reader_annotations FROM authenticated; END IF;
END $$;
