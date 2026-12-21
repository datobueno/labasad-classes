import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { resolve } from 'node:path';
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { createApp } from '../server/app.js';
import { testDatabase } from '../server/tests/postgres-fixture.js';

// Synthetic originals only. This fixture never uses the application's database.
function entityPdf() {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [4 0 R 6 0 R] /Count 2 >>', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  for (let page = 0; page < 2; page++) {
    const lines = Array.from({ length: 28 }, (_, index) => `Microsoft researchers in London compare the results of study ${page * 28 + index + 1}.`);
    const stream = `BT /F1 11 Tf 40 740 Td ${lines.map((line, i) => `${i ? '0 -24 Td ' : ''}(${line}) Tj`).join(' ')} ET`;
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 640 800] /Resources << /Font << /F1 3 0 R >> >> /Contents ${objects.length + 2} 0 R >>`);
    objects.push(`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`);
  }
  let pdf = '%PDF-1.4\n'; const offsets = [0];
  objects.forEach((value, i) => { offsets.push(Buffer.byteLength(pdf)); pdf += `${i + 1} 0 obj\n${value}\nendobj\n`; });
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.slice(1).map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf);
}
const database = await testDatabase();
let application: Awaited<ReturnType<typeof createApp>> | undefined, server: ReturnType<Awaited<ReturnType<typeof createApp>>['app']['listen']> | undefined;
let vite: Awaited<ReturnType<typeof createServer>> | undefined, browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
  const deny = async (): Promise<never> => { throw Error('External research is prohibited in this fixture'); };
  application = await createApp({ databaseUrl: database.databaseUrl, dataDir: mkdtempSync(resolve('server/tests/entities-live-')),
    origin: 'http://127.0.0.1:5197', mode: 'live', provider: { mock: false, json: deny, search: deny, scrape: deny } });
  server = application.app.listen(8799, '127.0.0.1');
  await new Promise<void>(resolve => server!.once('listening', resolve));
  const root = 'http://127.0.0.1:8799/api';
  const form = new FormData(); form.append('file', new Blob([entityPdf()]), 'Entities synthetic fixture.pdf');
  const uploaded = await fetch(`${root}/documents`, { method: 'POST', headers: { 'X-Local-Client': 'labasad' }, body: form });
  assert.equal(uploaded.status, 201); const doc = await uploaded.json() as { id: string };
  assert.equal((await fetch(`${root}/documents/${doc.id}/file`)).status, 200);
  let status: any;
  for (let attempt = 0; attempt < 120; attempt++) {
    status = await (await fetch(`${root}/documents/${doc.id}/entities/status`)).json();
    if (['completed', 'skipped', 'failed'].includes(status.state)) break;
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  assert.equal(status.state, 'completed', JSON.stringify(status)); assert.equal(status.mock, false);
  assert.equal(status.model, 'en_core_web_sm');
  const groups = await (await fetch(`${root}/documents/${doc.id}/entities?runId=${status.runId}`)).json() as any;
  assert.equal(groups.entities.find((e: any) => e.name === 'Microsoft').mentionCount, 56);
  vite = await createServer({ cacheDir: '.validation/entities-live-cache', server: { host: '127.0.0.1', port: 5197, strictPort: true },
    define: { 'import.meta.env.VITE_API_BASE_URL': JSON.stringify('http://127.0.0.1:8799') } });
  await vite.listen(); browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 1450, height: 980 } }), errors: string[] = [], writes: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => { if (request.url().includes('/api/') && request.method() !== 'GET') writes.push(request.url()); });
  await page.goto('http://127.0.0.1:5197/');
  await page.getByRole('button', { name: 'Biblioteca', exact: true }).click();
  await page.getByRole('button', { name: 'Entities synthetic fixture.pdf', exact: true }).click();
  try { await page.waitForFunction(() => document.querySelector('.zotero-host')?.getAttribute('aria-busy') === 'false'); }
  catch (error) { console.log('PDF diagnostics', await page.locator('.zotero-status').allTextContents(), errors); await page.screenshot({ path: '.validation/entities-pdf-failure.png' }); throw error; }
  await page.getByRole('button', { name: 'Panel lateral', exact: true }).click();
  await page.getByRole('button', { name: 'Entidades del documento', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Entidades del documento', exact: true });
  await panel.getByRole('button', { name: 'Microsoft', exact: true }).click();
  const frame = page.frames().find(frame => frame.url().includes('zotero-reader.html'))!;
  await frame.waitForFunction(() => Boolean((window as any)._reader?._primaryView._highlightedPosition));
  const position = await frame.evaluate(() => (window as any)._reader._primaryView._highlightedPosition);
  await page.waitForTimeout(2300);
  assert.deepEqual(await frame.evaluate(() => (window as any)._reader._primaryView._highlightedPosition), position, 'Highlight must survive the upstream two-second timeout');
  for (let i = 1; i < 51; i++) {
    await panel.getByRole('button', { name: 'Siguiente', exact: true }).click();
    await panel.getByText(`${i + 1} de 56`, { exact: true }).waitFor();
  }
  await frame.waitForFunction(() => (window as any)._reader?._primaryView._highlightedPosition?.pageIndex === 1);
  await frame.waitForFunction(() => {
    const view = (window as any)._reader._primaryView;
    const rect = view.getPositionBoundingViewRect(view._highlightedPosition);
    const viewport = view._iframeWindow.document.getElementById('viewerContainer');
    return rect[1] >= viewport.scrollTop && rect[3] <= viewport.scrollTop + viewport.clientHeight;
  });
  await page.screenshot({ path: '.validation/entities-pdf.png' });
  await page.getByRole('button', { name: 'Panel lateral', exact: true }).click();
  await frame.waitForFunction(() => (window as any)._reader._primaryView._highlightedPosition === null);
  await page.getByRole('button', { name: 'Panel lateral', exact: true }).click();
  await page.getByRole('button', { name: 'Entidades del documento', exact: true }).click();
  await panel.getByRole('button', { name: 'Microsoft', exact: true }).click();
  await page.locator('summary[aria-label="Opciones de la fuente"]').click();
  await page.getByRole('button', { name: 'Vista de texto', exact: true }).click();
  await page.locator('[data-entity-passage]').waitFor();
  assert.equal(await page.locator('[data-entity-passage]').innerText(), 'Microsoft');
  assert.deepEqual(writes, [], 'Location must never save an annotation');
  assert.deepEqual(await (await fetch(`${root}/documents/${doc.id}/highlights`)).json(), []);
  assert.deepEqual(errors, []);
  console.log('PASS real spaCy, automatic PDF processing, 56 mentions, API pagination, repeated positions across pages, persistent PDF overlay, cleanup and text fallback; no paid calls or application data.');
} finally {
  await browser?.close(); await vite?.close();
  if (server) await new Promise<void>((resolve, reject) => server!.close(error => error ? reject(error) : resolve()));
  await application?.close(); await database.close();
}
