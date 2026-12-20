import { describe, it, expect, vi } from "vitest";
import { readFile } from "node:fs/promises";
import { investigate } from "../agents/research.js";
import { buildResearchContext } from "../services/research-context.js";
import { loadPrompt } from "../services/prompts.js";
import { generateQueries } from "../services/query-generator.js";
import { executeSearch } from "../services/search-executor.js";
import { generateResponse } from "../services/response-generator.js";
import { researchLimits } from "../services/research-limits.js";
import { ApiError } from "../middleware/errors.js";
import { context, document, fakeProvider, limits, usage } from "./research-fixtures.js";

const signal = () => new AbortController().signal;
describe("research prompts and context", () => {
  it.each(["query-generation", "response-synthesis"] as const)("automatically loads versioned %s from disk", async name => {
    const prompt = await loadPrompt(name);
    expect(prompt.text).toBe((await readFile(new URL(`../prompts/${name}.md`, import.meta.url), "utf8")).trim());
    expect(prompt.version).toMatch(/^[a-f0-9]{12}$/);
    expect(prompt.text).toMatch(/prompt-version: \d+/);
  });
  it("sends only the selected paragraph and fragment, without unrelated text or history", () => {
    const paragraph = "Solar energy wraps\nover lines and battery storage.";
    const d = document("Unrelated introduction.\r\n\r\n" + paragraph + "\n\nUnrelated conclusion.");
    const result = buildResearchContext(d, { question: "Why?", selectedText: "battery", allowWeb: true }, ["Unrelated introduction."], [{ role: "user", content: "Old private conversation" }], { ...limits(), documentChars: 1 });
    expect(result.document).toBe(paragraph);
    expect(result.selectedText).toBe("battery");
    expect(result.highlights).toEqual([]);
    expect(result.history).toEqual([]);
    expect(d.extractedText.slice(result.coverage.startOffset, result.coverage.endOffset)).toBe(paragraph);
    expect(result.coverage.warnings[0]).toContain("Contexto parcial");
  });
  it("includes only paragraphs of the first three whole-term occurrences in reading order", () => {
    const paragraphs = ["ELIZABETH is unrelated.", "First ELIZA context.", "Unrelated gap.", "Second eliza context.", "Third Eliza context.", "Fourth ELIZA must be omitted."];
    const d = document(paragraphs.join("\r\n\r\n"));
    const result = buildResearchContext(d, { question: "What is it?", selectedText: "ELIZA", allowWeb: true }, [], [], { ...limits(), documentChars: 1 });
    expect(result.document).toBe([paragraphs[1], paragraphs[3], paragraphs[4]].join("\n\n"));
    expect(result.coverage).toMatchObject({ totalOccurrences: 4, includedOccurrences: 3 });
    expect(result.coverage.ranges.map(range => d.extractedText.slice(range.startOffset, range.endOffset))).toEqual([paragraphs[1], paragraphs[3], paragraphs[4]]);
    expect(result.coverage.warnings.join(" ")).toContain("3 primeras apariciones");
  });
  it("counts occurrences rather than distinct paragraphs and does not duplicate their text", () => {
    const paragraph = "ELIZA and ELIZA and ELIZA.";
    const result = buildResearchContext(document(paragraph + "\n\nFourth ELIZA is elsewhere."), { question: "Why?", selectedText: "ELIZA", allowWeb: false }, [], [], { ...limits(), documentChars: 1 });
    expect(result.document).toBe(paragraph);
    expect(result.coverage.ranges).toHaveLength(1);
    expect(result.coverage).toMatchObject({ totalOccurrences: 4, includedOccurrences: 3 });
  });
  it("expands a highlighted expression with literal regex characters and preserves PDF line wraps", () => {
    const first = "C++ has\nfeatures.";
    const second = "Another C++ context.";
    const result = buildResearchContext(document(first + "\n\n" + second), { question: "Why?", selectedText: "", allowWeb: true }, ["C++"], [], { ...limits(), documentChars: 1 });
    expect(result.document).toBe(first + "\n\n" + second);
    expect(result.coverage).toMatchObject({ totalOccurrences: 2, includedOccurrences: 2 });
  });
  it("keeps long and multi-paragraph selections scoped to their original passage", () => {
    const selection = "This is a selected sentence with more than five words.";
    const result = buildResearchContext(document(selection + "\n\nGap.\n\n" + selection), { question: "Why?", selectedText: selection, allowWeb: true }, [], [], { ...limits(), documentChars: 1 });
    expect(result.document).toBe(selection);
    const multi = buildResearchContext(document("Before.\n\nFirst.\n\nSecond.\n\nAfter."), { question: "Why?", selectedText: "First.\n\nSecond.", allowWeb: true }, [], [], { ...limits(), documentChars: 1 });
    expect(multi.document).toBe("First.\n\nSecond.");
  });
  it("passes only the first three matching contexts to both model stages", async () => {
    const p = fakeProvider();
    const c = buildResearchContext(document("ELIZA first.\n\nELIZA second.\n\nELIZA third.\n\nELIZA fourth."), { question: "Evidence?", selectedText: "ELIZA", allowWeb: true }, [], [], limits());
    await investigate(p, c, usage(), [], signal(), limits());
    expect(p.json).toHaveBeenCalledTimes(2);
    for (const call of p.json.mock.calls) {
      expect(call[1].document).toBe("ELIZA first.\n\nELIZA second.\n\nELIZA third.");
      expect(call[1].coverage).toMatchObject({ totalOccurrences: 4, includedOccurrences: 3 });
    }
  });
  it("preserves a full long paragraph rather than cutting a fixed character window", () => {
    const paragraph = "a".repeat(40000) + "selected passage" + "b".repeat(30000);
    const result = buildResearchContext(document("Before.\n\n" + paragraph + "\n\nAfter."), { question: "Why?", selectedText: "selected passage", allowWeb: false }, [], [], { ...limits(), documentChars: 1 });
    expect(result.document).toBe(paragraph);
  });
  it("uses the highlighted fragment when there is no active text selection", () => {
    const result = buildResearchContext(document("Before.\n\nHighlighted paragraph.\n\nAfter."), { question: "Why?", selectedText: "", allowWeb: false }, ["Highlighted"], [], { ...limits(), documentChars: 1 });
    expect(result.document).toBe("Highlighted paragraph.");
    expect(result.selectedText).toBe("Highlighted");
  });
  it.each(["", "selected", "missing selection"])("never adds the entire document just because it fits the budget with selection %j", selectedText => {
    const text = "Introduction.\n\n" + "selected context. ".repeat(800) + "\n\nFinal reference.";
    const result = buildResearchContext(document(text), { question: "Find references", selectedText, allowWeb: false }, [], [], { ...limits(), documentChars: text.length });
    expect(result.document).toBe(selectedText === "selected" ? "selected context. ".repeat(800) : "");
    expect(result.selectedText).toBe(selectedText);
    expect(result.coverage.totalChars).toBe(text.length);
    expect(result.coverage.warnings.length).toBeGreaterThan(0);
  });
  it("retains partial-context warnings when the document exceeds the budget", () => {
    const result = buildResearchContext(document("Before.\n\nSelected.\n\nAfter."), { question: "Why?", selectedText: "Selected", allowWeb: false }, [], [], { ...limits(), documentChars: 10 });
    expect(result.document).toBe("Selected.");
    expect(result.coverage.warnings.join(" ")).toContain("Contexto parcial");
    expect(context("x".repeat(40000)).coverage.warnings[0]).toContain("Selecciona un fragmento");
  });
  it("reports empty extracted text and validates configurable hard ceilings", () => {
    expect(context("").coverage.warnings[0]).toContain("no contiene texto");
    expect(() => researchLimits({ RESEARCH_MAX_QUERIES: "4" })).toThrow();
    expect(researchLimits({ RESEARCH_MAX_QUERIES: "1", RESEARCH_MAX_SCRAPES: "0" })).toMatchObject({ maxQueries: 1, maxScrapes: 0 });
  });
});

