import assert from "node:assert/strict";
import { createServer } from "vite";
import { chromium } from "playwright";

// Synthetic UI fixture only: no application database, user documents or model calls.
const vite = await createServer({ configFile: false, appType: "custom", cacheDir: ".validation/extract-stream-cache", server: { host: "127.0.0.1", port: 0, hmr: false } });
vite.middlewares.use("/__extract_stream", async (_req, res) => {
  res.setHeader("Content-Type", "text/html");
  res.end(await vite.transformIndexHtml("/__extract_stream", `<div id="root"></div><script type="module">
    import React from 'react';
    import { createRoot } from 'react-dom/client';
    import { AskAnything } from '/src/AskAnything.tsx';
    createRoot(document.getElementById('root')).render(React.createElement(AskAnything, {
      documentId:'fixture', value:'', onValueChange:()=>{}, selectedText:'', highlightIds:[], clearSelection:()=>{},
      composerContainer:null, onOpenResults:()=>{}, onLocatePassage:part=>{window.__locatedPart=part}
    }));
  </script>`));
});
let browser;
try {
  await vite.listen();
  browser = await chromium.launch({ headless: true, channel: "chrome" });
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const card = (startOffset, endOffset, excerpt) => ({ id: `key:${startOffset}:${endOffset}`, passageId: startOffset + 1,
    startOffset, endOffset, excerpt, location: `Página 1 · caracteres ${startOffset + 1}–${endOffset}` });
  let phase = 0, resumedRequest;
  await page.route("**/api/**", async route => {
    const path = new URL(route.request().url()).pathname;
    let body;
    if (path === "/api/health") body = { mode: "live" };
    else if (path === "/api/research" && route.request().method() === "POST") {
      resumedRequest = route.request().postDataJSON(); phase = 3;
      body = { conversationId: "conversation", answer: "Revisión completada.", websources: [] };
    }
    else if (path.endsWith("/conversations")) body = [{ id: "conversation" }];
    else if (path.endsWith("/messages")) body = [{ id: "answer", role: "assistant",
      content: "Búsqueda en todo el texto extraído.\n\n1. Página 1 · caracteres 1–500\n«No debe convertirse en una tarjeta sin sus partes persistidas.»",
      research: { id: "review", status: "completed", websources: [] } }];
    else if (path.endsWith("/research")) body = [{ id: "review", status: phase < 2 ? "pending" : phase === 2 ? "failed" : "completed", error: phase === 2 ? "RESEARCH_TIMEOUT" : null,
      progress: { totalBatches: 3, completedBatches: phase, phase: phase < 2 ? "reviewing" : phase === 2 ? "failed" : "completed",
        documentReview: { key: "key", version: 4, request: { question: "Explain learning", selectedText: "Learning", highlightIds: [] },
          blocks: [0, 1, 2].map(index => ({ id: `block-${index}`, state: index < phase ? "completed" : "pending" })),
          pageCoverage: [{ page: 1, state: phase >= 2 ? "completed" : "partial" }, { page: 2, state: phase >= 3 ? "completed" : "partial" }, { page: 3, state: phase >= 3 ? "completed" : "pending" }],
          passages: phase === 0 ? [{ ...card(100, 120, "Primera tarjeta literal."), groupId: "idea" }]
          : [{ ...card(100, 120, "Primera tarjeta literal."), groupId: "idea" },
            { ...card(90, 185, "Segunda tarjeta que contiene el intervalo anterior.\n[…]\nConclusión en la página siguiente."), groupId: "idea", relation: "comparative",
              parts: [{ page: 1, startOffset: 90, endOffset: 130, text: "Segunda tarjeta que contiene el intervalo anterior.", location: "Página 1" },
                { page: 2, startOffset: 150, endOffset: 185, text: "Conclusión en la página siguiente.", location: "Página 2" }] }] } } }];
    else throw Error(`Unexpected fixture request: ${path}`);
    await route.fulfill({ json: body, headers: { "Access-Control-Allow-Origin": "*" } });
  });
  const url = `http://127.0.0.1:${vite.httpServer.address().port}/__extract_stream`;
  await page.goto(url);
  const cards = page.locator(".search-results-list > li");
  await cards.first().waitFor();
  assert.equal(await cards.count(), 1);
  await page.getByText("Revisando documento · 0/3 bloques").waitFor();
  await cards.first().evaluate(element => { element.dataset.originalCard = "yes"; });
  phase = 1;
  await page.getByText("Segunda tarjeta que contiene el intervalo anterior.", { exact: true }).waitFor();
  assert.equal(await cards.count(), 2);
  assert.match(await cards.first().innerText(), /Primera tarjeta literal/);
  assert.equal(await cards.first().getAttribute("data-original-card"), "yes", "The first card must not remount when a containing interval arrives");
  phase = 2;
  await page.getByText("Revisión incompleta · Resultados parciales", { exact: true }).waitFor();
  assert.equal(await cards.count(), 2);
  await page.reload();
  await page.getByText("Revisión incompleta · Resultados parciales", { exact: true }).waitFor();
  assert.equal(await cards.count(), 2, "Validated partial cards survive a reload");
  await page.getByText("Contexto comparativo", { exact: true }).waitFor();
  assert.equal(await page.getByRole("link", { name: /Ver cita relacionada/ }).count(), 2);
  const related = page.getByRole("link", { name: /Ver cita relacionada/ }).first();
  const target = await related.getAttribute("href");
  const targetCard = page.locator(`[id=${JSON.stringify(target.slice(1))}]`);
  assert.equal(await targetCard.count(), 1, "Related-card links must point to a visible card");
  await page.emulateMedia({ reducedMotion: "reduce" });
  const scrollStyle = await page.addStyleTag({ content: ".conversation-view .search-results-list { height: 240px; } .search-results-list > li:first-child { margin-bottom: 500px; }" });
  await page.evaluate(() => history.replaceState(null, "", "#/reader"));
  const readerUrl = page.url();
  await related.click();
  assert.equal(await targetCard.evaluate(element => document.activeElement === element), true, "Related navigation must focus its destination");
  assert.equal(await targetCard.evaluate(element => getComputedStyle(element).outlineStyle), "solid", "The destination must be visibly marked");
  assert.equal(await page.locator(".search-results-list").evaluate(element => element.scrollTop > 0), true, "Related navigation must scroll the results panel");
  assert.equal(page.url(), readerUrl, "Related navigation must preserve the reader URL");
  await targetCard.getByRole("link", { name: /Ver cita relacionada/ }).focus();
  await page.keyboard.press("Enter");
  assert.equal(await cards.first().evaluate(element => document.activeElement === element), true, "Keyboard navigation must return to the related card");
  assert.equal(page.url(), readerUrl);
  await scrollStyle.evaluate(element => element.remove());
  await page.getByRole("button", { name: "Ver parte del extracto: Página 2", exact: true }).click();
  assert.equal((await page.evaluate(() => window.__locatedPart)).startOffset, 150);
  assert.equal((await page.evaluate(() => window.__locatedPart)).endOffset, 185);
  await page.getByText(/Páginas pendientes: 3/).waitFor();
  const resume = page.getByRole("button", { name: "Continuar revisión", exact: true });
  assert.equal(await resume.isDisabled(), true, "Resuming requires current consent");
  await page.getByRole("checkbox", { name: /Autorizar el uso del modelo/ }).check();
  await page.getByRole("checkbox", { name: /Permitir búsquedas públicas/ }).check();
  await cards.first().evaluate(element => { element.dataset.beforeResume = "yes"; });
  await resume.click();
  await page.getByText("Revisión completa", { exact: true }).waitFor();
  assert.equal(resumedRequest.resumeResearchId, "review");
  assert.equal(resumedRequest.question, "Explain learning");
  assert.equal(resumedRequest.selectedText, "Learning");
  assert.deepEqual(resumedRequest.highlightIds, []);
  assert.equal(resumedRequest.allowExternal, true);
  assert.equal(resumedRequest.allowWeb, false, "Continuing a document review must not enable web research");
  assert.equal(await cards.count(), 2);
  assert.equal(await cards.first().getAttribute("data-before-resume"), "yes", "Resuming must not remount confirmed cards");
  const legacy = await browser.newPage();
  legacy.on("pageerror", error => errors.push(error.message));
  await legacy.route("**/api/**", async route => {
    const path = new URL(route.request().url()).pathname;
    const body = path === "/api/health" ? { mode: "mock" }
      : path.endsWith("/conversations") ? [{ id: "legacy" }]
      : path.endsWith("/messages") ? [{ id: "historical", role: "assistant",
        content: "Búsqueda en todo el texto extraído.\n\n1. Página 1 · caracteres 1–27\n«Extracto histórico literal.»",
        research: { id: "old-review", status: "completed", websources: [] } }]
      : path.endsWith("/research") ? [{ id: "old-review", status: "completed", progress: null }] : [];
    await route.fulfill({ json: body, headers: { "Access-Control-Allow-Origin": "*" } });
  });
  await legacy.goto(url);
  await legacy.getByRole("button", { name: "Ver extracto en el documento: Extracto histórico literal.", exact: true }).waitFor();
  assert.equal(await legacy.locator(".search-results-list > li").count(), 1, "Historical text-only reviews must remain readable");
  await legacy.close();
  assert.deepEqual(errors, []);
  console.log("PASS: progressive cards, stable order/reload, literal parts and navigation, comparative groups, coverage and consented resume.");
} finally {
  await browser?.close();
  await vite.close();
}
