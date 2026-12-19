-- PostgreSQL preserves rows, foreign keys, privileges and RLS when renaming a table.
ALTER TABLE sources RENAME TO websource;
ALTER TABLE websource RENAME CONSTRAINT sources_pkey TO websource_pkey;
ALTER TABLE websource RENAME CONSTRAINT sources_research_id_fkey TO websource_research_id_fkey;
ALTER INDEX sources_research_url RENAME TO websource_research_url;