describe("structured query generation", () => {
  it("uses the system file and document context; removes blank, duplicate and private queries and caps at three", async () => {
    const p = fakeProvider();
    p.json.mockResolvedValue({ intent: "Public evidence", queries: ["", "solar  batteries", "SOLAR batteries", "name@example.com", "password=secret", "12345678Z", "+34 666 111 222", "energy storage", "solar study", "fourth query"] });
    const c = context();
    const result = await generateQueries(p, c, usage(), signal(), limits());
    expect(result.queries).toEqual(["solar  batteries", "energy storage", "solar study"]);
    expect(p.json.mock.calls[0][0]).toBe((await loadPrompt("query-generation")).text);
    expect(p.json.mock.calls[0][1]).toMatchObject({ document: c.document, metadata: { title: "Energy research" } });
  });
  it("rejects malformed or unsafe plans and respects web permission", async () => {
    const p = fakeProvider();
    p.json.mockResolvedValueOnce({ queries: ["solar"] });
    await expect(generateQueries(p, context(), usage(), signal(), limits())).rejects.toThrow();
    p.json.mockResolvedValueOnce({ intent: "Private", queries: ["person@example.com", " "] });
    await expect(generateQueries(p, context(), usage(), signal(), limits())).rejects.toMatchObject({ code: "NO_SAFE_QUERY" });
    expect((await generateQueries(p, { ...context(), allowWeb: false }, usage(), signal(), limits())).queries).toEqual([]);
  });
});

