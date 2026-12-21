// Explicit browser evaluation: isolated PostgreSQL schema, real local Nomic, synthetic text only.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createServer as createViteServer } from "vite";
import { chromium } from "playwright";
import { createApp } from "../app.js";
import { makeProvider } from "../services/providers.js";
import { makeNomicModel } from "../services/nomic.js";
import { makeSemanticDocumentSearch } from "../services/semantic-document-search.js";
import { testDatabase } from "./postgres-fixture.js";

const database = await testDatabase();
const dir = await mkdtemp(resolve("server/tests/nomic-browser-"));
let application: Awaited<ReturnType<typeof createApp>> | undefined;
let vite: Awaited<ReturnType<typeof createViteServer>> | undefined;
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
const http = createServer((req, res) => application ? application.app(req, res) : res.writeHead(503).end());
try {
  await new Promise<void>(resolve => http.listen(0, "127.0.0.1", resolve));
  const address = http.address();
  assert.ok(address && typeof address !== "string");
  const apiOrigin = `http://127.0.0.1:${address.port}`;
  vite = await createViteServer({ configFile: false, envFile: false, root: resolve("."),
    cacheDir: resolve(".validation/nomic-vite-cache"),
    define: { "import.meta.env.VITE_API_BASE_URL": JSON.stringify(apiOrigin) },
    server: { host: "127.0.0.1", port: 0 },
    optimizeDeps: { entries: ["server/tests/browser/nomic.html"] },
  });
  await vite.listen();
  const origin = vite.resolvedUrls!.local[0].replace(/\/$/, "");
  const provider = makeProvider({ mode: "live" });
  let externalCalls = 0, delayNextEmbedding = false;
  let holdIndex = false, releaseIndex!: () => void, enteredIndex!: () => void;
  const indexGate = new Promise<void>(resolve => { releaseIndex = resolve; });
  const indexEntered = new Promise<void>(resolve => { enteredIndex = resolve; });
  provider.json = provider.search = provider.scrape = async () => { externalCalls++; throw Error("Unexpected external call"); };
  const model = makeNomicModel();
  provider.documentSearch = makeSemanticDocumentSearch({ identity: model.identity, async embed(input, usage, signal) {
    if (holdIndex && input[0].startsWith("search_document:")) {
      holdIndex = false; enteredIndex(); await indexGate;
    }
    if (delayNextEmbedding) { delayNextEmbedding = false; await delay(30000, undefined, { signal }); }
    return model.embed(input, usage, signal);
  } });
  application = await createApp({ databaseUrl: database.databaseUrl, dataDir: dir, origin, mode: "live", provider });
  const text = "Los trabajadores pueden decidir cuándo y cómo completar sus tareas sin pedir permiso a un supervisor.\n\nLa vigilancia algorítmica registra cada movimiento y reduce la libertad de organizar el trabajo.\n\nEl comedor sirve sopa y ensalada los lunes.";
  const file = new FormData();
  file.append("file", new Blob([text], { type: "text/plain" }), "synthetic-nomic.txt");
  const uploaded = await fetch(`${apiOrigin}/api/documents`, { method: "POST", headers: { "X-Local-Client": "labasad" }, body: file });
  assert.equal(uploaded.status, 201);
  const uploadedDocument = await uploaded.json() as { id: string };
  browser = await chromium.launch({ headless: true, channel: process.env.NOMIC_BROWSER_CHANNEL ?? "chrome" });
  const page = await browser.newPage();
  const browserErrors: string[] = [];
  page.on("pageerror", error => browserErrors.push(error.message));
  // A prior failed GPT-OSS review must retain its cards without becoming the current search status.
  await page.route("**/api/conversations/*/research", async route => {
    const response = await route.fetch();
    const rows = await response.json();
    const excerpt = text.split("\n\n")[0];
    await route.fulfill({ response, json: [...rows, {
      id: "legacy-gpt-review", status: "failed", error: "RESEARCH_TIMEOUT", progress: {
        phase: "failed", totalBatches: 28, completedBatches: 0,
        documentReview: { key: "legacy-gpt-review", version: 4, passages: [{ id: "legacy-card", passageId: 1,
          startOffset: 0, endOffset: excerpt.length, excerpt, location: "Página 1",
          parts: [{ page: 1, startOffset: 0, endOffset: excerpt.length, text: excerpt, location: "Página 1" }] }],
          pageCoverage: Array.from({ length: 28 }, (_, i) => ({ page: i + 1, state: i < 4 ? "partial" : "pending" })),
        },
      },
    }] });
  });
  const fixture = `${origin}/server/tests/browser/nomic.html?documentId=${uploadedDocument.id}`;
  await page.goto(fixture);
  await page.waitForFunction(() => document.querySelector("select")?.disabled === false);
  assert.equal(await page.locator('input[type="checkbox"]').count(), 1, "Only existing web permission should remain");
  assert.equal(await page.getByText("Revisión incompleta · Resultados parciales", { exact: true }).count(), 0);
  const composer = page.getByRole("textbox", { name: "Pregunta sobre el documento" });
  await composer.fill("Encuentra extractos sobre autonomía de los trabajadores");
  const request = page.waitForRequest(req => req.method() === "POST" && req.url().endsWith("/api/research"));
  await composer.press("Enter");
  assert.deepEqual({ allowExternal: (await request).postDataJSON().allowExternal, allowWeb: (await request).postDataJSON().allowWeb }, { allowExternal: false, allowWeb: false });
  await page.waitForFunction(() => document.querySelectorAll(".ask-message").length === 2);
  await page.waitForSelector(".search-result-locate");
  assert.equal(await composer.inputValue(), "");
  assert.equal(await page.getByRole("alert").count(), 0);
  await page.getByText("Búsqueda completada", { exact: true }).waitFor();
  assert.equal(await page.getByText("Revisión incompleta · Resultados parciales", { exact: true }).count(), 0);
  assert.equal(await page.getByText(/Páginas pendientes:/).count(), 0);
  await page.locator(".search-result-locate").first().click();
  const location = await page.evaluate(() => (window as unknown as { nomicLocated: { startOffset: number; endOffset: number } }).nomicLocated);
  assert.ok(text.slice(location.startOffset, location.endOffset).includes("Los trabajadores"));
  console.log("PASS Enter starts real local Nomic without consent; existing cards and canonical navigation work");

  await page.reload();
  await page.waitForFunction(() => document.querySelectorAll(".ask-message").length === 2 && !document.querySelector("select")?.disabled);
  await page.waitForSelector(".search-result-locate");
  const cardCount = await page.locator(".search-result-card").count();
  assert.equal(await page.locator('input[type="checkbox"]').count(), 1);
  console.log("PASS history and structured cards restore from isolated PostgreSQL without a consent prompt");
  await page.getByText("Búsqueda completada", { exact: true }).waitFor();
  assert.equal(await page.getByText(/Páginas pendientes:/).count(), 0);
  console.log("PASS legacy GPT-OSS partial coverage does not mask the current Nomic status or remove historical cards");

  await composer.fill("Encuentra extractos sobre reproducción de ballenas en el océano");
  await composer.press("Enter");
  await page.waitForFunction(() => document.querySelectorAll(".ask-message").length === 4);
  assert.ok((await page.locator(".ask-message").last().innerText()).includes("No he encontrado extractos"));
  assert.equal(await page.locator(".search-result-card").count(), cardCount);
  console.log("PASS absent topic returns no fabricated extracts");

  await page.getByRole("checkbox", { name: "Permitir búsquedas públicas generadas en Firecrawl." }).check();
  assert.equal(await page.locator('input[type="checkbox"]').count(), 2);
  await composer.fill("Compara con evidencia externa");
  await composer.press("Enter");
  await page.getByRole("alert").waitFor();
  assert.ok((await page.getByRole("alert").innerText()).includes("consent"));
  assert.equal(await composer.inputValue(), "Compara con evidencia externa");
  assert.equal(externalCalls, 0);
  console.log("PASS external research still requires consent and preserves its draft");

  await page.getByRole("checkbox", { name: "Permitir búsquedas públicas generadas en Firecrawl." }).uncheck();
  delayNextEmbedding = true;
  await composer.fill("Encuentra extractos sobre libertad laboral");
  await composer.press("Enter");
  await page.waitForFunction(() => document.querySelector('textarea[readonly]'));
  // Wait for the backend's pending record rather than cancelling before POST starts.
  const conversations = await (await fetch(`${apiOrigin}/api/documents/${uploadedDocument.id}/conversations`)).json() as { id: string }[];
  const tracking = `${apiOrigin}/api/conversations/${conversations[0].id}/research`;
  for (let attempt = 0; attempt < 100; attempt++) {
    const records = await (await fetch(tracking)).json() as { status: string }[];
    if (records.some(record => record.status === "pending")) break;
    await delay(20);
    assert.ok(attempt < 99, "No pending local search");
  }
  await page.getByRole("button", { name: "Cancelar", exact: true }).click();
  await page.waitForFunction(() => document.querySelector('[role="alert"]')?.textContent?.includes("cancelada"));
  assert.equal(await composer.inputValue(), "Encuentra extractos sobre libertad laboral");
  for (let attempt = 0; attempt < 100; attempt++) {
    const records = await (await fetch(tracking)).json() as { error: string | null }[];
    if (records.some(record => record.error === "RESEARCH_CANCELLED")) break;
    await delay(20);
    assert.ok(attempt < 99, "Cancellation was not persisted");
  }
  assert.deepEqual(browserErrors, []);
  assert.equal(externalCalls, 0);
  console.log("PASS cancellation stops local work, preserves the draft and persists cancellation; no external calls");

  await page.unroute("**/api/conversations/*/research");
  const progressiveText = "La autonomía permite decidir.\n\nLa autonomía incluye organizar las tareas.";
  const progressiveFile = new FormData();
  progressiveFile.append("file", new Blob([progressiveText], { type: "text/plain" }), "progressive.txt");
  const progressiveDocument = await (await fetch(`${apiOrigin}/api/documents`, { method: "POST", headers: { "X-Local-Client": "labasad" }, body: progressiveFile })).json() as { id: string };
  holdIndex = true;
  await page.goto(`${origin}/server/tests/browser/nomic.html?documentId=${progressiveDocument.id}`);
  await page.waitForFunction(() => document.querySelector("select")?.disabled === false);
  await composer.fill("Encuentra extractos sobre autonomía");
  await composer.press("Enter");
  try {
    await indexEntered;
    await page.waitForFunction(() => document.querySelectorAll(".search-result-card").length === 2);
    assert.equal(await composer.getAttribute("readonly"), "");
    assert.equal(await page.getByText("Búsqueda completada", { exact: true }).count(), 0);
    const found: number[] = [];
    for (const button of await page.locator(".search-result-locate").all()) {
      await button.click();
      const located = await page.evaluate(() => (window as unknown as { nomicLocated: { startOffset: number; endOffset: number } }).nomicLocated);
      assert.ok(progressiveText.slice(located.startOffset, located.endOffset).includes("autonomía"));
      found.push(located.startOffset);
    }
    assert.deepEqual(found, [...found].sort((a, b) => a - b));
    releaseIndex();
    await page.getByText("Búsqueda completada", { exact: true }).waitFor();
    assert.equal(await page.locator(".search-result-card").count(), 2);
    console.log("PASS literal cards are visible and navigable in source order while indexing and POST are pending; completion preserves them");
  } finally { releaseIndex(); }

} finally {
  await browser?.close();
  await vite?.close();
  http.closeAllConnections();
  await new Promise<void>(resolve => http.close(() => resolve()));
  await application?.close();
  await database.close();
  await rm(dir, { recursive: true, force: true });
}
