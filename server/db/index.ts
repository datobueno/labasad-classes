import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { readFileSync, readdirSync, mkdirSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as schema from "./schema.js";

export function connectDatabase(databaseUrl: string) {
  const url = new URL(databaseUrl);
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) throw Error('DATABASE_URL must be a PostgreSQL connection URI');
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (!local && url.searchParams.get('sslmode') === 'disable') throw Error('Remote PostgreSQL connections require TLS');
  if (url.port === '6543') throw Error('Use the Supabase session pooler on port 5432, not the transaction pooler');
  const client = postgres(databaseUrl, { ssl: local ? false : 'require', prepare: false, max: 3, connect_timeout: 15 });
  return { client, db: drizzle(client, { schema }), close: () => client.end({ timeout: 5 }) };
}

export async function migrateDatabase(client: ReturnType<typeof postgres>) {
  const directory = fileURLToPath(new URL('./postgres-migrations/', import.meta.url));
  await client.begin(async tx => {
    await tx.unsafe("SELECT pg_advisory_xact_lock(708312450)");
    await tx.unsafe("CREATE TABLE IF NOT EXISTS _goodpoint_migrations (name TEXT PRIMARY KEY)");
    for (const name of readdirSync(directory).filter(n => n.endsWith('.sql')).sort()) {
      if ((await tx.unsafe("SELECT name FROM _goodpoint_migrations WHERE name=$1", [name])).length) continue;
      await tx.unsafe(readFileSync(resolve(directory, name), 'utf8'));
      await tx.unsafe("INSERT INTO _goodpoint_migrations(name) VALUES ($1)", [name]);
    }
  });
}

export async function openDatabase(dataDir: string, databaseUrl?: string) {
  if (!databaseUrl) throw Error('DATABASE_URL is required. See docs/supabase-migration.md. SQLite is preserved and is not modified.');
  const store = connectDatabase(databaseUrl);
  try {
    // Schema changes run explicitly through the migration command, never at startup.
    await store.client`SELECT name FROM _goodpoint_migrations WHERE name='0003_document_order.sql'`.then(rows => {
      if (!rows.length) throw Error('Run the PostgreSQL migration before starting GoodPoint');
    });
    mkdirSync(resolve(dataDir, 'uploads'), { recursive: true });
    // Report missing originals without moving shared files or modifying remote research jobs.
    const docs = await store.db.select({ filePath: schema.documents.filePath }).from(schema.documents);
    for (const {filePath} of docs) {
      if (!existsSync(resolve(dataDir, 'uploads', filePath))) console.error('Missing document file', filePath);
    }
    return store;
  } catch (error) {
    await store.close();
    throw error;
  }
}
export type Store = ReturnType<typeof connectDatabase>['db'];
