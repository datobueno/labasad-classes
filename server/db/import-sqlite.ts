import Database from 'better-sqlite3';
import { existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { getTableColumns, sql } from 'drizzle-orm';
import { connectDatabase } from './index.js';
import * as schema from './schema.js';

export const importTables = ['folders', 'documents', 'highlights', 'questions', 'highlightQuestions', 'conversations', 'messages', 'research', 'websource', 'readerAnnotations'] as const;
const jsonColumns = new Set(['pages', 'anchor', 'queries', 'usage', 'position']);

// Read one consistent snapshot; never migrate or modify the source database.
export function readSqliteSnapshot(filename: string) {
  const source = new Database(filename, { readonly: true, fileMustExist: true });
  try {
    return source.transaction(() => {
      const integrity = source.pragma('integrity_check') as {integrity_check:string}[];
      if (integrity.some(row => row.integrity_check !== 'ok')) throw Error('SQLite integrity check failed');
      if ((source.pragma('foreign_key_check') as unknown[]).length) throw Error('SQLite contains broken relationships');
      return Object.fromEntries(importTables.map(key => {
        const table = schema[key];
        const tableName = key === 'highlightQuestions' ? 'highlight_questions' : key === 'websource' ? 'sources' : key === 'readerAnnotations' ? 'reader_annotations' : key;
        if (key === 'readerAnnotations' && !source.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='reader_annotations'").get()) return [key, []];
        const columns = getTableColumns(table);
        const rows = source.prepare(`SELECT * FROM "${tableName}"`).all() as Record<string, unknown>[];
        return [key, rows.map(row => Object.fromEntries(Object.entries(columns).map(([field, column]) => {
          let value = row[column.name];
          // Older SQLite databases predate source card metadata.
          if (value === undefined && key === 'websource' && ['siteName','explanation','author'].includes(field)) value = null;
          if (value === undefined && key === 'websource' && field === 'position') value = 0;
          if (value === undefined && key === 'documents' && field === 'position') value = 0;
          if (value === undefined) throw Error(`Missing SQLite column ${tableName}.${column.name}`);
          if (jsonColumns.has(column.name) && typeof value === 'string') value = JSON.parse(value);
          if (column.name === 'is_favorite') {
            if (value !== 0 && value !== 1) throw Error('Invalid SQLite favorite value');
            value = value === 1;
          }
          if (key === 'documents' && field === 'filePath') {
            if (typeof value !== 'string' || value !== value.split(/[\\/]/).pop() || !existsSync(resolve(dirname(filename), 'uploads', value))) throw Error('A source document file is missing or unsafe; import cancelled');
          }
          return [field, value];
        })))];
      })) as Record<typeof importTables[number], Record<string, unknown>[]>;
    })();
  } finally { source.close(); }
}

export async function importSqlite(filename: string, databaseUrl: string) {
  const snapshot = readSqliteSnapshot(filename);
  const store = connectDatabase(databaseUrl);
  try {
    return await store.db.transaction(async tx => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(708312450)`);
      // Reject occupied destinations instead of silently merging or overwriting records.
      for (const key of importTables) {
        const rows = await tx.select({ count: sql<number>`count(*)::int` }).from(schema[key]);
        if (rows[0].count !== 0) throw Error('Destination is not empty; import cancelled');
      }
      const counts: Record<string, number> = {};
      for (const key of importTables) {
        const rows = snapshot[key];
        // Self-referencing folders must be inserted parents first.
        const ordered = key === 'folders' ? orderFolders(rows) : rows;
        for (let i = 0; i < ordered.length; i += 100) {
          await tx.insert(schema[key]).values(ordered.slice(i, i + 100) as never);
        }
        const result = await tx.select({ count: sql<number>`count(*)::int` }).from(schema[key]);
        if (result[0].count !== rows.length) throw Error(`Count mismatch for ${key}; rolling back`);
        counts[key] = rows.length;
      }
      if (existsSync(resolve(dirname(filename), 'walkthrough-v1.json'))) {
        await tx.execute(sql`INSERT INTO _goodpoint_migrations(name) VALUES ('walkthrough-v1') ON CONFLICT DO NOTHING`);
      }
      return counts;
    });
  } finally { await store.close(); }
}
function orderFolders(rows: Record<string, unknown>[]) {
  const result: typeof rows = [], pending = new Map(rows.map(row => [row.id, row])), done = new Set<unknown>();
  while (pending.size) {
    let progress = false;
    for (const [id, row] of pending) {
      if (row.parentId !== null && !done.has(row.parentId)) continue;
      result.push(row); done.add(id); pending.delete(id); progress = true;
    }
    if (!progress) throw Error('Folder hierarchy has a cycle or missing parent');
  }
  return result;
}
