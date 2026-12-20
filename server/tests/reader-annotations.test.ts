import { beforeEach, afterEach, describe, it, expect } from 'vitest';
import request from 'supertest';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createApp } from '../app.js';
import { testDatabase } from './postgres-fixture.js';
import { readerPdf } from './reader-fixture.js';

describe('PDF anchors and existing highlight contracts', () => {
  let fixture: Awaited<ReturnType<typeof testDatabase>>, app: Awaited<ReturnType<typeof createApp>>, dir: string;
  beforeEach(async () => { fixture = await testDatabase(); dir = mkdtempSync(join(tmpdir(), 'goodpoint-reader-')); app = await createApp({ databaseUrl: fixture.databaseUrl, dataDir: dir, origin: 'http://localhost:5181', mode: 'mock' }); });
  afterEach(async () => { if (app) await app.close(); if (dir) rmSync(dir, { recursive: true, force: true }); if (fixture) await fixture.close(); });
  const client = () => request(app.app);
  const write = (r: request.Test) => r.set('X-Local-Client', 'labasad');
  async function upload() { return (await write(client().post('/api/documents')).attach('file', readerPdf(), 'columns.pdf').expect(201)).body; }
  async function body(id: string) {
    const canonical = (await client().get(`/api/documents/${id}/content`).expect(200)).body;
    const anchors = (await client().get(`/api/documents/${id}/reader-annotations`).expect(200)).body;
    return { version: 1, fileDigest: anchors.fileDigest, selectedText: canonical.text.slice(0, 12), startOffset: 0, endOffset: 12, page: 1,
      position: { pageIndex: 0, rects: [[40, 740, 100, 754]] }, sortIndex: '00000|000000|00046', color: '#fff09b', note: 'Saved PDF note' };
  }
  it('atomically saves, retries concurrently without duplicates, restores and preserves questions/favorites', async () => {
    const doc = await upload(), value = await body(doc.id), route = `/api/documents/${doc.id}/reader-annotations/STABLE01`;
    const [a, b] = await Promise.all([write(client().put(route)).send(value).expect(200), write(client().put(route)).send(value).expect(200)]);
    expect(a.body.highlight.id).toBe(b.body.highlight.id);
    const id = a.body.highlight.id;
    const question = (await write(client().post(`/api/documents/${doc.id}/questions`)).send({ content: 'Why?' }).expect(201)).body;
    await write(client().patch(`/api/highlights/${id}`)).send({ isFavorite: true, questionIds: [question.id] }).expect(200);
    const saved = (await write(client().put(route)).send({ ...value, color: '#abcdef' }).expect(200)).body;
    expect(saved.highlight).toMatchObject({ isFavorite: true, questionIds: [question.id], color: '#abcdef', note: value.note });
    await app.close();
    app = await createApp({ databaseUrl: fixture.databaseUrl, dataDir: dir, origin: 'http://localhost:5181', mode: 'mock' });
    expect((await client().get(`/api/documents/${doc.id}/highlights`).expect(200)).body).toHaveLength(1);
    expect((await client().get(`/api/documents/${doc.id}/reader-annotations`).expect(200)).body.annotations[0]).toMatchObject({ highlightId: id, annotationId: 'STABLE01', position: value.position });
    await write(client().delete(`/api/highlights/${id}`)).expect(204);
    expect((await client().get(`/api/documents/${doc.id}/reader-annotations`).expect(200)).body.annotations).toEqual([]);
    await write(client().delete(route)).expect(204);
  });
  it('rejects invalid anchors without creating partial highlights and invalidates geometry on old PATCH', async () => {
    const doc = await upload(), value = await body(doc.id), route = `/api/documents/${doc.id}/reader-annotations/STABLE02`;
    for (const patch of [{ selectedText: 'wrong' }, { page: 2 }, { position: { pageIndex: 0, rects: [[0, 0, 0, 1]] } }, { unexpected: true }])
      await write(client().put(route)).send({ ...value, ...patch }).expect(400);
    await write(client().put(route)).send({ ...value, fileDigest: 'a'.repeat(64) }).expect(409);
    expect((await client().get(`/api/documents/${doc.id}/highlights`).expect(200)).body).toEqual([]);
    const saved = (await write(client().put(route)).send(value).expect(200)).body;
    await write(client().patch(`/api/highlights/${saved.highlight.id}`)).send({ startOffset: 0 }).expect(200);
    expect((await client().get(`/api/documents/${doc.id}/reader-annotations`).expect(200)).body.annotations).toEqual([]);
  });
  it('attaches legacy highlights once and rejects cross-document identity reassignment', async () => {
    const doc = await upload(), other = await upload(), value = await body(doc.id);
    const highlight = (await write(client().post(`/api/documents/${doc.id}/highlights`)).send({ selectedText: value.selectedText, startOffset: 0, endOffset: 12, page: 1 }).expect(201)).body;
    const route = `/api/documents/${doc.id}/reader-annotations/LEGACY01`;
    await write(client().put(route)).send({ ...value, highlightId: highlight.id }).expect(200);
    await write(client().put(`/api/documents/${doc.id}/reader-annotations/LEGACY02`)).send({ ...value, highlightId: highlight.id }).expect(409);
    await write(client().put(`/api/documents/${other.id}/reader-annotations/LEGACY01`)).send({ ...value, highlightId: highlight.id }).expect(400);
    await write(client().delete(route)).expect(204);
    expect((await client().get(`/api/documents/${doc.id}/highlights`).expect(200)).body).toEqual([]);
  });
});