describe("deterministic search executor", () => {
  it("executes generated queries, normalizes duplicates, caps results and scrapes at five", async () => {
    const p = fakeProvider();
    p.search.mockImplementation(async () => [
      { url: "https://example.com/study/?utm_source=test#part", title: "Study", description: "Evidence" },
      { url: "https://example.com/study", title: "Duplicate", description: "Evidence" },
      ...Array.from({ length: 12 }, (_, i) => ({ url: `https://example.com/study-${i}`, title: `Study ${i}`, description: "Evidence" })),
    ]);
    const u = usage();
    const result = await executeSearch(p, ["one", "two", "three", "four"], u, signal(), limits());
    expect(p.search.mock.calls.map(call => call[0])).toEqual(["one", "two", "three"]);
    expect(p.scrape).toHaveBeenCalledTimes(5);
    expect(result.evidence).toHaveLength(5);
    expect(result.evidence[0].url).toBe("https://example.com/study");
    expect(new Set(result.evidence.map(item => item.url)).size).toBe(5);
    expect(u.scrapeCalls).toBe(5);
  });
  it("blocks unsafe URLs and falls back to actual search excerpts on extraction failure", async () => {
    const p = fakeProvider();
    p.search.mockResolvedValue([
      { url: "http://127.0.0.1/private", title: "Private", description: "Secret" },
      { url: "javascript:alert(1)", title: "Unsafe", description: "Secret" },
      { url: "https://example.com", title: "Public", description: "Search evidence" },
    ]);
    p.scrape.mockRejectedValue(new ApiError(504, "PROVIDER_TIMEOUT", "timeout"));
    const result = await executeSearch(p, ["public"], usage(), signal(), limits());
    expect(p.scrape).toHaveBeenCalledTimes(1);
    expect(result.evidence).toMatchObject([{ title: "Public", excerpt: "Search evidence" }]);
    expect(result.warnings.join(" ")).toContain("extracto de búsqueda");
  });
  it("respects lower configurable query/result limits and permits zero extractions", async () => {
    const p = fakeProvider();
    p.search.mockResolvedValue(Array.from({ length: 10 }, (_, i) => ({ url: `https://example.com/${i}`, title: "Source", description: "Evidence" })));
    const result = await executeSearch(p, ["one", "two"], usage(), signal(), { ...limits(), maxQueries: 1, resultsPerQuery: 2, maxScrapes: 0 });
    expect(p.search).toHaveBeenCalledTimes(1);
    expect(p.scrape).not.toHaveBeenCalled();
    expect(result.evidence).toHaveLength(2);
    expect(result.warnings.join(" ")).toContain("extracto de búsqueda");
  });
  it("stops extractions after quota exhaustion and labels partial or empty evidence", async () => {
    const p = fakeProvider();
    p.search.mockResolvedValue(Array.from({ length: 5 }, (_, i) => ({ url: `https://example.com/${i}`, title: "Source", description: "Evidence" })));
    p.scrape.mockRejectedValue(new ApiError(429, "PROVIDER_QUOTA", "quota"));
    const result = await executeSearch(p, ["public"], usage(), signal(), limits());
    expect(p.scrape).toHaveBeenCalledTimes(1);
    expect(result.evidence).toHaveLength(5);
    expect(result.warnings.join(" ")).toContain("PROVIDER_QUOTA");
    p.scrape.mockResolvedValue({ excerpt: "x".repeat(8000) });
    const partial = await executeSearch(p, ["public"], usage(), signal(), limits());
    expect(partial.evidence[0].excerpt).toHaveLength(7000);
    expect(partial.warnings.join(" ")).toContain("7000 caracteres");
    p.search.mockResolvedValue([{ url: "https://example.com", title: "Empty", description: "" }]);
    p.scrape.mockResolvedValue(null);
    expect((await executeSearch(p, ["public"], usage(), signal(), limits())).evidence).toEqual([]);
  });
});

