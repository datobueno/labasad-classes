// Use the same runtime configuration as the API. Never print connection details.
import 'dotenv/config';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { connectDatabase } from '../db/index.js';

const name = '0007_entities.sql';
const directory = new URL('../db/postgres-migrations/', import.meta.url);
const apply = process.argv.includes('--apply');
async function main() {
  if (!process.env.DATABASE_URL) throw Error('DATABASE_NOT_CONFIGURED');
  const store = connectDatabase(process.env.DATABASE_URL);
  try {
    await store.client.begin(async tx => {
      await tx.unsafe('SELECT pg_advisory_xact_lock(708312450)');
      const applied = await tx.unsafe('SELECT name FROM _goodpoint_migrations ORDER BY name');
      const existing = new Set(applied.map(row => String(row.name)));
      const pending = readdirSync(fileURLToPath(directory)).filter(file => file.endsWith('.sql') && !existing.has(file)).sort();
      const [activity] = await tx.unsafe("SELECT count(*)::int AS pending FROM research WHERE status='pending'");
      console.log(JSON.stringify({ applied: [...existing], pending, activeResearch: activity.pending }));
      if (!apply) return;
      if (pending.some(file => file < name)) throw Error('PRIOR_MIGRATIONS_PENDING');
      if (existing.has(name)) { console.log('Entity migration already applied'); return; }
      await tx.unsafe(readFileSync(new URL(name, directory), 'utf8'));
      await tx.unsafe('INSERT INTO _goodpoint_migrations(name) VALUES ($1)', [name]);
      console.log('Entity migration applied: ' + name);
    });
    const tables = await store.client.unsafe("SELECT table_name FROM information_schema.tables WHERE table_schema=current_schema() AND table_name IN ('entity_runs','entity_blocks','entity_mentions') ORDER BY table_name");
    console.log(JSON.stringify({ entityTables: tables.map(row => row.table_name) }));
  } finally { await store.close(); }
}
main().catch(error => {
  const known = ['DATABASE_NOT_CONFIGURED', 'PRIOR_MIGRATIONS_PENDING'];
  console.error(known.includes(error?.message) ? error.message : 'Entity migration check failed; no connection details or private records are printed.');
  process.exitCode = 1;
});
