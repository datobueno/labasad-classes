import { and, asc, eq, notExists } from 'drizzle-orm';
import type { Store } from '../db/index.js';
import { documents, entityBlocks, entityRuns } from '../db/schema.js';
import { newEntityJob } from './entities-queue.js';
import { analysisKey } from './entities-core.js';
import { entityMentions } from '../db/schema.js';

export async function historicalEntityCandidates(db: Store) {
  return db.select({ id: documents.id }).from(documents).where(and(eq(documents.mimeType, 'application/pdf'),
    notExists(db.select({ id: entityRuns.id }).from(entityRuns).where(eq(entityRuns.documentId, documents.id)))))
    .orderBy(asc(documents.createdAt), asc(documents.id));
}

// Explicit maintenance operation only; opening documents never calls this.
export async function enqueueHistoricalEntities(db: Store, mock: boolean) {
  const candidates = await historicalEntityCandidates(db), runIds: string[] = [];
  let noText = 0;
  for (const candidate of candidates) {
    await db.transaction(async tx => {
      // Protect the saved snapshot against deletion while building its job.
      const [doc] = await tx.select().from(documents).where(eq(documents.id, candidate.id)).for('key share');
      if (!doc) return;
      const job = newEntityJob(doc, mock);
      if (!job) return;
      const inserted = await tx.insert(entityRuns).values(job.run).onConflictDoNothing({ target: entityRuns.documentId }).returning({ id: entityRuns.id });
      if (!inserted.length) return;
      if (job.blocks.length) await tx.insert(entityBlocks).values(job.blocks);
      runIds.push(inserted[0].id);
      if (job.run.state === 'skipped') noText++;
    });
  }
  return { candidates: candidates.length, created: runIds.length, noText, runIds };
}

export async function retryUnprocessedMixedEntities(db: Store) {
  return db.transaction(async tx => {
    const runs = await tx.select().from(entityRuns).where(and(eq(entityRuns.state, 'skipped'), eq(entityRuns.reason, 'mixed_language'),
      eq(entityRuns.mock, false), eq(entityRuns.completedChars, 0))).for('update');
    let updated = 0;
    for (const run of runs) {
      if ((await tx.select({ id: entityBlocks.id }).from(entityBlocks).where(and(eq(entityBlocks.runId, run.id), eq(entityBlocks.completed, true))).limit(1)).length) continue;
      if ((await tx.select({ id: entityMentions.id }).from(entityMentions).where(eq(entityMentions.runId, run.id)).limit(1)).length) continue;
      const [doc] = await tx.select().from(documents).where(eq(documents.id, run.documentId)).for('key share');
      if (!doc) continue;
      await tx.update(entityRuns).set({ state: 'pending', reason: null, attempts: 0, analysisKey: analysisKey(doc), language: null,
        token: null, leaseUntil: null, nextAttemptAt: new Date().toISOString(), updatedAt: new Date().toISOString() }).where(eq(entityRuns.id, run.id));
      updated++;
    }
    return updated;
  });
}
