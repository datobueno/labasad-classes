// Explicit, read-only evaluation of a user-supplied PDF. Never part of npm test or library import.
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { resolve, relative } from "node:path";
import { execFileSync } from "node:child_process";
import { performance } from "node:perf_hooks";
import { parseDocument } from "../services/document-parser.js";
import { makeNomicModel } from "../services/nomic.js";
import { makeNomicV1Baseline } from "./nomic-v1-baseline.js";
import { makeSemanticDocumentSearch } from "../services/semantic-document-search.js";
import { digest, prepareNomicDocument } from "../services/nomic-preparation.js";
import { nomicLayout } from "../services/nomic-layout.js";
import { mapDoclingLayout, type DoclingResult } from "../services/nomic-docling.js";
import { buildResearchContext } from "../services/research-context.js";
import { researchLimits } from "../services/research-limits.js";
import { initialProgress, ResearchTracker, withResearch, type DocumentReview, type DocumentPassage } from "../services/research-progress.js";
import type { NomicIndexStore, IndexSnapshot } from "../services/nomic-index-store.js";
const args = process.argv.slice(2), value = (flag: string) => args[args.indexOf(flag) + 1];
if (!args.includes("--pdf") || !args.includes("--output")) throw Error("Usage: --pdf path --output repo/path.json [--docling repo/export.json]");
const output = resolve(value("--output"));
if (relative(process.cwd(), output).startsWith("..")) throw Error("Evaluation output must remain inside this repository");
const started = performance.now(), bytes = await readFile(value("--pdf")), parsed = await parseDocument(bytes, "dagne.pdf");
const parseMs = performance.now() - started;
const document = { ...parsed, id: digest(bytes), position: 0, title: "Explicit Dagne evaluation", authors: "", folderId: null,
  filePath: "unused.pdf", size: bytes.length, createdAt: "", updatedAt: "" };
