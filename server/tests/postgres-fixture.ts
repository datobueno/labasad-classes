import { randomUUID } from 'node:crypto';
import { connectDatabase, migrateDatabase } from '../db/index.js';

// Only a deliberately configured, local test database may be used.
export async function testDatabase() {
  const base = process.env.TEST_DATABASE_URL;
  if (!base) throw Error('TEST_DATABASE_URL must point to a dedicated local PostgreSQL test database');
  const url = new URL(base);
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) throw Error('Tests require local PostgreSQL');
  const admin = connectDatabase(base);
  const name = 'test_' + randomUUID().replaceAll('-', '');
  await admin.client.unsafe(`CREATE SCHEMA "${name}"`);
  url.searchParams.set('search_path', name);
  const databaseUrl = url.toString();
  const connection = connectDatabase(databaseUrl);
  try { await migrateDatabase(connection.client); }
  finally { await connection.close(); }
  return { databaseUrl, async close() {
    try { await admin.client.unsafe(`DROP SCHEMA "${name}" CASCADE`); }
    finally { await admin.close(); }
  }};
}
