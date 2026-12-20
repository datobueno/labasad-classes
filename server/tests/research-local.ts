// Explicit local model evaluation: no database, credentials, telemetry or paid calls.
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { makeProvider, type Provider, type Evidence } from "../services/providers.js";
import { buildResearchContext } from "../services/research-context.js";
import { researchLimits } from "../services/research-limits.js";
import { investigate } from "../agents/research.js";

const limits = researchLimits({}); // Same default budgets and deadlines as the product.
const text = "La generación solar depende de la luz disponible.\n\nLas baterías almacenan energía solar sobrante para utilizarla por la noche.\n\nLa capacidad y el coste limitan el almacenamiento con baterías.";
const document = { id: "local-synthetic-evaluation", position: 0, title: "Documento sintético de prueba", authors: "",
  folderId: null, filePath: "unused.txt", mimeType: "text/plain", extractedText: text,
  pages: [{ page: 1, startOffset: 0, text }], extractionStatus: "ready", size: text.length, createdAt: "", updatedAt: "" };
const model = makeProvider({ mode: "live", modelProvider: "ollama", ollamaBaseUrl: process.env.OLLAMA_BASE_URL, limits });
const fixture: Evidence = { url: "https://example.com/local-fixture", title: "Fuente sintética para pruebas locales",
  description: "Las baterías permiten almacenar energía solar y utilizarla de noche.",
  excerpt: "Esta fuente sintética de prueba explica que las baterías almacenan el excedente solar para su uso nocturno. La capacidad disponible limita cuánto puede almacenarse." };
// Compose real inference with synthetic web evidence only in this evaluation script.
const provider: Provider = { ...model,
  async search(_query, usage, signal) { signal.throwIfAborted(); usage.searchCalls++; return [fixture]; },
  async scrape(_hit, usage, signal) { signal.throwIfAborted(); usage.scrapeCalls++; return fixture; },
};
const cases = [
  { name: "respuesta documental sin web", question: "¿Para qué se utilizan las baterías según el fragmento?", allowWeb: false },
  { name: "planificación y síntesis con citas de fuente simulada", question: "¿Qué evidencia respalda el uso nocturno de las baterías?", allowWeb: true },
  { name: "búsqueda de pasajes literales", question: 'Busca pasajes sobre "baterías" en este documento.', allowWeb: false },
];
let failures = 0;
for (const test of cases) {
  const context = buildResearchContext(document, { ...test, selectedText: "Las baterías" }, [], [], limits);
  const usage = { inputTokens: 0, outputTokens: 0, searchCalls: 0, scrapeCalls: 0 }, queries: string[] = [];
  const started = performance.now();
  try {
    const result = await investigate(provider, context, usage, queries, AbortSignal.timeout(limits.requestTimeoutMs), limits, document);
    assert.ok(result.answer.trim());
    assert.ok(usage.inputTokens > 0 && usage.outputTokens > 0);
    if (test.allowWeb) {
      assert.ok(queries.length > 0 && result.evidence.length === 1);
      assert.ok(result.answer.includes("[1]")); // Citation validation also runs inside the real pipeline.
      assert.equal(result.evidence[0].url, fixture.url);
    } else {
      assert.equal(usage.searchCalls + usage.scrapeCalls, 0);
      assert.equal(result.evidence.length, 0);
    }
    if (test.name === "búsqueda de pasajes literales") {
      assert.ok(result.answer.includes("Las baterías almacenan energía solar sobrante para utilizarla por la noche."));
      assert.ok(result.answer.includes("La capacidad y el coste limitan el almacenamiento con baterías."));
    }
    console.log("PASS:", test.name, { seconds: Math.round((performance.now() - started) / 100) / 10, usage });
  } catch (error) {
    failures++;
    console.error("FAIL:", test.name, { seconds: Math.round((performance.now() - started) / 100) / 10,
      code: error instanceof Error && "code" in error ? error.code : "LOCAL_EVALUATION_FAILED" });
  }
}
if (failures) process.exitCode = 1;
else console.log("PASS: local GPT-OSS with unchanged product budgets; synthetic document and simulated web only.");
