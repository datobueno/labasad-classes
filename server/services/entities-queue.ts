import { randomUUID } from 'node:crypto';
import { and, asc, eq, sql } from 'drizzle-orm';
import type { Store } from '../db/index.js';
import { documents, entityRuns, entityBlocks, entityMentions } from '../db/schema.js';
import { analysisKey, entityBlocksFor, validateMentions, type EntityDocument } from './entities-core.js';
import type { EntityNer } from './entities-python.js';

const iso = () => new Date().toISOString();
const after = (ms: number) => new Date(Date.now() + ms).toISOString();
const leaseMs = 120000;
export function newEntityJob(doc: EntityDocument, mock: boolean) {
  if (doc.mimeType !== 'application/pdf') return null;
  const id = randomUUID(), now = iso(), noText = !doc.extractedText.trim();
  return { run: { id, documentId: doc.id, analysisKey: analysisKey(doc), state: noText ? 'skipped' : 'pending', mock,
    totalChars: doc.extractedText.length, missingPages: doc.pages.filter(p => !p.text.trim()).map(p => p.page),
    reason: noText ? 'no_text' : null, nextAttemptAt: now, createdAt: now, updatedAt: now },
  blocks: noText ? [] : entityBlocksFor(doc.extractedText).map(block => ({ id: randomUUID(), runId: id, ...block })) };
}

export function makeEntityQueue(db: Store, ner: EntityNer, mock: boolean) {
  let stopping = false, running: Promise<void> | null = null;
  async function claim() {
    return db.transaction(async tx => {
      const now = iso();
      // Reclaim expired leases with a new token. Exhausted jobs become terminal.
      await tx.execute(sql`UPDATE entity_runs SET state='failed', reason='retry_exhausted', token=NULL, lease_until=NULL, updated_at=${now}
        WHERE mock=${mock} AND state IN ('pending','processing') AND attempts >= 3 AND (lease_until IS NULL OR lease_until < ${now})`);
      const rows = await tx.execute(sql`SELECT id FROM entity_runs
        WHERE mock=${mock} AND attempts < 3 AND ((state='pending' AND next_attempt_at <= ${now}) OR (state='processing' AND lease_until < ${now}))
        ORDER BY created_at, id FOR UPDATE SKIP LOCKED LIMIT 1`);
      if (!rows.length) return null;
      const run = (await tx.update(entityRuns).set({ state: 'processing', token: randomUUID(), leaseUntil: after(leaseMs),
        attempts: sql`${entityRuns.attempts} + 1`, updatedAt: now, reason: null }).where(eq(entityRuns.id, String(rows[0].id))).returning())[0];
      const doc = (await tx.select().from(documents).where(eq(documents.id, run.documentId)))[0];
      if (!doc) return null;
      return { run, doc };
    });
  }
  async function work() {
    const job = await claim();
    if (!job) return;
    const { run, doc } = job;
    const owns = () => and(eq(entityRuns.id, run.id), eq(entityRuns.token, run.token!), eq(entityRuns.state, 'processing'), sql`${entityRuns.leaseUntil} > ${iso()}`);
    let lost = false, heartbeatWork = Promise.resolve();
    const heartbeat = setInterval(() => {
      heartbeatWork = heartbeatWork.then(async () => {
        if (stopping) return;
        const renewed = await db.update(entityRuns).set({ leaseUntil: after(leaseMs), updatedAt: iso() })
          .where(and(eq(entityRuns.id, run.id), eq(entityRuns.token, run.token!), eq(entityRuns.state, 'processing'), sql`${entityRuns.leaseUntil} > ${iso()}`)).returning({ id: entityRuns.id });
        if (!renewed.length) lost = true;
      }).catch(() => { lost = true; });
    }, 10000);
    const finish = async (state: string, reason: string | null) => {
      await db.update(entityRuns).set({ state, reason, token: null, leaseUntil: null, updatedAt: iso() }).where(owns());
    };
    try {
      if (analysisKey(doc) !== run.analysisKey) { await finish('failed', 'text_changed'); return; }
      const detected = await ner.detect(doc.extractedText.slice(0, 60000));
      if (stopping || lost) return;
      if (!detected.language) { await finish('skipped', detected.reason ?? 'uncertain_language'); return; }
      const language = detected.language;
      await db.update(entityRuns).set({ language }).where(owns());
      // Stable block records preserve validated work over transient retries.
      const blocks = await db.select().from(entityBlocks).where(eq(entityBlocks.runId, run.id)).orderBy(asc(entityBlocks.startOffset));
      for (const block of blocks) {
        if (stopping || lost) return;
        if (block.completed) continue;
        const text = doc.extractedText.slice(block.contextStart, block.contextEnd);
        if (text.trim().length >= 160) {
          const blockLanguage = await ner.detect(text);
          if (stopping || lost) return;
          if (!blockLanguage.language || blockLanguage.language !== language) { await finish('skipped', blockLanguage.reason ?? 'mixed_language'); return; }
        }
        const result = await ner.analyze(text, language);
        if (stopping || lost) return;
        const mentions = validateMentions(doc, run.id, block, result);
        await db.transaction(async tx => {
          // Fence every block write, including the progress update, against the lease.
          const locked = await tx.select({ id: entityRuns.id }).from(entityRuns).where(and(eq(entityRuns.id, run.id), eq(entityRuns.token, run.token!),
            eq(entityRuns.state, 'processing'), sql`${entityRuns.leaseUntil} > ${iso()}`)).for('update');
          if (!locked.length) { lost = true; return; }
          if (mentions.length) await tx.insert(entityMentions).values(mentions).onConflictDoNothing();
          await tx.update(entityBlocks).set({ completed: true }).where(eq(entityBlocks.id, block.id));
          await tx.update(entityRuns).set({ model: result.model, modelVersion: result.modelVersion,
            completedChars: sql`${entityRuns.completedChars} + ${block.endOffset - block.startOffset}`, updatedAt: iso() }).where(eq(entityRuns.id, run.id));
        });
      }
      if (!stopping && !lost) await finish('completed', null);
    } catch {
      if (!lost) await db.update(entityRuns).set({ state: run.attempts >= 3 ? 'failed' : 'pending', reason: stopping ? 'interrupted' : 'ner_failed',
        token: null, leaseUntil: null, nextAttemptAt: after(Math.min(60000, run.attempts * 5000)), updatedAt: iso() }).where(owns());
    } finally {
      clearInterval(heartbeat); await heartbeatWork;
      if (stopping && !lost) await db.update(entityRuns).set({ state: 'pending', token: null, leaseUntil: null, nextAttemptAt: iso(), updatedAt: iso() }).where(owns());
    }
  }
  function tick() {
    if (stopping || running) return;
    running = work().catch(() => { console.warn('Entity queue unavailable; retrying'); }).finally(() => { running = null; });
  }
  const timer = setInterval(tick, 1000); timer.unref(); tick();
  return { async close() {
    stopping = true; clearInterval(timer); ner.close();
    await running;
  } };
}
