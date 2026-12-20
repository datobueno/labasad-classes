import { Router } from 'express';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { Store } from '../db/index.js';
import { documents, highlights, highlightQuestions, readerAnnotations } from '../db/schema.js';
import { storage } from '../services/storage.js';
import { readerWrite } from '../services/reader-anchor.js';
import { conflict, invalid, missing } from '../middleware/errors.js';
import { dates, getDocument, now } from './library.js';

export function readerAnnotationRoutes(db: Store, dataDir: string) {
  const router = Router(), files = storage(dataDir);
  const identity = z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/);
  async function original(id: string) {
    const doc = await getDocument(db, id);
    if (doc.mimeType !== 'application/pdf') throw invalid('Reader anchors require a PDF');
    let bytes: Buffer;
    try { bytes = await readFile(files.path(doc.filePath)); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw missing('Original PDF'); throw error; }
    return { doc, digest: createHash('sha256').update(bytes).digest('hex') };
  }
  router.get('/documents/:id/reader-annotations', async (req, res) => {
    const { digest } = await original(req.params.id);
    const annotations = await db.select().from(readerAnnotations).where(eq(readerAnnotations.documentId, req.params.id));
    res.json({ fileDigest: digest, annotations: annotations.filter(a => a.fileDigest === digest) });
  });
  router.put('/documents/:id/reader-annotations/:annotationId', async (req, res) => {
    const annotationId = identity.parse(req.params.annotationId), body = readerWrite.parse(req.body);
    const { doc, digest } = await original(req.params.id);
    if (body.fileDigest !== digest) throw conflict('Original PDF changed; reload the document');
    const { startOffset: start, endOffset: end, selectedText } = body;
    const page = doc.pages.find(p => start >= p.startOffset && start < p.startOffset + p.text.length);
    const lastPage = body.position.pageIndex + (body.position.nextPageRects ? 2 : 1);
    const finalPage = doc.pages.find(p => end > p.startOffset && end <= p.startOffset + p.text.length);
    if (end <= start || doc.extractedText.slice(start, end) !== selectedText || !page || page.page !== body.page
      || body.position.pageIndex !== page.page - 1 || !finalPage || finalPage.page !== lastPage)
      throw invalid('PDF selection does not match canonical offsets and pages');
    const result = await db.transaction(async tx => {
      // Serializes identity creation and deletes, including concurrent retried PUTs.
      const owner = await tx.select({ id: documents.id }).from(documents).where(eq(documents.id, doc.id)).for('update');
      if (!owner.length) throw missing('Document');
      const current = (await tx.select().from(readerAnnotations).where(and(eq(readerAnnotations.documentId, doc.id), eq(readerAnnotations.annotationId, annotationId))))[0];
      if (current && body.highlightId && current.highlightId !== body.highlightId) throw conflict('Annotation already belongs to another highlight');
      const highlightId = current?.highlightId ?? body.highlightId ?? randomUUID();
      let existing = (await tx.select().from(highlights).where(eq(highlights.id, highlightId)))[0];
      if (body.highlightId && (!existing || existing.documentId !== doc.id)) throw invalid('Highlight belongs to another document or is missing');
      const linked = (await tx.select().from(readerAnnotations).where(eq(readerAnnotations.highlightId, highlightId)))[0];
      if (linked && linked.annotationId !== annotationId) throw conflict('Highlight already has a reader anchor');
      const attrs = { selectedText, startOffset: start, endOffset: end, page: page.page,
        anchor: { prefix: doc.extractedText.slice(Math.max(0, start - 80), start), suffix: doc.extractedText.slice(end, end + 80) },
        color: body.color ?? existing?.color ?? '#fff09b', note: body.note ?? existing?.note ?? '', updatedAt: now() };
      if (existing) existing = (await tx.update(highlights).set(attrs).where(eq(highlights.id, highlightId)).returning())[0];
      else existing = (await tx.insert(highlights).values({ id: highlightId, documentId: doc.id, ...dates(), ...attrs, isFavorite: false }).returning())[0];
      const anchor = { highlightId, documentId: doc.id, annotationId, version: 1, fileDigest: digest, position: body.position, sortIndex: body.sortIndex, ...dates() };
      const saved = (await tx.insert(readerAnnotations).values(anchor).onConflictDoUpdate({ target: readerAnnotations.highlightId,
        set: { position: body.position, sortIndex: body.sortIndex, fileDigest: digest, updatedAt: now() } }).returning())[0];
      const questionIds = (await tx.select({ id: highlightQuestions.questionId }).from(highlightQuestions).where(eq(highlightQuestions.highlightId, highlightId))).map(q => q.id);
      return { highlight: { ...existing, questionIds }, readerAnnotation: saved };
    });
    res.json(result);
  });
  router.delete('/documents/:id/reader-annotations/:annotationId', async (req, res) => {
    const annotationId = identity.parse(req.params.annotationId);
    await db.transaction(async tx => {
      const doc = await tx.select({ id: documents.id }).from(documents).where(eq(documents.id, req.params.id)).for('update');
      if (!doc.length) throw missing('Document');
      const anchor = (await tx.select().from(readerAnnotations).where(and(eq(readerAnnotations.documentId, req.params.id), eq(readerAnnotations.annotationId, annotationId))))[0];
      if (anchor) await tx.delete(highlights).where(eq(highlights.id, anchor.highlightId));
    });
    res.sendStatus(204);
  });
  return router;
}
