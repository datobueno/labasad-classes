import { resolve } from 'node:path';
import { connectDatabase, migrateDatabase } from '../db/index.js';
import { importSqlite } from '../db/import-sqlite.js';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw Error('Set DATABASE_URL in your shell. Do not put database credentials in frontend variables.');
const [command, filename] = process.argv.slice(2);
try {
  if (command === 'schema') {
    const store = connectDatabase(databaseUrl);
    try { await migrateDatabase(store.client); console.log('PostgreSQL schema ready'); }
    finally { await store.close(); }
  } else if (command === 'import' && filename) {
    console.log('Imported and verified row counts:', await importSqlite(resolve(filename), databaseUrl));
  } else throw Error('Usage: tsx scripts/migrate-supabase.ts schema | import /absolute/path/database.sqlite');
} catch {
  // Driver messages may contain connection details or private row values.
  console.error('Migration failed; no data import was committed. Verify connection, schema, empty destination, SQLite integrity and document files.');
  process.exitCode = 1;
}
