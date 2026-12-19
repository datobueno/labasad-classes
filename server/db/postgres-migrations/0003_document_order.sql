ALTER TABLE documents ADD COLUMN position INTEGER NOT NULL DEFAULT 0;
WITH ordered AS (
  SELECT id, ROW_NUMBER() OVER (PARTITION BY folder_id ORDER BY created_at, id) - 1 AS position
  FROM documents
)
UPDATE documents SET position = ordered.position FROM ordered WHERE documents.id = ordered.id;
CREATE INDEX documents_folder_position ON documents(folder_id, position);
