import { resolve } from 'node:path';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { createApp } from '../server/app.ts';
import { testDatabase } from '../server/tests/postgres-fixture.ts';
import { readerPdf } from '../server/tests/reader-fixture.ts';

const database = await testDatabase();
const dataDir = resolve('validation-zotero-data');
mkdirSync(dataDir, { recursive: true });
const api = await createApp({ databaseUrl: database.databaseUrl, dataDir, origin: 'http://localhost:5189', mode: 'mock' });
const server = api.app.listen(8798, '127.0.0.1', async () => {
  async function upload(bytes: Buffer, name: string) {
    const form = new FormData();
    form.append('file', new Blob([bytes], { type: 'application/pdf' }), name);
    const response = await fetch('http://127.0.0.1:8798/api/documents', { method: 'POST', headers: { 'X-Local-Client': 'labasad' }, body: form });
    if (!response.ok) throw Error(await response.text());
    return response.json();
  }
  const doc = await upload(readerPdf(), 'Zotero columns fixture.pdf');
  const scanned = await upload(readerPdf(false), 'Zotero scanned fixture.pdf');
  const example = await upload(readFileSync(resolve('public/assets/lector-ejemplo.pdf')), 'Zotero original example.pdf');
  mkdirSync(resolve('.validation/zotero-browser-data'), { recursive: true });
  writeFileSync(resolve('.validation/zotero-browser-data/fixture.json'), JSON.stringify({ documentId: doc.id, scannedId: scanned.id, exampleId: example.id }));
  console.log('Zotero browser fixture ready at http://127.0.0.1:8798');
});
for (const event of ['SIGINT', 'SIGTERM'] as const) process.once(event, () => server.close(async () => { await api.close(); await database.close(); process.exit(0); }));
