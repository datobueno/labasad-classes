// Explicit evaluation: real local Nomic, synthetic documents, no database, keys or telemetry.
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { makeProvider } from "../services/providers.js";
import { investigate } from "../agents/research.js";
import { buildResearchContext } from "../services/research-context.js";
import { researchLimits } from "../services/research-limits.js";
import { initialProgress, ResearchTracker, withResearch } from "../services/research-progress.js";
import { makeNomicModel } from "../services/nomic.js";
import { semanticChunks, semanticQuery } from "../services/semantic-document-search.js";

const limits = researchLimits({}, "ollama");
const provider = makeProvider({ mode: "live", documentSearch: "nomic", limits });
// Any accidental generation or public search is a test failure, never a paid request.
provider.json = async () => { throw Error("Unexpected generative call"); };
provider.search = async () => { throw Error("Unexpected web search"); };
provider.scrape = async () => { throw Error("Unexpected scrape"); };
const texts = {
  es: "Los trabajadores pueden decidir cuándo y cómo completar sus tareas sin pedir permiso a un supervisor.\n\nLa vigilancia algorítmica registra cada movimiento y reduce la libertad de organizar el trabajo.\n\nEl comedor sirve sopa y ensalada los lunes.\n\nLos edificios tienen ventanas dobles para conservar el calor.",
  en: "Workers can choose their own schedules and methods without asking a supervisor for permission.\n\nAlgorithmic monitoring tracks every action and limits workers' freedom to organize their tasks.\n\nThe cafeteria serves soup and salad every Monday.\n\nThe building has double glazed windows to conserve heat.",
};
let failures = 0;
for (const lang of ["es", "en"] as const) {
  const text = texts[lang];
  const document = { id: `synthetic-nomic-${lang}`, position: 0, title: "Synthetic Nomic evaluation", authors: "",
    folderId: null, filePath: "unused.txt", mimeType: "text/plain", extractedText: text,
    pages: [{ page: 1, startOffset: 0, text }], extractionStatus: "ready", size: text.length, createdAt: "", updatedAt: "" };
  const cases = [
    { name: `${lang}: autonomía sin coincidencia literal`, question: "Encuentra extractos sobre autonomía de los trabajadores", expected: lang === "es" ? "Los trabajadores pueden decidir" : "Workers can choose" },
    { name: `${lang}: restricción algorítmica`, question: "Encuentra extractos sobre cómo la vigilancia limita la libertad laboral", expected: lang === "es" ? "La vigilancia algorítmica" : "Algorithmic monitoring" },
    { name: `${lang}: tema ausente`, question: "Encuentra extractos sobre reproducción de ballenas en el océano", expected: null },
  ];
  for (const test of cases) {
    const tracker = new ResearchTracker(initialProgress(limits.requestTimeoutMs), async () => {});
    const usage = { inputTokens: 0, outputTokens: 0, searchCalls: 0, scrapeCalls: 0 }, started = performance.now();
    try {
      if (process.env.NOMIC_EVALUATION_SCORES === "1") {
        const model = makeNomicModel(), chunks = semanticChunks(document);
        const vectors = await model.embed([...chunks.map(chunk => `search_document: ${chunk.text}`), `search_query: ${semanticQuery(test.question, "")}`], usage, AbortSignal.timeout(limits.requestTimeoutMs));
        const query = vectors.at(-1)!;
        console.log("SCORES", test.name, chunks.map((_, i) => Math.round(vectors[i].reduce((sum, value, j) => sum + value * query[j], 0) * 1000) / 1000));
      }
      const context = buildResearchContext(document, { question: test.question, selectedText: "", allowWeb: false }, [], [], limits);
      const result = await withResearch(tracker, () => investigate(provider, context, usage, [], AbortSignal.timeout(limits.requestTimeoutMs), limits, document));
      const passages = tracker.snapshot().documentReview?.passages ?? [];
      if (test.expected) assert.ok(result.answer.includes(test.expected), "Expected relevant extract missing");
      else assert.equal(passages.length, 0, "Unrelated question returned extracts");
      for (const passage of passages) for (const part of passage.parts ?? []) assert.equal(text.slice(part.startOffset, part.endOffset), part.text);
      assert.equal(usage.outputTokens + usage.searchCalls + usage.scrapeCalls, 0);
      console.log("PASS", test.name, { ms: Math.round(performance.now() - started), passages: passages.length, inputTokens: usage.inputTokens });
    } catch (error) {
      failures++;
      console.error("FAIL", test.name, error instanceof Error ? error.message : "NOMIC_EVALUATION_FAILED");
    } finally { await tracker.stop("completed"); }
  }
}
if (failures) process.exitCode = 1;
