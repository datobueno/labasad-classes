import 'dotenv/config';
import { sql } from 'drizzle-orm';
import { connectDatabase } from '../db/index.js';
import { enqueueHistoricalEntities, historicalEntityCandidates, retryUnprocessedMixedEntities } from '../services/entities-backfill.js';

async function main() {
  if (!process.env.DATABASE_URL) throw Error('DATABASE_NOT_CONFIGURED');
  const store = connectDatabase(process.env.DATABASE_URL);
  try {
    const candidates = await historicalEntityCandidates(store.db);
    const summarize = async () => ({
      pendingHistorical: (await historicalEntityCandidates(store.db)).length,
      states: await store.db.execute(sql`SELECT state, mock, reason, count(*)::int AS documents FROM entity_runs GROUP BY state,mock,reason ORDER BY state,mock,reason`),
      mentions: Number((await store.db.execute(sql`SELECT count(*)::int AS count FROM entity_mentions m JOIN entity_runs r ON r.id=m.run_id WHERE r.state='completed' AND r.mock=false`))[0].count),
    });
    console.log(JSON.stringify({ candidates: candidates.length, ...await summarize() }));
    if (!process.argv.includes('--apply')) return;
    const response = await fetch(`http://127.0.0.1:${process.env.PORT ?? '8787'}/api/health`, { signal: AbortSignal.timeout(5000) });
    const health = await response.json() as { status: string; mode: string };
    if (!response.ok || health.status !== 'ok' || health.mode !== 'live') throw Error('LIVE_API_REQUIRED');
    const result = await enqueueHistoricalEntities(store.db, false);
    console.log(JSON.stringify({ enqueuedHistorical: result.created, noText: result.noText, concurrentOrDeleted: result.candidates - result.created }));
    if (process.argv.includes('--retry-mixed')) console.log(JSON.stringify({ retriedMixed: await retryUnprocessedMixedEntities(store.db) }));
    if (!process.argv.includes('--wait')) return;
    const deadline = Date.now() + 30 * 60 * 1000;
    while (true) {
      const summary = await summarize();
      console.log(JSON.stringify(summary));
      const active = summary.states.some(row => row.mock === false && ['pending', 'processing'].includes(String(row.state)));
      if (!active) break;
      if (Date.now() > deadline) { console.log('Monitoring stopped after 30 minutes; durable jobs remain with the API.'); process.exitCode = 2; break; }
      await new Promise(resolve => setTimeout(resolve, 10000));
    }
  } finally { await store.close(); }
}
main().catch(error => {
  const known = ['DATABASE_NOT_CONFIGURED', 'LIVE_API_REQUIRED'];
  console.error(known.includes(error?.message) ? error.message : 'Historical entity operation failed; no private text or connection details are printed.');
  process.exitCode = 1;
});
