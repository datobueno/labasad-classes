CREATE TABLE folders(id TEXT PRIMARY KEY NOT NULL,parent_id TEXT REFERENCES folders(id) ON DELETE RESTRICT,name TEXT NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
CREATE UNIQUE INDEX folders_sibling_name ON folders(COALESCE(parent_id,''),lower(name));
CREATE INDEX folders_parent ON folders(parent_id);
CREATE TABLE documents(id TEXT PRIMARY KEY NOT NULL,folder_id TEXT REFERENCES folders(id) ON DELETE RESTRICT,title TEXT NOT NULL,authors TEXT NOT NULL,file_path TEXT NOT NULL UNIQUE,mime_type TEXT NOT NULL,extracted_text TEXT NOT NULL,pages JSONB NOT NULL,extraction_status TEXT NOT NULL,size INTEGER NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
CREATE INDEX documents_folder ON documents(folder_id);
CREATE TABLE highlights(id TEXT PRIMARY KEY NOT NULL,document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,selected_text TEXT NOT NULL,page INTEGER,start_offset INTEGER NOT NULL CHECK(start_offset>=0),end_offset INTEGER NOT NULL CHECK(end_offset>start_offset),anchor JSONB NOT NULL,color TEXT NOT NULL,note TEXT NOT NULL,is_favorite BOOLEAN NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
CREATE INDEX highlights_document ON highlights(document_id);
CREATE TABLE questions(id TEXT PRIMARY KEY NOT NULL,document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,content TEXT NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
CREATE INDEX questions_document ON questions(document_id);
CREATE TABLE highlight_questions(highlight_id TEXT NOT NULL REFERENCES highlights(id) ON DELETE CASCADE,question_id TEXT NOT NULL REFERENCES questions(id) ON DELETE CASCADE,PRIMARY KEY(highlight_id,question_id));
CREATE INDEX hq_question ON highlight_questions(question_id);
CREATE TABLE conversations(id TEXT PRIMARY KEY NOT NULL,document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
CREATE INDEX conversations_document ON conversations(document_id);
CREATE TABLE messages(id TEXT PRIMARY KEY NOT NULL,conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,role TEXT NOT NULL CHECK(role IN ('user','assistant')),content TEXT NOT NULL,created_at TEXT NOT NULL);
CREATE INDEX messages_conversation ON messages(conversation_id);
CREATE TABLE research(id TEXT PRIMARY KEY NOT NULL,message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,queries JSONB NOT NULL,status TEXT NOT NULL CHECK(status IN ('pending','completed','failed')),usage JSONB NOT NULL,answer_message_id TEXT REFERENCES messages(id) ON DELETE CASCADE,error TEXT,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
CREATE UNIQUE INDEX research_message ON research(message_id);
CREATE INDEX research_answer ON research(answer_message_id);
CREATE TABLE sources(id TEXT PRIMARY KEY NOT NULL,research_id TEXT NOT NULL REFERENCES research(id) ON DELETE CASCADE,title TEXT NOT NULL,url TEXT NOT NULL,excerpt TEXT NOT NULL,retrieved_at TEXT NOT NULL);
CREATE UNIQUE INDEX sources_research_url ON sources(research_id,url);

ALTER TABLE sources ADD COLUMN position INTEGER NOT NULL DEFAULT 0;

ALTER TABLE sources ADD COLUMN site_name TEXT;
ALTER TABLE sources ADD COLUMN explanation TEXT;
ALTER TABLE sources ADD COLUMN author TEXT;

ALTER TABLE folders ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE folders FROM PUBLIC;
DO $$ BEGIN IF EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN REVOKE ALL ON TABLE folders FROM anon; END IF; IF EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN REVOKE ALL ON TABLE folders FROM authenticated; END IF; END $$;

ALTER TABLE documents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE documents FROM PUBLIC;
DO $$ BEGIN IF EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN REVOKE ALL ON TABLE documents FROM anon; END IF; IF EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN REVOKE ALL ON TABLE documents FROM authenticated; END IF; END $$;

ALTER TABLE highlights ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE highlights FROM PUBLIC;
DO $$ BEGIN IF EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN REVOKE ALL ON TABLE highlights FROM anon; END IF; IF EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN REVOKE ALL ON TABLE highlights FROM authenticated; END IF; END $$;

ALTER TABLE questions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE questions FROM PUBLIC;
DO $$ BEGIN IF EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN REVOKE ALL ON TABLE questions FROM anon; END IF; IF EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN REVOKE ALL ON TABLE questions FROM authenticated; END IF; END $$;

ALTER TABLE highlight_questions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE highlight_questions FROM PUBLIC;
DO $$ BEGIN IF EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN REVOKE ALL ON TABLE highlight_questions FROM anon; END IF; IF EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN REVOKE ALL ON TABLE highlight_questions FROM authenticated; END IF; END $$;

ALTER TABLE conversations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE conversations FROM PUBLIC;
DO $$ BEGIN IF EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN REVOKE ALL ON TABLE conversations FROM anon; END IF; IF EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN REVOKE ALL ON TABLE conversations FROM authenticated; END IF; END $$;

ALTER TABLE messages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE messages FROM PUBLIC;
DO $$ BEGIN IF EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN REVOKE ALL ON TABLE messages FROM anon; END IF; IF EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN REVOKE ALL ON TABLE messages FROM authenticated; END IF; END $$;

ALTER TABLE research ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE research FROM PUBLIC;
DO $$ BEGIN IF EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN REVOKE ALL ON TABLE research FROM anon; END IF; IF EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN REVOKE ALL ON TABLE research FROM authenticated; END IF; END $$;

ALTER TABLE sources ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE sources FROM PUBLIC;
DO $$ BEGIN IF EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN REVOKE ALL ON TABLE sources FROM anon; END IF; IF EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN REVOKE ALL ON TABLE sources FROM authenticated; END IF; END $$;

ALTER TABLE _goodpoint_migrations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE _goodpoint_migrations FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN REVOKE ALL ON TABLE _goodpoint_migrations FROM anon; END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN REVOKE ALL ON TABLE _goodpoint_migrations FROM authenticated; END IF;
END $$;