describe("grounded synthesis and orchestration", () => {
  const evidence = [{ url: "https://example.com", title: "Source", description: "Public", excerpt: "Evidence" }];
  it.each([
    [{number:2,explanation:"Wrong source"}],
    [{number:1,explanation:"One"},{number:1,explanation:"Duplicate"}],
  ])("rejects unknown or duplicate source explanations",async(...items)=>{
    const p=fakeProvider();
    p.json.mockResolvedValue({answer:"Supported [1]",citations:[1],sourceExplanations:items});
    await expect(generateResponse(p,context(),evidence,[],"intent",usage(),signal())).rejects.toMatchObject({code:"INVALID_SOURCE_EXPLANATIONS"});
  });
  it("preserves a cited answer when explanations are missing without inventing source content",async()=>{
    const p=fakeProvider();
    const sources=[...evidence,{...evidence[0],url:"https://example.com/second",title:"Second source"}];
    p.json.mockResolvedValue({answer:"Supported [1]",citations:[1],sourceExplanations:[{number:1,explanation:"Provided explanation"}]});
    const result=await generateResponse(p,context(),sources,[],"intent",usage(),signal());
    expect(result.answer).toContain("Supported [1]");
    expect(result.evidence[0]).toMatchObject({...sources[0],explanation:"Provided explanation"});
    expect(result.evidence[1]).toMatchObject({...sources[1],explanation:expect.stringContaining("No se ha generado una explicación")});
    expect(p.json).toHaveBeenCalledTimes(1);
  });
  it("handles an omitted explanations field with an explicit notice for each source",async()=>{
    const p=fakeProvider();
    p.json.mockResolvedValue({answer:"Supported [1]",citations:[1]});
    const result=await generateResponse(p,context(),evidence,[],"intent",usage(),signal());
    expect(result.evidence[0].explanation).toContain("No se ha generado una explicación");
  });
  it.each([
    { answer: "Invented [2]", citations: [2] },
    { answer: "Missing citation [1]", citations: [] },
    { answer: "Unused reference", citations: [1] },
    { answer: "Uncited external claim", citations: [] },
    { answer: "Invented link https://fake.example [1]", citations: [1] },
    { answer: "Invented identifier [source-999] [1]", citations: [1] },
    { answer: "Unsupported citation range [1, 2] [1]", citations: [1] },
  ])("rejects invalid source references: $answer", async output => {
    const p = fakeProvider(); p.json.mockResolvedValue(output);
    await expect(generateResponse(p, context(), evidence, [], "intent", usage(), signal())).rejects.toMatchObject({ code: "INVALID_CITATIONS" });
  });
  it("calls GPT-OSS twice with the actual prompts, original context and retrieved evidence", async () => {
    const p = fakeProvider(), u = usage(), queries: string[] = [], c = context();
    const result = await investigate(p, c, u, queries, signal(), limits());
    expect(p.json).toHaveBeenCalledTimes(2);
    expect(p.json.mock.calls[1][0]).toBe((await loadPrompt("response-synthesis")).text);
    expect(p.json.mock.calls[1][1]).toMatchObject({ document: c.document, evidence: [{ number: 1, excerpt: expect.stringContaining("Solar battery") }] });
    expect(queries).toEqual(["solar battery evidence"]);
    expect(p.search.mock.calls[0][0]).toBe(queries[0]);
    expect(result.answer).toContain("[1]");
    expect(u).toEqual({ inputTokens: 200, outputTokens: 50, searchCalls: 1, scrapeCalls: 1 });
  });
  it("persists explicit context warnings and handles empty results without invented sources", async () => {
    const p = fakeProvider(); p.search.mockResolvedValue([]);
    const result = await investigate(p, context("x".repeat(40000)), usage(), [], signal(), limits());
    expect(result.answer).toContain("Selecciona un fragmento");
    expect(result.answer).toContain("No se han recuperado fuentes externas");
    expect(result.evidence).toEqual([]);
    expect(p.scrape).not.toHaveBeenCalled();
  });
  it("never searches when web permission is disabled", async () => {
    const p = fakeProvider();
    await investigate(p, { ...context(), allowWeb: false }, usage(), [], signal(), limits());
    expect(p.search).not.toHaveBeenCalled();
    expect(p.scrape).not.toHaveBeenCalled();
    expect(p.json).toHaveBeenCalledTimes(1);
    expect(p.json.mock.calls[0][0]).toBe((await loadPrompt("response-synthesis")).text);
    expect(p.json.mock.calls[0][4].properties.citations.maxItems).toBe(0);
    expect(p.json.mock.calls[0][4].properties.sourceExplanations.maxItems).toBe(0);
  });
  it("propagates search failures instead of claiming successful research", async () => {
    const p = fakeProvider(); p.search.mockRejectedValue(new ApiError(429, "PROVIDER_QUOTA", "quota"));
    await expect(investigate(p, context(), usage(), [], signal(), limits())).rejects.toMatchObject({ code: "PROVIDER_QUOTA" });
    expect(p.json).toHaveBeenCalledTimes(1);
  });
  it("stops before the next stage when cancelled, even if a provider ignores its signal", async () => {
    const p = fakeProvider(), controller = new AbortController();
    p.search.mockImplementation(async () => { controller.abort(); return []; });
    await expect(investigate(p, context(), usage(), [], controller.signal, limits())).rejects.toThrow();
    expect(p.json).toHaveBeenCalledTimes(1);
    expect(p.scrape).not.toHaveBeenCalled();
    const preCancelled = AbortSignal.abort();
    p.json.mockClear();
    await expect(investigate(p, context(), usage(), [], preCancelled, limits())).rejects.toThrow();
    expect(p.json).not.toHaveBeenCalled();
  });
});
