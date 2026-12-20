CREATE TABLE research_progress (
  research_id TEXT PRIMARY KEY REFERENCES research(id) ON DELETE CASCADE,
  snapshot JSONB NOT NULL,
  heartbeat_at TEXT NOT NULL,
  deadline_at TEXT NOT NULL
);
CREATE INDEX research_pending_updated ON research(updated_at) WHERE status = 'pending';
ALTER TABLE research_progress ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE research_progress FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN REVOKE ALL ON TABLE research_progress FROM anon; END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN REVOKE ALL ON TABLE research_progress FROM authenticated; END IF;
END $$;