const docling: (DoclingResult & { peakRssBytes?: number }) | undefined = args.includes("--docling") ? JSON.parse(await readFile(value("--docling"), "utf8")) : undefined;
const hints = docling ? mapDoclingLayout(await nomicLayout(document, bytes), docling) : [];
const prepared = prepareNomicDocument(document, hints);
// Manually identified regions of the Dagne example; fail explicitly if another PDF is supplied.
const page5 = document.pages.find(page => page.page === 5)!;
const definitionStart = document.extractedText.indexOf("“Unsupervised learning”", page5.startOffset);
const definitionEnd = document.extractedText.indexOf("Although often categorized", definitionStart);
const referencesStart = document.extractedText.indexOf("S Sutton & Andrew G Barto", definitionEnd);
assert.ok(definitionStart >= page5.startOffset && definitionEnd > definitionStart && referencesStart > definitionEnd, "Dagne evaluation landmarks differ; review the manual labels first");
const referencesEnd = page5.startOffset + page5.text.indexOf("This content downloaded");
const intersects = (a: { startOffset: number; endOffset: number }, start: number, end: number) => a.startOffset < end && a.endOffset > start;
function quality(passages: DocumentPassage[]) {
  const firstExplanation = passages.findIndex(passage => passage.parts?.some(part => intersects(part, definitionStart, definitionEnd)));
  return { firstExplanationPositionInSourceOrder: firstExplanation < 0 ? null : firstExplanation + 1,
    explanationInFirst3: firstExplanation >= 0 && firstExplanation < 3,
    cardsMixingDefinitionAndReferences: passages.filter(passage => passage.parts?.some(part => intersects(part, definitionStart, definitionEnd)) && passage.parts.some(part => intersects(part, referencesStart, referencesEnd))).length,
    cardsWithPage5References: passages.filter(passage => passage.parts?.some(part => intersects(part, referencesStart, referencesEnd))).length,
    charactersOutsideManuallyMarkedExplanation: passages.filter(passage => passage.parts?.some(part => intersects(part, definitionStart, definitionEnd))).map(passage => passage.parts!.reduce((sum, part) => sum + part.text.length - Math.max(0, Math.min(part.endOffset, definitionEnd) - Math.max(part.startOffset, definitionStart)), 0)),
    cardsWithDetectedLayoutOrBibliography: passages.filter(passage => passage.parts?.some(part => prepared.some(chunk => ["layout", "bibliography"].includes(chunk.lane) && chunk.parts.some(source => intersects(part, source.startOffset, source.endOffset))))).length,
    // These are region-level diagnostics, not a fully annotated relevance benchmark.
    sourceOrdered: passages.every((passage, i) => !i || passage.startOffset >= passages[i - 1].startOffset),
    passageCharacters: passages.map(passage => passage.parts?.reduce((sum, part) => sum + part.text.length, 0) ?? passage.excerpt.length) };
}
const cases = [
  { name: "selected-concept", question: "busca extractos de esto", selectedText: "Unsupervised learning" },
  { name: "semantic-paraphrase", question: "Find passages about discovering patterns in unlabelled data without human supervision", selectedText: "" },
  { name: "absent-topic", question: "Find passages about whale reproduction in the Arctic Ocean", selectedText: "" },
];
const report: unknown[] = [];
for (const variant of ["nomic-v1", "prepared-semantic", "prepared-hybrid", ...(docling ? ["text-only-hybrid"] : [])]) {
  const saved = new Map<string, IndexSnapshot>(), completed = new Map<string, DocumentReview>();
  const store: NomicIndexStore = {
    layoutIdentity: variant === "text-only-hybrid" ? "canonical-text-only" : docling ? "docling-evaluation" : "canonical-text-only",
    layout: async () => variant === "text-only-hybrid" ? [] : hints,
    load: async key => structuredClone(saved.get(key)),
    save: async (key, _id, _model, snapshot) => { saved.set(key, structuredClone(snapshot)); },
    previous: async () => [...completed.values()].flatMap(review => review.passages),
  };
  const baseModel = makeNomicModel();
  let lastQuery: Float32Array | undefined;
  const model = { identity: baseModel.identity, async embed(input: string[], usage: Parameters<typeof baseModel.embed>[1], signal: AbortSignal) {
    const vectors = await baseModel.embed(input, usage, signal);
    if (input.length === 1 && input[0].startsWith("search_query:")) lastQuery = vectors[0];
    return vectors;
  } };
  const search = variant === "nomic-v1" ? makeNomicV1Baseline(model) : makeSemanticDocumentSearch(model, { store, mode: variant === "prepared-semantic" ? "semantic" : "hybrid" });
  for (const test of cases) for (const temperature of test.name === "selected-concept" ? ["index-cold", "index-warm", "result-cache"] : ["index-warm"]) {
    // index-warm runs with a different literal request to measure query inference, not result reuse.
    const question = temperature === "index-warm" && test.name === "selected-concept" ? "encuentra extractos de esto" : test.question;
    const tracker = new ResearchTracker(initialProgress(660000), async () => {}, async key => temperature === "result-cache" ? completed.get(key) : undefined);
    const usage = { inputTokens: 0, outputTokens: 0, searchCalls: 0, scrapeCalls: 0 };
    const context = buildResearchContext(document, { question, selectedText: test.selectedText, allowWeb: false }, [], [], researchLimits({}, "ollama"));
    let peakNodeBytes = process.memoryUsage().rss, peakOllamaBytes = 0;
    const sample = () => {
      peakNodeBytes = Math.max(peakNodeBytes, process.memoryUsage().rss);
      try {
        const lines = execFileSync("ps", ["-axo", "rss=,comm="], { encoding: "utf8" }).split("\n");
        peakOllamaBytes = Math.max(peakOllamaBytes, lines.filter(line => /(?:^|[\s/])ollama(?:[\s/_]|$)/.test(line)).reduce((sum, line) => sum + Number(line.trim().split(/\s+/)[0]) * 1024, 0));
      } catch { /* sampling unavailable is reported as null */ }
    };
    sample(); const sampling = setInterval(sample, 250), start = performance.now();
    try {
      await withResearch(tracker, () => search.locate(document, context, usage, AbortSignal.timeout(660000)));
      const review = tracker.snapshot().documentReview!;
      for (const passage of review.passages) for (const part of passage.parts ?? []) assert.equal(document.extractedText.slice(part.startOffset, part.endOffset), part.text);
      completed.set(review.key, review);
      const row = { variant, case: test.name, temperature, runtimeMs: performance.now() - start, firstCardMs: review.metrics.firstCardMs,
        cacheHit: review.cacheHit, usage, groqCalls: 0, peakNodeBytes, peakOllamaBytes: peakOllamaBytes || null,
        quality: quality(review.passages),
        semanticDiagnostics: [...saved.values()].at(-1)?.chunks.map((chunk, i) => ({ id: chunk.id, start: chunk.parts[0].startOffset, text: chunk.text.slice(0,160), score: lastQuery ? saved.values().next().value!.vectors[i].reduce((sum, val, j) => sum + val * lastQuery![j], 0) : null })).sort((a,b) => (b.score ?? -1) - (a.score ?? -1)).slice(0,15),
        passages: review.passages };
      report.push(row); console.log(JSON.stringify({ variant, case: test.name, temperature, runtimeMs: row.runtimeMs, firstCardMs: row.firstCardMs, quality: row.quality, passages: row.passages.length }));
    } finally { clearInterval(sampling); await tracker.stop("completed"); }
  }
}
await writeFile(output, JSON.stringify({ pdfDigest: digest(bytes), parseMs,
  docling: docling ? { elapsedMs: docling.elapsedMs, peakRssBytes: docling.peakRssBytes ?? null, unassignedItems: hints.filter(hint => !hint.blockId).length } : null,
  reranking: "Excluded by user: presentation follows source order",
  notes: "Memory sampled RSS, not unified GPU memory. Cold means a new document index; model loading/cache depends on Ollama. Relevance labels cover only the manually identified Dagne regions.",
  results: report }, null, 2));
