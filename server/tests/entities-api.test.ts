import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { eq } from 'drizzle-orm';
import { createApp } from '../app.js';
import { documents, entityBlocks, entityMentions, entityRuns } from '../db/schema.js';
import type { EntityNer } from '../services/entities-python.js';
import { testDatabase } from './postgres-fixture.js';
import { connectDatabase } from '../db/index.js';
import { readerPdf } from './reader-fixture.js';

describe('durable entity processing and paginated reading', () => {
  let fixture: Awaited<ReturnType<typeof testDatabase>>, app: Awaited<ReturnType<typeof createApp>>, dir: string;
  let language: 'es' | null, calls: number, returnEmpty: boolean, gate: Promise<void> | null;
  const ner = (): EntityNer => ({ async detect() { return { language, reason: language ? null : 'unsupported_language' }; },
    async analyze(text) {
      calls++;
      await gate;
      const mentions = [];
      for (let start = text.indexOf('Left'); start >= 0; start = text.indexOf('Left', start + 4)) mentions.push({ text: 'Left', label: 'ORG', category: 'organization' as const, startOffset: start, endOffset: start + 4 });
      return { model: 'fixture', modelVersion: '1', mentions: returnEmpty ? [] : mentions };
    }, close() {} });
  beforeEach(async () => {
    language = 'es'; calls = 0; returnEmpty = false; gate = null;
    fixture = await testDatabase(); dir = mkdtempSync(join(tmpdir(), 'entities-test-'));
    app = await createApp({ databaseUrl: fixture.databaseUrl, dataDir: dir, origin: 'http://localhost:5181', mode: 'mock', entityNer: ner() });
  });
  afterEach(async () => { if (app) await app.close(); if (dir) rmSync(dir, { recursive: true, force: true }); if (fixture) await fixture.close(); });
  const client = () => request(app.app);
  async function upload(hasText = true) { return (await client().post('/api/documents').set('X-Local-Client', 'labasad').attach('file', readerPdf(hasText), 'fixture.pdf').expect(201)).body; }
  async function finished(id: string) {
    for (let i = 0; i < 80; i++) {
      const run = (await app.db.select().from(entityRuns).where(eq(entityRuns.documentId, id)))[0];
      if (['completed', 'skipped', 'failed'].includes(run.state)) return run;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw Error('Entity processing did not finish');
  }
  it('processes unopened uploads, publishes exact mentions and preserves existing contracts', async () => {
    const [one, two] = await Promise.all([upload(), upload()]);
    expect(one).not.toHaveProperty('entities'); expect(one).not.toHaveProperty('extractedText');
    const [run, other] = await Promise.all([finished(one.id), finished(two.id)]);
    expect(run.state).toBe('completed'); expect(other.state).toBe('completed'); expect(calls).toBe(2);
    const status = (await client().get(`/api/documents/${one.id}/entities/status`).expect(200)).body;
    expect(status).toMatchObject({ runId: run.id, state: 'completed', mock: true, completedChars: run.totalChars });
    expect((await client().get(`/api/entities/status?documentIds=${one.id},${two.id}`).expect(200)).body).toHaveLength(2);
    await client().get('/api/entities/status?documentIds=invalid').expect(400);
    const groups = (await client().get(`/api/documents/${one.id}/entities?runId=${run.id}&limit=1`).expect(200)).body;
    expect(groups.total).toBe(1); expect(groups.entities[0].mentionCount).toBe(2);
    const path = `/api/documents/${one.id}/entities/${groups.entities[0].id}/mentions?runId=${run.id}&limit=1`;
    const first = (await client().get(path).expect(200)).body;
    const second = (await client().get(path + '&offset=1').expect(200)).body;
    expect(first.nextOffset).toBe(1); expect(second.nextOffset).toBeNull(); expect(second.mentions[0].page).toBe(2);
    const content = (await client().get(`/api/documents/${one.id}/content`).expect(200)).body.text;
    for (const mention of [...first.mentions, ...second.mentions]) expect(content.slice(mention.startOffset, mention.endOffset)).toBe(mention.text);
    expect((await client().get(`/api/documents/${one.id}/highlights`).expect(200)).body).toEqual([]);
    await client().get(`/api/documents/${one.id}/entities?runId=${other.id}`).expect(409);
    await client().get(`/api/documents/${one.id}/entities?runId=${run.id}&limit=101`).expect(400);
    expect(calls).toBe(2);
  });
  it('distinguishes no text, unsupported language and zero mentions', async () => {
    const scanned = await upload(false);
    expect(await finished(scanned.id)).toMatchObject({ state: 'skipped', reason: 'no_text' }); expect(calls).toBe(0);
    language = null;
    const unsupported = await upload(); expect(await finished(unsupported.id)).toMatchObject({ state: 'skipped', reason: 'unsupported_language' });
    expect(calls).toBe(0);
    language = 'es'; returnEmpty = true;
    const empty = await upload(), run = await finished(empty.id);
    expect(run.state).toBe('completed');
    expect((await client().get(`/api/documents/${empty.id}/entities?runId=${run.id}`).expect(200)).body).toMatchObject({ total: 0, entities: [] });
  });
  it('classifies before pagination, returns global group totals and keeps bibliographic navigation', async () => {
    const doc = await upload(), run = await finished(doc.id);
    const priority = Array.from({ length: 60 }, (_, i) => `Priority${i}`);
    const secondary = Array.from({ length: 62 }, (_, i) => `Single${i}`);
    const text = [...secondary, ...priority, ...priority].join(' ') + '\nReferences\nSmith, J. (2020). Single0.\nJones, A. (2021). Bibliographic.\n';
    await app.db.update(documents).set({ extractedText: text }).where(eq(documents.id, doc.id));
    await app.db.delete(entityMentions).where(eq(entityMentions.runId, run.id));
    const names = new Set([...priority, ...secondary, 'Bibliographic']);
    const rows = [...text.matchAll(/\b(?:Priority\d+|Single\d+|Bibliographic)\b/gu)].map(match => ({
      id: `mention-${match.index}`, runId: run.id, entityId: match[0], text: match[0], category: 'organization', label: 'ORG',
      startOffset: match.index!, endOffset: match.index! + match[0].length, page: 1, endPage: 1,
    }));
    await app.db.insert(entityMentions).values(rows);
    const path = `/api/documents/${doc.id}/entities?runId=${run.id}`;
    const pages = [];
    for (const offset of [0, 50, 100]) {
      const page = (await client().get(`${path}&offset=${offset}&limit=50`).expect(200)).body;
      expect(page.total).toBe(123);
      expect(page.groupTotals).toEqual({ priority: 60, secondary: 63 });
      expect(page.nextOffset).toBe(offset === 100 ? null : offset + 50);
      pages.push(...page.entities);
    }
    expect(pages.map(entity => entity.id)).toEqual([...priority, ...secondary, 'Bibliographic']);
    expect(new Set(pages.map(entity => entity.id))).toEqual(names);
    expect(pages.slice(0, 60).every(entity => entity.group === 'priority')).toBe(true);
    expect(pages.slice(60).every(entity => entity.group === 'secondary')).toBe(true);
    expect(pages.find(entity => entity.id === 'Single0').mentionCount).toBe(2);
    const mentions = (await client().get(`/api/documents/${doc.id}/entities/Single0/mentions?runId=${run.id}`).expect(200)).body;
    expect(mentions.total).toBe(2);
    expect(mentions.mentions[0].startOffset).toBe(0);
    expect(mentions.mentions[1].startOffset).toBeGreaterThan(text.indexOf('References'));
    expect(calls).toBe(1);
  });
  it('does not reprocess an existing document merely by reading it', async () => {
    const doc = await upload(); const run = await finished(doc.id);
    await app.db.delete(entityRuns).where(eq(entityRuns.id, run.id));
    expect((await client().get(`/api/documents/${doc.id}/entities/status`).expect(200)).body.state).toBe('not_analyzed');
    expect(await app.db.select().from(entityRuns)).toEqual([]); expect(calls).toBe(1);
  });
  it('recovers an expired lease without duplicating persisted mentions', async () => {
    const doc = await upload(); const run = await finished(doc.id); const before = await app.db.select().from(entityMentions);
    await app.close();
    const connection = connectDatabase(fixture.databaseUrl);
    try { await connection.db.update(entityRuns).set({ state: 'processing', token: 'old-token', attempts: 1, leaseUntil: '2000-01-01T00:00:00.000Z' }).where(eq(entityRuns.id, run.id)); }
    finally { await connection.close(); }
    app = await createApp({ databaseUrl: fixture.databaseUrl, dataDir: dir, origin: 'http://localhost:5181', mode: 'mock', entityNer: ner() });
    expect(await finished(doc.id)).toMatchObject({ state: 'completed', attempts: 2, completedChars: run.totalChars });
    expect(await app.db.select().from(entityMentions)).toEqual(before);
    expect(calls).toBe(1);
  });
  it('deletes jobs, blocks and mentions with their document', async () => {
    const doc = await upload(); await finished(doc.id);
    await client().delete(`/api/documents/${doc.id}`).set('X-Local-Client', 'labasad').expect(204);
    expect(await app.db.select().from(entityRuns)).toEqual([]);
    expect(await app.db.select().from(entityBlocks)).toEqual([]);
    expect(await app.db.select().from(entityMentions)).toEqual([]);
    await client().get(`/api/documents/${doc.id}/entities/status`).expect(404);
  });
  it('rejects late block writes from a worker whose token was replaced', async () => {
    let release!: () => void;
    gate = new Promise(resolve => { release = resolve; });
    const doc = await upload();
    try {
      for (let i = 0; i < 80 && calls === 0; i++) await new Promise(resolve => setTimeout(resolve, 50));
      expect(calls).toBe(1);
      const [run] = await app.db.select().from(entityRuns).where(eq(entityRuns.documentId, doc.id));
      await client().get(`/api/documents/${doc.id}/entities?runId=${run.id}`).expect(409);
      await app.db.update(entityRuns).set({ token: 'replacement-worker', leaseUntil: new Date(Date.now() + 120000).toISOString() }).where(eq(entityRuns.id, run.id));
      release();
      await new Promise(resolve => setTimeout(resolve, 200));
      expect(await app.db.select().from(entityMentions)).toEqual([]);
      expect((await app.db.select().from(entityRuns))[0]).toMatchObject({ token: 'replacement-worker', completedChars: 0 });
      expect((await app.db.select().from(entityBlocks))[0].completed).toBe(false);
    } finally { release(); }
  });
  it('does not resurrect a document deleted during analysis', async () => {
    let release!: () => void;
    gate = new Promise(resolve => { release = resolve; });
    const doc = await upload();
    try {
      for (let i = 0; i < 80 && calls === 0; i++) await new Promise(resolve => setTimeout(resolve, 50));
      expect(calls).toBe(1);
      await client().delete(`/api/documents/${doc.id}`).set('X-Local-Client', 'labasad').expect(204);
      release(); await new Promise(resolve => setTimeout(resolve, 200));
      expect(await app.db.select().from(entityRuns)).toEqual([]);
      expect(await app.db.select().from(entityMentions)).toEqual([]);
    } finally { release(); }
  });
});
