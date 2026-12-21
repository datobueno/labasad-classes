import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { documents, entityBlocks, entityRuns } from '../db/schema.js';
import { connectDatabase } from '../db/index.js';
import { enqueueHistoricalEntities, historicalEntityCandidates, retryUnprocessedMixedEntities } from '../services/entities-backfill.js';
import { testDatabase } from './postgres-fixture.js';

let fixture: Awaited<ReturnType<typeof testDatabase>>, store: ReturnType<typeof connectDatabase>;
beforeEach(async () => { fixture = await testDatabase(); store = connectDatabase(fixture.databaseUrl); });
afterEach(async () => { await store?.close(); await fixture?.close(); });
it('enqueues only unanalyzed PDFs, preserves text and tolerates repeated/concurrent execution', async () => {
  const make = (text: string, mimeType = 'application/pdf') => ({ id: randomUUID(), filePath: randomUUID() + '.pdf', title: 'Synthetic historical fixture', authors: '',
    extractedText: text, pages: [{ page: 1, startOffset: 0, text }], mimeType, extractionStatus: text ? 'ready' : 'no_text', size: 10,
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
  await store.db.insert(documents).values([make('😀 Madrid'), make(''), make('Text document', 'text/plain')]);
  const before = await store.db.select().from(documents);
  expect(await historicalEntityCandidates(store.db)).toHaveLength(2);
  const results = await Promise.all([enqueueHistoricalEntities(store.db, false), enqueueHistoricalEntities(store.db, false)]);
  expect(results.reduce((total, result) => total + result.created, 0)).toBe(2);
  const runs = await store.db.select().from(entityRuns), blocks = await store.db.select().from(entityBlocks);
  expect(runs.map(run => run.state).sort()).toEqual(['pending', 'skipped']);
  expect(runs.every(run => !run.mock)).toBe(true);
  expect(blocks).toHaveLength(1);
  expect(await historicalEntityCandidates(store.db)).toEqual([]);
  expect((await enqueueHistoricalEntities(store.db, false)).created).toBe(0);
  expect(await store.db.select().from(entityRuns)).toEqual(runs);
  expect(await store.db.select().from(documents)).toEqual(before);
  const run = runs.find(run => run.state === 'pending')!;
  await store.db.update(entityRuns).set({ state: 'completed' }).where(eq(entityRuns.id, run.id));
  expect(await retryUnprocessedMixedEntities(store.db)).toBe(0);
  await store.db.update(entityRuns).set({ state: 'skipped', reason: 'mixed_language', analysisKey: 'old-detector' }).where(eq(entityRuns.id, run.id));
  expect(await retryUnprocessedMixedEntities(store.db)).toBe(1);
  expect(await retryUnprocessedMixedEntities(store.db)).toBe(0);
  expect((await store.db.select().from(entityRuns)).find(item => item.id === run.id)).toMatchObject({ state: 'pending', reason: null, analysisKey: run.analysisKey });
  expect(await store.db.select().from(entityBlocks)).toEqual(blocks);
  expect(await store.db.select().from(documents)).toEqual(before);
});
