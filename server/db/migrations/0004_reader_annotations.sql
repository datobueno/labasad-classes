CREATE TABLE reader_annotations (
  highlight_id TEXT PRIMARY KEY NOT NULL REFERENCES highlights(id) ON DELETE CASCADE,
  document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  annotation_id TEXT NOT NULL,
  version INTEGER NOT NULL CHECK(version = 1),
  file_digest TEXT NOT NULL,
  position TEXT NOT NULL,
  sort_index TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX reader_annotation_identity ON reader_annotations(document_id, annotation_id);
