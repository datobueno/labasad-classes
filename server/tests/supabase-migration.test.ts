import { it, expect } from 'vitest';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase as openSqlite } from '../db/sqlite.js';
import { connectDatabase, migrateDatabase } from '../db/index.js';
import { importSqlite, readSqliteSnapshot, importTables } from '../db/import-sqlite.js';
import * as legacy from '../db/sqlite-schema.js';
import * as schema from '../db/schema.js';
import { testDatabase } from './postgres-fixture.js';

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'goodpoint-migrate-'));
  const source = openSqlite(dir);
  const dates = {createdAt:'2026-01-01',updatedAt:'2026-01-01'};
  // Child ID sorts first; import must respect hierarchy rather than ID ordering.
  source.db.insert(legacy.folders).values({id:'z-parent',parentId:null,name:'Parent',...dates}).run();
  source.db.insert(legacy.folders).values({id:'a-child',parentId:'z-parent',name:'Child',...dates}).run();
  writeFileSync(join(dir,'uploads','original.txt'), 'Hello world');
  source.db.insert(legacy.documents).values({id:'doc',folderId:'a-child',title:'Original',authors:'Ana',filePath:'original.txt',mimeType:'text/plain',extractedText:'Hello world',pages:[{page:1,startOffset:0,text:'Hello world'}],extractionStatus:'ready',size:11,...dates}).run();
  source.db.insert(legacy.highlights).values({id:'highlight',documentId:'doc',selectedText:'Hello',startOffset:0,endOffset:5,page:1,anchor:{prefix:'',suffix:' world'},color:'#ffffff',note:'Nota',isFavorite:true,...dates}).run();
  source.db.insert(legacy.questions).values({id:'question',documentId:'doc',content:'Why?',...dates}).run();
  source.db.insert(legacy.highlightQuestions).values({highlightId:'highlight',questionId:'question'}).run();
  source.db.insert(legacy.conversations).values({id:'conversation',documentId:'doc',...dates}).run();
  source.db.insert(legacy.messages).values([{id:'user',conversationId:'conversation',role:'user',content:'Why?',createdAt:dates.createdAt},{id:'assistant',conversationId:'conversation',role:'assistant',content:'Answer',createdAt:dates.createdAt}]).run();
  source.db.insert(legacy.research).values({id:'research',messageId:'user',answerMessageId:'assistant',queries:['query'],usage:{inputTokens:1,outputTokens:2,searchCalls:1,scrapeCalls:1},status:'completed',error:null,...dates}).run();
  source.db.insert(legacy.websource).values({id:'source',researchId:'research',title:'Source',url:'https://example.com',excerpt:'Evidence',position:0,retrievedAt:dates.createdAt,siteName:'Example',author:null,explanation:'Explanation'}).run();
  source.close();
  return {dir, filename:join(dir,'database.sqlite')};
}

it('imports every table preserving JSON, booleans, IDs, hierarchy and relationships; refuses a second import', async () => {
  const source = fixture(), target = await testDatabase();
  const store = connectDatabase(target.databaseUrl);
  const before = readFileSync(source.filename);
  try {
    const expected = readSqliteSnapshot(source.filename);
    const counts = await importSqlite(source.filename, target.databaseUrl);
    for (const key of importTables) {
      const rows = await store.db.select().from(schema[key]);
      expect(rows).toEqual(expect.arrayContaining(expected[key]));
      expect(rows).toHaveLength(expected[key].length);
      expect(counts[key]).toBe(expected[key].length);
    }
    await expect(importSqlite(source.filename, target.databaseUrl)).rejects.toThrow('not empty');
    expect(readFileSync(source.filename)).toEqual(before);
    expect(readFileSync(join(source.dir,'uploads','original.txt'),'utf8')).toBe('Hello world');
    await migrateDatabase(store.client); // Repeatable schema migration never resets data.
    expect(await store.db.select().from(schema.documents)).toHaveLength(1);
    const tables = await store.client`SELECT relname,relrowsecurity FROM pg_class WHERE relnamespace=current_schema()::regnamespace AND relkind='r' AND relname <> '_goodpoint_migrations'`;
    expect(tables).toHaveLength(16);
    expect(tables.some(t => t.relname === 'entity_runs')).toBe(true);
    expect(tables.some(t => t.relname === 'entity_blocks')).toBe(true);
    expect(tables.some(t => t.relname === 'entity_mentions')).toBe(true);
    expect(tables.some(t => t.relname === 'nomic_preparations')).toBe(true);
    expect(tables.some(t => t.relname === 'nomic_indexes')).toBe(true);
    expect(tables.some(t => t.relname === 'reader_annotations')).toBe(true);
    expect(tables.some(t => t.relname === 'research_progress')).toBe(true);
    expect(tables.every(t=>t.relrowsecurity)).toBe(true);
  } finally { await store.close(); await target.close(); rmSync(source.dir,{recursive:true,force:true}); }
});

