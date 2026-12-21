// Explicit integration: user-provided PDF, offline Docling, local Nomic, isolated PostgreSQL.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { createServer } from "node:http";
import { createApp } from "../app.js";
import { testDatabase } from "./postgres-fixture.js";
import { nomicIndexes, nomicPreparations, documents } from "../db/schema.js";
const input = process.argv[2];
if (!input || !process.env.NOMIC_DOCLING_ARTIFACTS || !process.env.NOMIC_DOCLING_PYTHON) throw Error("Supply a PDF path and local Docling environment");
const db = await testDatabase(), dir = await mkdtemp(resolve("server/tests/nomic-docling-live-"));
let app: Awaited<ReturnType<typeof createApp>> | undefined;
const server = createServer((req, res) => app ? app.app(req, res) : res.writeHead(503).end());
const originalFetch = globalThis.fetch;
let embeddings = 0;
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(url.hostname), "Unexpected external network request");
  if (url.pathname === "/api/embed") embeddings++;
  return originalFetch(input, init);
};
try {
  app = await createApp({ databaseUrl: db.databaseUrl, dataDir: dir, origin: "http://localhost:5181", mode: "live", documentSearch: "nomic" });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address(); assert.ok(address && typeof address !== "string");
  const root = `http://127.0.0.1:${address.port}/api`;
  const file = new FormData(); file.append("file", new Blob([await readFile(input)], { type: "application/pdf" }), "dagne.pdf");
  const uploaded = await fetch(`${root}/documents`, { method: "POST", headers: { "X-Local-Client": "labasad" }, body: file });
  assert.equal(uploaded.status, 201); const document = await uploaded.json() as { id: string };
  const request = { documentId: document.id, question: "busca extractos de esto", selectedText: "Unsupervised learning", allowExternal: false, allowWeb: false };
  const ask = async () => {
    const response = await fetch(`${root}/research`, { method: "POST", headers: { "X-Local-Client": "labasad", "Content-Type": "application/json" }, body: JSON.stringify(request) });
    const result = await response.json() as { answer: string; queries: string[]; websources: unknown[]; conversationId: string; usage: { outputTokens: number } };
    assert.equal(response.status, 200, JSON.stringify(result)); return result;
  };
  const first = await ask();
  assert.deepEqual(first.queries, []); assert.deepEqual(first.websources, []); assert.equal(first.usage.outputTokens, 0);
  const [index] = await app.db.select().from(nomicIndexes); assert.equal(index.snapshot.state, "ready");
  assert.equal((await app.db.select().from(nomicPreparations)).length, 1);
  const [canonical] = await app.db.select().from(documents);
  const reviews = await (await fetch(`${root}/conversations/${first.conversationId}/research`)).json() as { progress: { documentReview: { passages: { startOffset: number; endOffset: number; parts: { startOffset: number; endOffset: number; text: string }[] }[] } } }[];
  const passages = reviews[0].progress.documentReview.passages;
  assert.ok(passages.length > 0);
  assert.deepEqual(passages.map(p => p.startOffset), passages.map(p => p.startOffset).sort((a, b) => a - b));
  const explanation = passages.findIndex(p => p.parts.some(part => part.text.includes("“Unsupervised learning”")));
  assert.ok(explanation >= 0 && explanation < 3);
  for (const passage of passages) for (const part of passage.parts) assert.equal(canonical.extractedText.slice(part.startOffset, part.endOffset), part.text);
  const before = embeddings;
  await app.close();
  app = await createApp({ databaseUrl: db.databaseUrl, dataDir: dir, origin: "http://localhost:5181", mode: "live", documentSearch: "nomic" });
  const again = await ask();
  assert.equal(embeddings, before, "Exact completed result should survive restart without invoking Ollama");
  assert.equal(again.answer, first.answer);
  console.log("PASS real Docling + Nomic via API, source-ordered literal cards, persisted preparation/index, exact reuse after restart, zero external requests", { embeddings, cards: passages.length });
} finally {
  globalThis.fetch = originalFetch; server.closeAllConnections();
  await new Promise<void>(resolve => server.close(() => resolve()));
  await app?.close(); await db.close(); await rm(dir, { recursive: true, force: true });
}
