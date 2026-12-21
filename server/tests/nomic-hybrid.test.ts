import { describe, it, expect, vi } from "vitest";
import { prepareNomicDocument, documentFingerprint } from "../services/nomic-preparation.js";
import { buildLexicalIndex, lexicalSearch } from "../services/nomic-lexical.js";
import { makeSemanticDocumentSearch, materializeNomicPassage, semanticQuery } from "../services/semantic-document-search.js";
import { initialProgress, ResearchTracker, withResearch } from "../services/research-progress.js";
import type { NomicIndexStore, IndexSnapshot } from "../services/nomic-index-store.js";
import { document, usage, limits } from "./research-fixtures.js";
import { buildResearchContext } from "../services/research-context.js";
import { uniqueDocumentPassages, documentSearchResults } from "../../src/document-search-results.js";
const signal = () => new AbortController().signal;
const ctx = (d: ReturnType<typeof document>, question = "busca extractos de esto", selectedText = "Unsupervised learning") => buildResearchContext(d, { question, selectedText, allowWeb: false }, [], [], limits());
const model = () => ({ identity: "fake", embed: vi.fn(async (input: string[]) => input.map(() => Float32Array.from([1, 0]))) });
function memoryStore() {
  const saved = new Map<string, IndexSnapshot>();
  const store: NomicIndexStore = {
    load: async key => structuredClone(saved.get(key)),
    save: async (key, _id, _model, snapshot) => { saved.set(key, structuredClone(snapshot)); },
    previous: vi.fn(async () => []),
  };
  return { saved, store };
}

