import { Router } from 'express';
import { and, asc, count, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import type { Store } from '../db/index.js';
import { documents, entityRuns, entityMentions } from '../db/schema.js';
import { getDocument } from './library.js';
import { prioritizeEntities } from '../services/entities-priority.js';
import { ApiError, conflict, missing } from '../middleware/errors.js';

const pagination = z.object({ offset: z.coerce.number().int().min(0).max(10000000).default(0), limit: z.coerce.number().int().min(1).max(100).default(50), runId: z.string().uuid() });
export function entityRoutes(db: Store, available: boolean) {
  const router = Router();
  router.get('/entities/status', async (req, res) => {
    const ids = z.string().transform(value => value.split(',')).pipe(z.array(z.string().uuid()).min(1).max(50)).parse(req.query.documentIds);
    if (!available) throw new ApiError(503, 'ENTITIES_NOT_READY', 'La extracción de entidades requiere la migración 0007_entities.sql.');
    const rows = await db.select({ documentId: documents.id, runId: entityRuns.id, state: entityRuns.state, mock: entityRuns.mock }).from(documents)
      .leftJoin(entityRuns, eq(entityRuns.documentId, documents.id)).where(inArray(documents.id, ids));
    res.set('Cache-Control', 'no-store').json(rows.map(row => ({ ...row, state: row.state ?? 'not_analyzed', mock: row.mock ?? false })));
  });
  async function getRun(documentId: string) {
    await getDocument(db, documentId);
    if (!available) throw new ApiError(503, 'ENTITIES_NOT_READY', 'La extracción de entidades requiere la migración 0007_entities.sql.');
    return (await db.select().from(entityRuns).where(eq(entityRuns.documentId, documentId)))[0];
  }
  router.get('/documents/:id/entities/status', async (req, res) => {
    const run = await getRun(req.params.id);
    res.set('Cache-Control', 'no-store').json(run ? { runId: run.id, state: run.state, completedChars: run.completedChars,
      totalChars: run.totalChars, reason: run.reason, language: run.language, model: run.model, modelVersion: run.modelVersion,
      missingPages: run.missingPages, mock: run.mock } : { runId: null, state: 'not_analyzed', completedChars: 0, totalChars: 0,
      reason: null, language: null, model: null, modelVersion: null, missingPages: [], mock: false });
  });
  router.get('/documents/:id/entities', async (req, res) => {
    const query = pagination.parse(req.query), run = await getRun(req.params.id);
    if (!run || run.id !== query.runId || run.state !== 'completed') throw conflict('Entity result is not available for this run');
    const where = eq(entityMentions.runId, run.id);
    const doc = await getDocument(db, req.params.id);
    const mentions = await db.select({ id: entityMentions.id, entityId: entityMentions.entityId, text: entityMentions.text,
      category: entityMentions.category, startOffset: entityMentions.startOffset, endOffset: entityMentions.endOffset })
      .from(entityMentions).where(where);
    const result = prioritizeEntities(doc.extractedText, mentions);
    const groups = result.entities.slice(query.offset, query.offset + query.limit);
    res.set('Cache-Control', 'no-store').json({ runId: run.id, total: result.entities.length, groupTotals: result.groupTotals, entities: groups,
      nextOffset: query.offset + groups.length < result.entities.length ? query.offset + groups.length : null });
  });
  router.get('/documents/:id/entities/:entityId/mentions', async (req, res) => {
    const query = pagination.parse(req.query), run = await getRun(req.params.id);
    if (!run || run.id !== query.runId || run.state !== 'completed') throw conflict('Entity result is not available for this run');
    const where = and(eq(entityMentions.runId, run.id), eq(entityMentions.entityId, req.params.entityId));
    const [{ total }] = await db.select({ total: count() }).from(entityMentions).where(where);
    if (!total) throw missing('Entity');
    const doc = await getDocument(db, req.params.id);
    const mentions = await db.select().from(entityMentions).where(where).orderBy(asc(entityMentions.startOffset), asc(entityMentions.endOffset), asc(entityMentions.id)).limit(query.limit).offset(query.offset);
    res.set('Cache-Control', 'no-store').json({ runId: run.id, entityId: req.params.entityId, total,
      mentions: mentions.map(({ runId, entityId, ...mention }) => ({ ...mention, context: doc.extractedText.slice(Math.max(0, mention.startOffset - 80), Math.min(doc.extractedText.length, mention.endOffset + 80)) })),
      nextOffset: query.offset + mentions.length < total ? query.offset + mentions.length : null });
  });
  return router;
}
