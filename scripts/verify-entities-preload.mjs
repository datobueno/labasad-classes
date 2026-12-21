import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { chromium } from 'playwright';
const vite = await createServer({ cacheDir: '.validation/entities-preload-cache', server: { host: '127.0.0.1', port: 5198, strictPort: true } });
let browser;
try {
  await vite.listen();
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: 800, height: 700 } });
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.goto('http://127.0.0.1:5198/server/tests/browser/entities-preload.html');
  const row = page.locator('[data-entity-id="one-0"]');
  await row.locator('.entity-skeleton').first().waitFor();
  assert.equal((await row.boundingBox()).height, 40);
  assert.deepEqual(await row.locator('.entity-skeleton').first().evaluate(el => { const s = getComputedStyle(el); return [s.height, s.width, s.borderRadius, s.backgroundColor]; }), ['16px', '56px', '9999px', 'rgb(245, 245, 245)']);
  await page.screenshot({ path: '.validation/entities-preload/loading.png' });
  await page.evaluate(() => { window.holdInitial = false; });
  await page.getByRole('button', { name: 'Entidad 0', exact: true }).waitFor();
  assert.ok((await page.evaluate(() => window.prepared)).includes('one-0-0'));
  await page.waitForFunction(() => window.active === 0 && window.prepared.length > 2);
  const initial = await page.evaluate(() => ({ loads: [...window.loads], prepared: [...window.prepared] }));
  assert.ok(initial.loads.length < 20, `Unexpected full-list preload: ${initial.loads.length}`);
  await page.getByRole('button', { name: 'Entidad 0', exact: true }).click();
  assert.deepEqual(await page.evaluate(() => window.located), ['one-0-0']);
  assert.equal(await page.evaluate(() => window.loads.filter(id => id === 'one-0').length), 1);
  await page.locator('.reader-results').evaluate(el => { el.scrollTop = 1200; });
  await page.getByRole('button', { name: 'Entidad 30', exact: true }).waitFor();
  assert.ok((await page.evaluate(() => window.prepared)).includes('one-30-0'));
  assert.equal(await page.evaluate(() => window.maxActive <= 2), true);
  await page.locator('.reader-results').evaluate(el => { el.scrollTop = 0; });
  await page.getByRole('button', { name: 'Entidad 0', exact: true }).click();
  assert.equal(await page.evaluate(() => window.loads.filter(id => id === 'one-0').length), 1);
  await page.getByRole('button', { name: 'Cambiar', exact: true }).click();
  await page.getByRole('button', { name: 'Entidad 0', exact: true }).waitFor();
  assert.ok((await page.evaluate(() => window.prepared)).includes('two-0-0'));
  // Exercise the real PDF bridge and engine against a generated, non-user document.
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 640 800] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  const stream = 'BT /F1 12 Tf 40 740 Td (Microsoft researchers in London.) Tj ET';
  objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  let pdf = '%PDF-1.4\n'; const offsets = [0];
  objects.forEach((value, i) => { offsets.push(Buffer.byteLength(pdf)); pdf += `${i + 1} 0 obj\n${value}\nendobj\n`; });
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.slice(1).map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  const writes = [];
  await page.route('**/api/**', route => {
    if (route.request().method() !== 'GET') writes.push(route.request().url());
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/file')) return route.fulfill({ contentType: 'application/pdf', body: Buffer.from(pdf) });
    return route.fulfill({ json: path.endsWith('/reader-annotations') ? { fileDigest: 'synthetic', annotations: [] } : [] });
  });
  await page.goto('http://127.0.0.1:5198/server/tests/browser/entities-preload-pdf.html');
  await page.waitForFunction(() => document.querySelector('.zotero-host')?.getAttribute('aria-busy') === 'false');
  const frame = page.frames().find(frame => frame.url().includes('zotero-reader.html'));
  await frame.evaluate(() => {
    const reader = window._reader, original = reader.hostPageChars.bind(reader);
    window.charCalls = 0;
    reader.hostPageChars = (...args) => { window.charCalls++; return original(...args); };
  });
  await page.evaluate(async () => {
    const target = { startOffset: 0, endOffset: 9, text: 'Microsoft' };
    await Promise.all([window.pdfHandle.current.prepareLocation(target), window.pdfHandle.current.prepareLocation(target)]);
  });
  const calls = await frame.evaluate(() => window.charCalls);
  assert.equal(calls, 1, 'Concurrent preparation must share coordinate resolution');
  assert.equal(await frame.evaluate(() => Boolean(window._reader._primaryView._highlightedPosition)), false, 'Preparation must not navigate or highlight');
  await page.evaluate(() => window.pdfHandle.current.locate({ startOffset: 0, endOffset: 9, text: 'Microsoft' }));
  await frame.waitForFunction(() => Boolean(window._reader._primaryView._highlightedPosition));
  assert.equal(await frame.evaluate(() => window.charCalls), calls, 'Click must reuse the prepared coordinates');
  assert.deepEqual(writes, [], 'Location must never save an annotation');
  assert.deepEqual(errors, []);
  console.log('PASS real PDF preparation/cached navigation with no writes; viewport preload, bounded concurrency, ready-before-name, Figma skeleton geometry, cached clicks, scrolling and document invalidation');
} finally { await browser?.close(); await vite.close(); }
