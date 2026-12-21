import { describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { makeSemanticDocumentSearch, semanticChunks, semanticQuery } from "../services/semantic-document-search.js";
import { buildResearchContext } from "../services/research-context.js";
import { document as fixtureDocument, usage, limits } from "./research-fixtures.js";
import { initialProgress, ResearchTracker, withResearch } from "../services/research-progress.js";
import type { EmbeddingModel } from "../services/nomic.js";
import { documentSearchResults } from "../../src/document-search-results.js";

const signal = () => new AbortController().signal;
const doc = (text: string) => fixtureDocument(text);
const context = (d: ReturnType<typeof doc>, question = "Encuentra extractos sobre autonomía", selectedText = "") =>
  buildResearchContext(d, { question, selectedText, allowWeb: false }, [], [], limits());
function model() {
  return { identity: "local-test-model", embed: vi.fn<EmbeddingModel["embed"]>(async input => input.map(text =>
    Float32Array.from(text.startsWith("search_query:") || /autonom|decisiones|independencia/.test(text) ? [1, 0] : [0, 1]))) };
}

describe("local semantic passage retrieval", () => {
  it("retrieves semantic matches without literal keywords and preserves page mappings and the UI format", async () => {
    const d = doc("Los empleados toman sus propias decisiones.\n\nLa oficina tiene ventanas azules.");
    const m = model(), search = makeSemanticDocumentSearch(m);
    const tracker = new ResearchTracker(initialProgress(10000), async () => {});
    try {
      const result = await withResearch(tracker, () => search.locate(d, context(d), usage(), signal()));
      expect(result.evidence).toEqual([]);
      expect(result.answer).toContain("Los empleados toman sus propias decisiones.");
      expect(result.answer).not.toContain("ventanas azules");
      expect(result.answer).not.toContain("GPT OSS");
      expect(documentSearchResults(result.answer)?.passages).toHaveLength(1);
      const snapshot = tracker.snapshot();
      expect(snapshot.completedBatches).toBe(snapshot.totalBatches);
      const [passage] = snapshot.documentReview!.passages;
      for (const part of passage.parts!) expect(d.extractedText.slice(part.startOffset, part.endOffset)).toBe(part.text);
      expect(m.embed.mock.calls[0][0].every(text => text.startsWith("search_document: "))).toBe(true);
      expect(m.embed.mock.calls[1][0]).toEqual(["search_query: autonomía"]);
    } finally { await tracker.stop("completed"); }
  });

  it("reuses only the document index across questions and invalidates changes to text or document identity", async () => {
    const d = doc("La autonomía es importante."), m = model(), search = makeSemanticDocumentSearch(m);
    await search.locate(d, context(d), usage(), signal());
    await search.locate(d, context(d, "Busca citas sobre independencia"), usage(), signal());
    expect(m.embed).toHaveBeenCalledTimes(3);
    const changed = { ...d, extractedText: d.extractedText + " Otra frase.", pages: [] };
    await search.locate(changed, context(changed), usage(), signal());
    expect(m.embed).toHaveBeenCalledTimes(5);
    const other = { ...d, id: randomUUID() };
    await search.locate(other, context(other), usage(), signal());
    expect(m.embed).toHaveBeenCalledTimes(7);
  });

  it("keeps contextual questions within their selection and explicit lookup requests across the document", async () => {
    const d = doc("Los empleados toman decisiones.\n\nLa autonomía permite trabajar en casa."), m = model(), search = makeSemanticDocumentSearch(m);
    const scoped = await search.locate(d, context(d, "¿Qué significa esto?", "Los empleados"), usage(), signal());
    expect(scoped.answer).toMatch(/^Búsqueda en el contexto seleccionado\./);
    expect(scoped.answer).not.toContain("trabajar en casa");
    const full = await search.locate(d, context(d, "Encuentra extractos sobre autonomía", "Los empleados"), usage(), signal());
    expect(full.answer).toMatch(/^Búsqueda en todo el texto extraído\./);
    expect(full.answer).toContain("trabajar en casa");
  });

  it("reports empty matches and empty documents without fabricated citations", async () => {
    const d = doc("Las ventanas son azules."), search = makeSemanticDocumentSearch(model());
    expect((await search.locate(d, context(d), usage(), signal())).answer).toContain("No he encontrado extractos");
    const empty = doc("");
    expect((await search.locate(empty, context(empty), usage(), signal())).answer).toContain("no contiene texto extraíble");
  });

  it("retains literal matches even when semantic scores are low", async () => {
    const d = doc("El trabajo ofrece autonomía."), m = model();
    m.embed.mockImplementation(async input => input.map(text => Float32Array.from(text.startsWith("search_query:") ? [1, 0] : [0, 1])));
    expect((await makeSemanticDocumentSearch(m).locate(d, context(d), usage(), signal())).answer).toContain("«El trabajo ofrece autonomía.»");
  });

  it("never caches a partial index after cancellation or failure", async () => {
    const d = doc("La autonomía es importante."), m = model(), search = makeSemanticDocumentSearch(m);
    m.embed.mockRejectedValueOnce(Error("failed batch"));
    await expect(search.locate(d, context(d), usage(), signal())).rejects.toThrow("failed batch");
    await search.locate(d, context(d), usage(), signal());
    expect(m.embed).toHaveBeenCalledTimes(3);
    const controller = new AbortController(); controller.abort();
    await expect(search.locate(d, context(d), usage(), controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(m.embed).toHaveBeenCalledTimes(3);
  });

  it("evicts the oldest document index after the eighth entry", async () => {
    const first = doc("La autonomía es importante."), m = model(), search = makeSemanticDocumentSearch(m);
    await search.locate(first, context(first), usage(), signal());
    for (let i = 0; i < 8; i++) {
      const next = doc(`La autonomía es importante ${i}.`);
      await search.locate(next, context(next), usage(), signal());
    }
    expect(m.embed).toHaveBeenCalledTimes(18);
    await search.locate(first, context(first), usage(), signal());
    expect(m.embed).toHaveBeenCalledTimes(20);
  });

  it("preserves topics/referents and rejects oversized queries before indexing", async () => {
    expect(semanticQuery("Encuentra extractos sobre autonomía en este documento", "selección")).toBe("autonomía\nContexto: selección");
    expect(semanticQuery("Find passages about worker autonomy", "")).toBe("worker autonomy");
    const d = doc("Un documento de prueba."), m = model();
    await expect(makeSemanticDocumentSearch(m).locate(d, context(d, "x".repeat(2000)), usage(), signal())).rejects.toMatchObject({ code: "CONTEXT_LIMIT" });
    expect(m.embed).not.toHaveBeenCalled();
  });

  it("bounds Unicode chunks and preserves literal, noncontiguous source parts across page furniture", () => {
    const long = "漢😀 autonomía ".repeat(600);
    const d = doc(long);
    const chunks = semanticChunks(d);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(Buffer.byteLength(chunk.text, "utf8")).toBeLessThanOrEqual(1800);
      for (const part of chunk.parts) {
        expect(d.extractedText.slice(part.startOffset, part.endOffset)).toBe(part.text);
        expect(part.text).not.toMatch(/[\uD800-\uDBFF]$/u);
      }
    }
    const pages = Array.from({ length: 3 }, (_, i) => ({ page: i + 1, startOffset: 0, text: `HEADER\nWorkers retain autonomía.\n${i + 1}\n` }));
    let text = "";
    for (const page of pages) { page.startOffset = text.length; text += page.text; }
    const mapped = semanticChunks({ extractedText: text, pages });
    expect(mapped.every(chunk => !chunk.text.includes("HEADER"))).toBe(true);
    for (const part of mapped.flatMap(chunk => chunk.parts)) expect(text.slice(part.startOffset, part.endOffset)).toBe(part.text);
    const whitespace = semanticChunks(doc("Primera frase." + " ".repeat(3000) + "Segunda frase."));
    expect(whitespace.every(chunk => Buffer.byteLength(chunk.text, "utf8") <= 1800)).toBe(true);
  });
});
