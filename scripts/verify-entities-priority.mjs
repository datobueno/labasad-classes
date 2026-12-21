import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { chromium } from 'playwright';

// Synthetic HTTP fixtures only: no database, uploads, providers or real document data.
const vite = await createServer({ cacheDir: '.validation/entities-priority-vite-cache', server: { host: '127.0.0.1', port: 5197, strictPort: true } });
let browser;
try {
  await vite.listen();
  browser = await chromium.launch({ headless: true, channel: 'chrome' });
  const page = await browser.newPage({ viewport: { width: 420, height: 1000 } });
  const errors = [], writes = [];
  page.on('pageerror', error => errors.push(error.message));
  const entities = Array.from({ length: 123 }, (_, i) => ({ id: `entity-${i}`, name: `Entidad ${i}`, category: 'person', mentionCount: i < 60 ? 2 : 1, group: i < 60 ? 'priority' : 'secondary' }));
  let release;
  let holdMentions = false;
  await page.route('**/api/**', async route => {
    if (route.request().method() !== 'GET') writes.push(route.request().url());
    const url = new URL(route.request().url());
    const other = url.pathname.includes('/two/');
    const runId = other ? 'run-two' : 'run-one';
    if (url.pathname.endsWith('/status')) return route.fulfill({ json: { runId, state: 'completed', missingPages: [], mock: true } });
    if (url.pathname.endsWith('/mentions')) {
      if (holdMentions) await new Promise(resolve => { release = resolve; });
      return route.fulfill({ json: { runId, entityId: 'entity-0', total: 2, nextOffset: null,
        mentions: [0, 1].map(i => ({ id: `mention-${i}`, text: 'Entidad 0', startOffset: i * 100, endOffset: i * 100 + 9, page: i + 1, context: `Contexto ${i}` })) } }).catch(() => {});
    }
    const offset = Number(url.searchParams.get('offset') ?? 0);
    const items = other ? [] : entities.slice(offset, offset + 50);
    return route.fulfill({ json: { runId, total: other ? 0 : 123, groupTotals: other ? { priority: 0, secondary: 0 } : { priority: 60, secondary: 63 }, entities: items,
      nextOffset: other || offset + items.length === 123 ? null : offset + items.length } });
  });
  await page.goto('http://127.0.0.1:5197/server/tests/browser/entities-priority.html');
  const priority = page.getByRole('region', { name: 'Entidades prioritarias', exact: true });
  const secondary = page.getByRole('region', { name: 'Entidades secundarias', exact: true });
  await page.getByText('123 entidades', { exact: true }).waitFor();
  assert.equal(await priority.getByRole('button').count(), 50);
  await secondary.getByText('0 de 63 cargadas. Usa «Más entidades» para ver las restantes.', { exact: true }).waitFor();
  assert.equal(await secondary.getByText('No hay entidades secundarias.').count(), 0);
  await priority.getByRole('button', { name: 'Entidad 0', exact: true }).focus();
  const firstRow = priority.locator('tbody tr').first();
  const rowBox = await firstRow.boundingBox();
  assert.equal(rowBox.height, 40);
  assert.equal(await firstRow.locator('.entity-name').evaluate(el => getComputedStyle(el, '::after').boxShadow), 'rgba(161, 161, 161, 0.5) 0px 0px 0px 3px');
  await page.screenshot({ path: '.validation/entities-table-focus.png' });
  await page.keyboard.press('Space');
  await page.getByText('1 de 2', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Siguiente', exact: true }).click();
  await page.getByText('2 de 2', { exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Siguiente', exact: true }).isDisabled(), true);
  assert.equal(await page.getByLabel('Aparición localizada').innerText(), 'mention-1');
  // The mentions cell and blank left edge activate the same native button.
  await firstRow.hover();
  assert.equal(await firstRow.evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(245, 245, 245)');
  await page.mouse.move(rowBox.x + rowBox.width - 4, rowBox.y + 20);
  await page.mouse.down();
  assert.equal(await firstRow.evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(229, 229, 229)');
  await page.mouse.up();
  await page.getByText('1 de 2', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Siguiente', exact: true }).click();
  await firstRow.click({ position: { x: 2, y: 20 } });
  await page.getByText('1 de 2', { exact: true }).waitFor();
  for (let i = 0; i < 2; i++) await page.getByRole('button', { name: 'Más entidades', exact: true }).click();
  await secondary.getByRole('button', { name: 'Entidad 122', exact: true }).waitFor();
  assert.equal(await priority.getByRole('button').count(), 60);
  assert.equal(await secondary.getByRole('button').count(), 63);
  assert.equal(await page.getByRole('button', { name: 'Más entidades', exact: true }).count(), 0);
  // Focus refresh must not replace the complete list with its first page.
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.getByText('Datos de prueba. No se ha ejecutado spaCy.', { exact: true }).waitFor();
  assert.equal(await secondary.getByRole('button').count(), 63);
  await page.screenshot({ path: '.validation/entities-priority-panel.png', fullPage: true });
  for (const width of [420, 390, 320]) {
    await page.setViewportSize({ width, height: 1000 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `Overflow at ${width}`);
  }
  await page.getByRole('button', { name: 'Cambiar documento', exact: true }).click();
  await priority.getByText('No hay entidades prioritarias.', { exact: true }).waitFor();
  await secondary.getByText('No hay entidades secundarias.', { exact: true }).waitFor();
  assert.equal(await page.getByLabel('Aparición localizada').innerText(), '');
  await page.getByRole('button', { name: 'Cambiar documento', exact: true }).click();
  await priority.getByRole('button', { name: 'Entidad 0', exact: true }).waitFor();
  holdMentions = true;
  await priority.getByRole('button', { name: 'Entidad 0', exact: true }).click();
  await page.waitForFunction(() => document.body.textContent.includes('Localizando aparición'));
  await page.getByRole('button', { name: 'Cambiar documento', exact: true }).click();
  await priority.getByText('No hay entidades prioritarias.', { exact: true }).waitFor();
  release?.();
  assert.equal(await page.getByLabel('Aparición localizada').innerText(), '');
  assert.deepEqual(errors, []); assert.deepEqual(writes, []);
  console.log('PASS entity groups, complete totals, 123 paginated entities, keyboard, chronological mentions, visibility refresh, document cancellation and narrow layouts. Synthetic HTTP only.');
} finally {
  await browser?.close();
  await vite.close();
}