describe("versioned hybrid local retrieval", () => {
  it("resolves selected referents and retains the actual question", () => {
    expect(semanticQuery("busca extractos de esto", "Unsupervised learning")).toBe("Unsupervised learning");
    expect(semanticQuery("¿Qué limitaciones tiene esto?", "Unsupervised learning")).toBe("¿Qué limitaciones tiene Unsupervised learning?");
  });
  it("keeps ambiguous numbered content and explanatory notes, excludes only confident bibliography/layout", () => {
    const text = "Body explains the method.\n\n1. A numbered argument remains relevant.\n\n2 An explanatory note discusses an important limitation.\n\nReferences\nSmith (2020). Unsupervised learning. https://example.com";
    const d = document(text), noteStart = text.indexOf("2 An explanatory"), noteEnd = text.indexOf("\n\nReferences");
    const chunks = prepareNomicDocument(d, [{ startOffset: noteStart, endOffset: noteEnd, smallPrint: true, paragraphStart: true }]);
    expect(chunks.some(chunk => chunk.lane === "ambiguous" && chunk.text.includes("numbered argument"))).toBe(true);
    expect(chunks.some(chunk => chunk.lane === "note" && chunk.text.includes("important limitation"))).toBe(true);
    expect(chunks.some(chunk => chunk.lane === "bibliography" && chunk.text.includes("Smith"))).toBe(true);
  });
  it("uses complete sentences despite PDF line wrapping, and keeps discontinuous source parts", () => {
    const d = document("Teaching an algorithm\nto discover patterns\nwithout labelled data. Another explanation follows.");
    const chunks = prepareNomicDocument(d);
    expect(chunks).toHaveLength(1);
    expect(chunks[0].sentences[0].map(part => part.text).join(" ")).toContain("without labelled data.");
    for (const part of chunks[0].parts) expect(d.extractedText.slice(part.startOffset, part.endOffset)).toBe(part.text);
  });
  it("lexical retrieval survives weak embeddings, including exact phrases and special property names", () => {
    const chunks = [{ id: 1, text: "Unsupervised learning discovers patterns." }, { id: 2, text: "Learning from labelled examples." }, { id: 3, text: "constructor prototype __proto__" }];
    const index = buildLexicalIndex(chunks);
    expect(lexicalSearch(index, ["unsupervised", "learning"], "Unsupervised learning", chunks)[0][0]).toBe(1);
    expect(lexicalSearch(index, ["constructor"], "", chunks)[0][0]).toBe(3);
  });
  it("restores persisted embeddings after a new service and invalidates model identity", async () => {
    const d = document("Unsupervised learning discovers patterns."), m = model(), { store } = memoryStore();
    await makeSemanticDocumentSearch(m, { store }).locate(d, ctx(d), usage(), signal());
    await makeSemanticDocumentSearch(m, { store }).locate(d, ctx(d), usage(), signal());
    expect(m.embed).toHaveBeenCalledTimes(3);
    await makeSemanticDocumentSearch({ ...m, identity: "different-model" }, { store }).locate(d, ctx(d), usage(), signal());
    expect(m.embed).toHaveBeenCalledTimes(5);
  });
  it("resumes committed batches but never searches a partial index", async () => {
    const d = document(Array.from({ length: 10 }, (_, i) => `Unsupervised learning paragraph ${i}.`).join("\n\n"));
    const m = model(), { store, saved } = memoryStore();
    m.embed.mockImplementationOnce(async input => input.map(() => Float32Array.from([1, 0]))).mockRejectedValueOnce(Error("interrupted"));
    await expect(makeSemanticDocumentSearch(m, { store }).locate(d, ctx(d), usage(), signal())).rejects.toThrow("interrupted");
    expect([...saved.values()][0]).toMatchObject({ state: "failed", vectors: expect.any(Array) });
    expect([...saved.values()][0].vectors).toHaveLength(8);
    await makeSemanticDocumentSearch(m, { store }).locate(d, ctx(d), usage(), signal());
    expect(m.embed.mock.calls[2][0]).toHaveLength(2);
    expect([...saved.values()][0].state).toBe("ready");
  });
  it("reuses only a completed compatible review without embedding again", async () => {
    const d = document("Unsupervised learning discovers patterns."), m = model(), search = makeSemanticDocumentSearch(m);
    const first = new ResearchTracker(initialProgress(10000), async () => {});
    await withResearch(first, () => search.locate(d, ctx(d), usage(), signal()));
    const review = first.snapshot().documentReview!; await first.stop("completed");
    const next = new ResearchTracker(initialProgress(10000), async () => {}, async key => key === review.key ? review : undefined);
    try {
      const answer = await withResearch(next, () => search.locate(d, ctx(d), usage(), signal()));
      expect(m.embed).toHaveBeenCalledTimes(2);
      expect(next.snapshot().documentReview?.cacheHit).toBe(true);
      expect(answer.answer).toContain("Unsupervised learning discovers patterns.");
    } finally { await next.stop("completed"); }
  });
  it("uses relevance to select candidates but publishes them in source order", async () => {
    const d = document("Patterns are discovered without labelled examples.\n\nUnsupervised learning is mentioned."), m = model();
    const tracker = new ResearchTracker(initialProgress(10000), async () => {});
    try {
      await withResearch(tracker, () => makeSemanticDocumentSearch(m).locate(d, ctx(d), usage(), signal()));
      const passages = tracker.snapshot().documentReview!.passages;
      expect(passages).toHaveLength(2);
      expect(passages[0].excerpt).toBe("Patterns are discovered without labelled examples.");
      expect(passages.map(p => p.startOffset)).toEqual([...passages.map(p => p.startOffset)].sort((a, b) => a - b));
    } finally { await tracker.stop("completed"); }
  });
  it("validates canonical citations and keeps each discontinuous range", () => {
    const d = document("First. OMITTED Second."), parts = [{ page: 1, startOffset: 0, endOffset: 6, text: "First." }, { page: 1, startOffset: 15, endOffset: 22, text: "Second." }];
    // Correct offsets are obtained from the source, never a regenerated quote.
    parts[1].startOffset = d.extractedText.indexOf("Second."); parts[1].endOffset = d.extractedText.length;
    const passage = materializeNomicPassage(d, parts, 1, 1, "nomic:test");
    expect(passage.parts).toHaveLength(2); expect(passage.excerpt).toBe("First.\n[…]\nSecond.");
    expect(() => materializeNomicPassage(d, [{ ...parts[0], text: "Fake." }], 1, 1, "key")).toThrow();
  });
  it("does not collapse different parts or different searches and labels Nomic results honestly", async () => {
    const a = { id: "nomic:search-a", startOffset: 0, endOffset: 20, parts: [{ page: 1, startOffset: 0, endOffset: 5 }] };
    expect(uniqueDocumentPassages([a, { ...a, parts: [{ page: 1, startOffset: 10, endOffset: 20 }] }, { ...a, id: "nomic:search-b" }, a])).toHaveLength(3);
    const d = document("Unsupervised learning discovers patterns.");
    const result = await makeSemanticDocumentSearch(model()).locate(d, ctx(d), usage(), signal());
    expect(documentSearchResults(result.answer)?.summary).toContain("pasaje relacionado");
    expect(documentFingerprint(d, d.id)).not.toBe(documentFingerprint({ ...d, extractedText: d.extractedText + "changed" }, d.id));
  });
});
