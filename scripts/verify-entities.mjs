import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { chromium } from 'playwright';

// Dedicated browser session: no application database and no real provider calls.
const vite = await createServer({ cacheDir: '.validation/entities-vite-cache', server: { host: '127.0.0.1', port: 5196, strictPort: true } });
let browser;
try {
  const { orderedMentions, validMention } = await vite.ssrLoadModule('/src/entities.ts');
  const text = '😀 Madrid y Madrid';
  const first = { id: 'a', text: 'Madrid', startOffset: 3, endOffset: 9, page: 1, context: text };
  const second = { ...first, id: 'b', startOffset: 12, endOffset: 18 };
  assert.equal(validMention(first, text), true);
  assert.equal(validMention(second, text), true);
  assert.equal(validMention({ ...first, startOffset: 2 }, text), false);
  assert.deepEqual(orderedMentions([second, first]), [first, second]);
  await vite.listen();
  browser = await chromium.launch({ headless: true, channel: 'chrome' });
  const page = await browser.newPage({ viewport: { width: 1400, height: 980 } });
  const errors = [], writes = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/**', route => {
    if (route.request().method() !== 'GET') writes.push(route.request().url());
    return route.fulfill({ json: [] });
  });
  await page.goto('http://127.0.0.1:5196/');
  await page.getByRole('button', { name: 'Entidades del documento', exact: true }).click();
  await page.getByText('Datos de prueba. No se ha ejecutado spaCy.', { exact: true }).waitFor();
  const panel = page.getByRole('region', { name: 'Entidades del documento', exact: true });
  await panel.getByRole('button', { name: 'Austin', exact: true }).focus();
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('[data-entity-passage]').innerText(), 'Austin');
  assert.equal(await panel.getByRole('button', { name: 'Anterior', exact: true }).isDisabled(), true);
  const total = Number((await panel.getByRole('button', { name: 'Austin', exact: true }).locator('xpath=../..').locator('td').last().innerText()));
  await panel.getByText(`1 de ${total}`, { exact: true }).waitFor();
  for (let i = 1; i < total; i++) {
    await panel.getByRole('button', { name: 'Siguiente', exact: true }).click();
    await panel.getByText(`${i + 1} de ${total}`, { exact: true }).waitFor();
    assert.equal(await page.locator('[data-entity-passage]').innerText(), 'Austin');
  }
  assert.equal(await panel.getByRole('button', { name: 'Siguiente', exact: true }).isDisabled(), true);
  await panel.getByRole('button', { name: 'Searle', exact: true }).click();
  assert.equal(await page.locator('[data-entity-passage]').innerText(), 'Searle');
  await page.getByRole('button', { name: 'Resultados del chat', exact: true }).click();
  assert.equal(await page.locator('[data-entity-passage]').count(), 0);
  await page.getByRole('button', { name: 'Entidades del documento', exact: true }).click();
  assert.equal(await page.locator('[data-entity-passage]').count(), 0);
  assert.equal(await panel.getByRole('button', { name: 'Austin', exact: true }).getAttribute('aria-pressed'), 'false');
  await page.getByRole('button', { name: 'Panel lateral', exact: true }).click();
  assert.equal(await page.locator('[data-entity-passage]').count(), 0);
  assert.deepEqual(writes, [], 'Entity navigation must not write annotations or upload demo data');
  for (const width of [1400, 900, 390]) {
    await page.setViewportSize({ width, height: 980 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `Overflow at ${width}`);
  }
  assert.deepEqual(errors, []);
  console.log('PASS entity offsets, keyboard activation, mention navigation, cleanup, no API writes, responsive shell. Mock data only; PDF and real spaCy not exercised.');
} finally {
  await browser?.close();
  await vite.close();
}