it('rolls back all imported tables when a later row violates a PostgreSQL constraint', async () => {
  const source = fixture(), target = await testDatabase(), store = connectDatabase(target.databaseUrl);
  await store.client.unsafe("ALTER TABLE websource ADD CONSTRAINT test_failure CHECK (title <> 'Source')");
  try {
    await expect(importSqlite(source.filename,target.databaseUrl)).rejects.toThrow();
    for (const key of importTables) expect(await store.db.select().from(schema[key])).toHaveLength(0);
  } finally { await store.close(); await target.close(); rmSync(source.dir,{recursive:true,force:true}); }
});

it('backfills document positions on populated databases and preserves them on repeat migration', async () => {
  const source = fixture(), target = await testDatabase(), store = connectDatabase(target.databaseUrl);
  try {
    await importSqlite(source.filename, target.databaseUrl);
    const [original] = await store.db.select().from(schema.documents);
    await store.db.insert(schema.documents).values({ ...original, id: 'later', filePath: 'later.txt', createdAt: '2026-02-01' });
    // Reconstruct the schema before document ordering, within this isolated test schema.
    await store.client`ALTER TABLE documents DROP COLUMN position`;
    await store.client`DELETE FROM _goodpoint_migrations WHERE name='0003_document_order.sql'`;
    await migrateDatabase(store.client);
    const ordered = await store.client`SELECT id, position, extracted_text FROM documents ORDER BY position`;
    expect(ordered.map(row => [row.id, row.position])).toEqual([['doc', 0], ['later', 1]]);
    expect(ordered.every(row => row.extracted_text === 'Hello world')).toBe(true);
    await migrateDatabase(store.client);
    expect(await store.client`SELECT id, position, extracted_text FROM documents ORDER BY position`).toEqual(ordered);
  } finally { await store.close(); await target.close(); rmSync(source.dir, { recursive: true, force: true }); }
});

it('requires encrypted remote connections and rejects the transaction pooler', () => {
  expect(()=>connectDatabase('postgresql://example.com/db?sslmode=disable')).toThrow('TLS');
  expect(()=>connectDatabase('postgresql://example.com:6543/db')).toThrow('session pooler');
});

it('renames a populated sources table to websource without changing rows, links or security', async () => {
  const source = fixture(), target = await testDatabase(), store = connectDatabase(target.databaseUrl);
  try {
    await importSqlite(source.filename, target.databaseUrl);
    // Reconstruct the previously deployed schema, including its migration ledger.
    await store.client.begin(async tx => {
      await tx.unsafe('ALTER TABLE websource RENAME TO sources');
      await tx.unsafe('ALTER TABLE sources RENAME CONSTRAINT websource_pkey TO sources_pkey');
      await tx.unsafe('ALTER TABLE sources RENAME CONSTRAINT websource_research_id_fkey TO sources_research_id_fkey');
      await tx.unsafe('ALTER INDEX websource_research_url RENAME TO sources_research_url');
      await tx.unsafe("DELETE FROM _goodpoint_migrations WHERE name='0002_rename_sources_to_websource.sql'");
    });
    const before = await store.client`SELECT * FROM sources ORDER BY id`;
    await migrateDatabase(store.client);
    expect(await store.client`SELECT * FROM websource ORDER BY id`).toEqual(before);
    const [names] = await store.client`SELECT to_regclass(current_schema()||'.sources') AS old, to_regclass(current_schema()||'.websource') AS current`;
    expect(names.old).toBeNull();
    expect(names.current).not.toBeNull();
    const [security] = await store.client`SELECT relrowsecurity FROM pg_class WHERE oid=(current_schema()||'.websource')::regclass`;
    expect(security.relrowsecurity).toBe(true);
    const linked = await store.client`SELECT w.id FROM websource w JOIN research r ON w.research_id=r.id JOIN messages m ON r.message_id=m.id JOIN conversations c ON m.conversation_id=c.id JOIN documents d ON c.document_id=d.id`;
    expect(linked).toHaveLength(1);
    await expect(store.client`INSERT INTO websource SELECT * FROM websource`).rejects.toMatchObject({code:'23505'});
    await expect(store.client`UPDATE websource SET research_id='missing'`).rejects.toMatchObject({code:'23503'});
    await migrateDatabase(store.client);
    expect(await store.client`SELECT * FROM websource ORDER BY id`).toEqual(before);
    await store.client`DELETE FROM research`;
    expect(await store.db.select().from(schema.websource)).toHaveLength(0);
  } finally { await store.close(); await target.close(); rmSync(source.dir,{recursive:true,force:true}); }
});
