-- Match the existing server-only access policy for document-derived data.
ALTER TABLE entity_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE entity_blocks ENABLE ROW LEVEL SECURITY;
ALTER TABLE entity_mentions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE entity_runs, entity_blocks, entity_mentions FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN
    REVOKE ALL ON TABLE entity_runs, entity_blocks, entity_mentions FROM anon;
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN
    REVOKE ALL ON TABLE entity_runs, entity_blocks, entity_mentions FROM authenticated;
  END IF;
END $$;
