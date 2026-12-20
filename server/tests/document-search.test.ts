import { describe, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";
import { isDocumentLookup, literalPassages, locatePassages, relatedTerms, retrievePassages } from "../services/document-search.js";
import { investigate } from "../agents/research.js";
import { context, document, fakeProvider, limits, usage, sentenceSelection } from "./research-fixtures.js";
import { buildResearchContext } from "../services/research-context.js";
import { documentSentences, sentenceBlocks } from "../services/document-sentences.js";
import { ResearchTracker, initialProgress, withResearch } from "../services/research-progress.js";
import { ApiError } from "../middleware/errors.js";

const signal = () => new AbortController().signal;
describe("document passage search", () => {
  it("answers an ordinary document question with exact source excerpts, reviewing the entire document despite a selection", async () => {
    const quote = "Dataset creation decisions are opaque.\nWe propose visible documentation and ownership.";
    const d = document("Unrelated introduction.\n\n" + quote + "\n\nOutside the selected context.");
    const question = "¿Qué problema de rendición de cuentas identifica y qué solución propone?";
    const c = buildResearchContext(d, { question, selectedText: quote, allowWeb: false }, [], [], limits());
    const p = fakeProvider();
    p.json.mockResolvedValue({ extracts: [{ ...sentenceSelection(2, 3 )}, { ...sentenceSelection(4, 4 )}] });
    const result = await investigate(p, c, usage(), [], signal(), limits(), d);
    expect(result.answer).toContain("Búsqueda en todo el texto extraído.");
    expect(result.answer).toContain("«Outside the selected context.»");
    expect(result.answer).toContain(`«${quote}»`);
    expect(result.answer).toContain(`caracteres ${d.extractedText.indexOf(quote) + 1}–${d.extractedText.indexOf(quote) + quote.length}`);
    expect(p.json).toHaveBeenCalledTimes(1);
    expect(p.json.mock.calls[0][1]).toMatchObject({ question, selectedText: quote });
    expect(p.json.mock.calls[0][1].sentences.map((passage: { text: string }) => passage.text)).toEqual(documentSentences(d.extractedText).map(sentence => sentence.text));
    expect(p.json.mock.calls[0][4].properties.extracts.items.properties.startSentenceId.enum).toEqual([1, 2, 3, 4]);
    expect(p.search).not.toHaveBeenCalled();
    expect(p.scrape).not.toHaveBeenCalled();
  });

  it("reviews the whole document for an ordinary question without a selection and preserves distant literal answers", async () => {
    const d = document("Opening discussion.\n\nAn unrelated paragraph.\n\nDocument ownership decisions at every lifecycle stage.");
    const c = buildResearchContext(d, { question: "¿Qué solución propone?", selectedText: "", allowWeb: false }, [], [], limits());
    const p = fakeProvider();
    p.json.mockResolvedValue({ extracts: [{ ...sentenceSelection(3, 3 )}] });
    const result = await investigate(p, c, usage(), [], signal(), limits(), d);
    expect(p.json.mock.calls[0][1].sentences.map((passage: { text: string }) => passage.text).join("\n\n")).toBe(d.extractedText);
    expect(result.answer).toContain("Búsqueda en todo el texto extraído.");
    expect(result.answer).toContain("«Document ownership decisions at every lifecycle stage.»");
  });
  it("reviews two blocks concurrently and preserves arrival order", async () => {
    const paragraphs = Array.from({ length: 3 }, (_, index) => `Passage ${index}: ` + "context ".repeat(250) + ".");
    const p = fakeProvider(), u = usage();
    const pending: (() => void)[] = [];
    let active = 0, peak = 0;
    p.json.mockImplementation(async (_prompt, data, consumption) => {
      active++;
      peak = Math.max(peak, active);
      await new Promise<void>(resolve => { pending.push(resolve); });
      consumption.inputTokens += 10;
      active--;
      return { extracts: data.sentences.map((passage: { id: number }) => ({ ...sentenceSelection(passage.id, passage.id )})) };
    });
    const result = locatePassages(p, document(paragraphs.join("\n\n")), context(), u, signal(), limits());
    await vi.waitFor(() => expect(pending).toHaveLength(2));
    // Finish the second block first; the first worker remains occupied.
    pending[1]();
    await vi.waitFor(() => expect(pending).toHaveLength(3));
    pending[2]();
    await vi.waitFor(() => expect(u.inputTokens).toBe(20));
    pending[0]();
    const answer = (await result).answer;
    expect(peak).toBe(2);
    expect(p.json).toHaveBeenCalledTimes(3);
    expect(u.inputTokens).toBe(30);
    let prior = -1;
    for (const paragraph of [paragraphs[1], paragraphs[2], paragraphs[0]]) {
      const position = answer.indexOf(`«${paragraph}»`);
      expect(position).toBeGreaterThan(prior);
      prior = position;
    }
  });

  it.each(["failure", "cancel"])("stops siblings and pending blocks on %s", async mode => {
    const paragraphs = Array.from({ length: 8 }, (_, index) => `Passage ${index}: ` + "A person talks to a voice. ".repeat(50));
    const p = fakeProvider(), controller = new AbortController();
    const failure = new ApiError(429, "PROVIDER_QUOTA", "No quota");
    const started: AbortSignal[] = [];
    let fail!: () => void, aborted = 0;
    p.json.mockImplementation(async (_prompt, _data, _usage, requestSignal) => {
      started.push(requestSignal);
      return new Promise((_resolve, reject) => {
        fail = () => reject(failure);
        requestSignal.addEventListener("abort", () => { aborted++; reject(requestSignal.reason); }, { once: true });
      });
    });
    const result = locatePassages(p, document(paragraphs.join("\n\n")), context(), usage(), controller.signal, limits());
    const rejected = expect(result).rejects.toMatchObject(mode === "failure" ? { code: "PROVIDER_QUOTA" } : { name: "AbortError" });
    await vi.waitFor(() => expect(started).toHaveLength(2));
    if (mode === "failure") fail(); else controller.abort();
    await rejected;
    expect(started.every(item => item.aborted)).toBe(true);
    expect(aborted).toBe(2);
    expect(p.json).toHaveBeenCalledTimes(2);
  });

  it("splits oversized reviews and retains exact passages and IDs from both halves", async () => {
    const text = "Una agencia artificial responde.\n\nLa agencia parece humana.";
    const p = fakeProvider();
    const reviewed: number[] = [];
    p.json.mockImplementation(async (_prompt, data) => {
      if (data.sentences.length > 1) throw new ApiError(422, "CONTEXT_LIMIT", "Too large");
      reviewed.push(data.sentences[0].id);
      return { extracts: data.sentences.map((passage: { id: number }) => ({ ...sentenceSelection(passage.id, passage.id )})) };
    });
    const result = await locatePassages(p, document(text), context(), usage(), signal(), limits());
    expect(reviewed).toEqual([1, 2]);
    expect(result.answer).toContain("«Una agencia artificial responde.»");
    expect(result.answer).toContain("«La agencia parece humana.»");
    expect(result.answer).toContain("revisados por GPT OSS: 2");
  });
  it("batches relevant passages before calling the provider and preserves distant literal matches", async () => {
    const text = "Unrelated introduction.\n\n" + Array.from({ length: 30 }, (_, i) => `memoria ${i}: ` + "contexto ".repeat(150)).join("\n\n");
    const p = fakeProvider();
    p.json.mockImplementation(async (_prompt, data) => {
      expect(data.sentences.reduce((sum: number, item: { text: string }) => sum + item.text.length, 0)).toBeLessThanOrEqual(3200);

      return { extracts: data.sentences.map((passage: { id: number }) => ({ ...sentenceSelection(passage.id, passage.id )})) };
    });
    const result = await locatePassages(p, document(text), context(), usage(), signal(), limits());
    expect(p.json.mock.calls.length).toBeGreaterThan(2);
    const reviewed = p.json.mock.calls.flatMap(call => call[1].sentences);
    const unique = [...new Map(reviewed.map(item => [item.id, item])).values()];
    expect(unique.map(item => item.text)).toEqual(documentSentences(text).map(sentence => sentence.text));
    expect(result.answer).toContain(`revisados por GPT OSS: ${unique.length}`);
    expect(result.answer).toContain("memoria 29:");
    expect(result.answer).toContain("Se ha revisado todo el texto por bloques");
  });
  it("merges thematic selections from late batches without truncating them to the first eight", async () => {
    const paragraphs = Array.from({ length: 12 }, (_, i) => `Passage ${i}: ` + "artificial voice ".repeat(70) + ".");
    const p = fakeProvider();
    const u = usage();
    p.json.mockImplementation(async (_prompt, data, consumption) => {
      consumption.inputTokens += 10;
      return { extracts: data.sentences.map((item: { id: number }) => ({ ...sentenceSelection(item.id, item.id )})) };
    });
    const result = await locatePassages(p, document(paragraphs.join("\n\n")), context(), u, signal(), limits());
    for (const paragraph of paragraphs) expect(result.answer).toContain(`«${paragraph}»`);
    expect(result.answer.match(/«/g)).toHaveLength(12);
    expect(result.answer).toContain("revisados por GPT OSS: 12");
    expect(u.inputTokens).toBe(p.json.mock.calls.length * 10);
  });
  it("does not split unrelated provider failures or an indivisible oversized passage", async () => {
    for (const [text, code] of [["Primera agencia.\n\nSegunda agencia.", "PROVIDER_QUOTA"], ["Una única agencia.", "CONTEXT_LIMIT"]]) {
      const p = fakeProvider();
      p.json.mockRejectedValue(new ApiError(422, code, "Failure"));
      await expect(locatePassages(p, document(text), context(), usage(), signal(), limits())).rejects.toMatchObject({ code });
      expect(p.json).toHaveBeenCalledTimes(1);
    }
  });
  it.each([
    "busca en este doc referencias a maquinas que se asemejean a los humanos",
    "«busca en este\n  doc referencias a maquinas que se asemejean a los humanos",
  ])("reviews the entire Who am AI document in bounded requests for the recorded request: %s", async question => {
    const source = JSON.parse(await readFile(new URL("../../src/document.json", import.meta.url), "utf8")) as {
      sections: { title: string; paragraphs: string[] }[];
    };
    const text = source.sections.flatMap(section => [section.title, ...section.paragraphs]).join("\n\n");
    const d = document(text);
    const c = buildResearchContext(d, { question, selectedText: source.sections[0].paragraphs[0], allowWeb: false }, [], [], limits());
    expect(c.document).toBe(source.sections[0].paragraphs[0]);
    expect(c.coverage.warnings.join(" ")).toContain("Contexto parcial");
    const p = fakeProvider();
    p.json.mockImplementation(async (_prompt, data) => {
        const passage = data.sentences.find((item: { text: string }) => item.text.includes("astonishingly human-like dialogue"));
        expect(data.sentences.map((item: { text: string }) => item.text).join("\n\n")).not.toBe(text);
        return { extracts: passage ? [{ ...sentenceSelection(passage.id, passage.id )}] : [] };
      });
    const result = await investigate(p, c, usage(), [], signal(), limits(), d);
    expect(result.answer).toContain(`«${source.sections[1].paragraphs[0]}»`);
    expect(result.answer).toContain("Se ha revisado todo el texto por bloques");
    expect(result.answer).not.toContain("Contexto parcial");
    expect(p.search).not.toHaveBeenCalled();
    expect(p.scrape).not.toHaveBeenCalled();
  });
  it.each(["¿En qué partes habla de memoria en este documento?", "donde se se habal anthropomorphism", "Dónde se menciona ELIZA", "Busca extractos sobre agencia", "Extrae citas del documento", "Qué páginas del documento hablan de memoria", "Where does this document discuss memory?", "Find passages about memory"])("routes location intent: %s", question => {
    expect(isDocumentLookup(question)).toBe(true);
  });
  it.each(["Compara esto con evidencia externa", "Explica este concepto", "Busca estudios sobre memoria"])("preserves ordinary research: %s", question => {
    expect(isDocumentLookup(question)).toBe(false);
  });
  it.each(["extrae extarctos sobre datasets", "extrae extractos sobre datasets"])("returns numbered dataset excerpts across the document: %s", async question => {
    const text = Array.from({ length: 5 }, (_, i) => `These datasets require documentation ${i}.`).join("\n\n");
    const d = document(text);
    const c = buildResearchContext(d, { question, selectedText: "datasets", allowWeb: false }, [], [], { ...limits(), documentChars: 100 });
    expect(c.document.length).toBeLessThan(text.length);
    const p = fakeProvider();
    p.json.mockResolvedValueOnce({ extracts: Array.from({ length: 5 }, (_, i) => ({ ...sentenceSelection(i + 1, i + 1 )})) });
    const result = await investigate(p, c, usage(), [], signal(), limits(), d);
    for (let i = 0; i < 5; i++) {
      expect(result.answer).toContain(`${i + 1}. Página 1, párrafo ${i + 1}`);
      expect(result.answer).toContain(`«These datasets require documentation ${i}.»`);
    }
    expect(result.answer).not.toContain("Contexto parcial");
    expect(p.json).toHaveBeenCalledTimes(1);
    expect(p.json.mock.calls[0][1]).toHaveProperty("sentences");
    expect(p.search).not.toHaveBeenCalled();
    expect(p.scrape).not.toHaveBeenCalled();
  });
  it.each([
    "extrer los secciones donde se hable de antropomorfismo",
    "Extraer las secciones sobre antropomorfismo",
    "Extrae la sección sobre antropomorfismo",
    "En qué sección se trata el antropomorfismo",
    "Qué secciones mencionen antropomorfismo",
    "Dame los párrafos donde se mencione antropomorfismo",
    "Secciones donde se trate el antropomorfismo",
  ])("routes section extraction to the document without external source synthesis: %s", async question => {
    const p = fakeProvider();
    p.json.mockResolvedValueOnce({ extracts: [{ ...sentenceSelection(1, 1 )}] });
    const result = await investigate(p, { ...context(), question }, usage(), [], signal(), limits(), document("Anthropomorphism is discussed here."));
    expect(result.answer).toContain("«Anthropomorphism is discussed here.»");
    expect(result.evidence).toEqual([]);
    expect(p.json).toHaveBeenCalledTimes(1);
    expect(p.json.mock.calls[0][1]).toHaveProperty("sentences");
    expect(p.search).not.toHaveBeenCalled();
    expect(p.scrape).not.toHaveBeenCalled();
  });
  it("searches beyond the first three occurrences, with accents and whole terms", () => {
    const text = "ELIZABETH.\n\n" + Array.from({ length: 5 }, (_, i) => `ELIZA tiene memoria ${i}.`).join("\n\n") + "\n\nLa cognición social.";
    const result = retrievePassages(text, ["ELIZA", "cognicion"], 32000);
    expect(result.totalCandidates).toBe(6);
    expect(result.passages).toHaveLength(6);
    for (const p of result.passages) expect(text.slice(p.startOffset, p.startOffset + p.text.length)).toBe(p.text);
  });
  it("finds terms after PDF line wraps and bounds long paragraphs and review budgets", () => {
    expect(retrievePassages("La memoria\nsocial importa.", ["memoria social"], 1600).passages).toHaveLength(1);
    const text = "x".repeat(5000) + " memoria";
    const result = retrievePassages(text, ["memoria"], 1600);
    expect(result.passages).toHaveLength(1);
    expect(result.passages[0].startOffset).toBeGreaterThan(0);
    const many = retrievePassages(Array(30).fill("memoria " + "a".repeat(900)).join("\n\n"), ["memoria"], 2000);
    expect(many.totalCandidates).toBe(30);
    expect(many.passages.reduce((sum, p) => sum + p.text.length, 0)).toBeLessThanOrEqual(2000);
  });
  it("returns only model-selected passages even when every paragraph matches the topic", async () => {
    const text = Array.from({ length: 25 }, (_, i) => `Occurrence ${i}: anthropomorphism is discussed here.`).join("\n\n");
    const p = fakeProvider();
    p.json.mockImplementation(async (_prompt, data) => ({ extracts: data.sentences.some((item: { id: number }) => item.id === 1) ? [{ ...sentenceSelection(1, 1 )}] : [] }));
    const result = await investigate(p, { ...context(), question: "donde se se habal anthropomorphism" }, usage(), [], signal(), limits(), document(text));
    expect(result.answer.match(/«/g)).toHaveLength(1);
    expect(result.answer).toContain("Occurrence 0:");
    expect(result.answer).not.toContain("Occurrence 24:");
    expect(p.search).not.toHaveBeenCalled();
    expect(p.json).toHaveBeenCalledTimes(1);
  });
  it("bounds short-paragraph blocks to the selection allowance so every candidate can be selected", async () => {
    const text = Array.from({ length: 70 }, (_, index) => `Relevant passage ${index}.`).join("\n\n");
    const p = fakeProvider();
    p.json.mockImplementation(async (_prompt, data) => {
      expect(data.sentences.length).toBeLessThanOrEqual(32);
      expect(data.maxExtracts).toBe(data.sentences.length);
      return { extracts: data.sentences.map((passage: { id: number }) => ({ ...sentenceSelection(passage.id, passage.id )})) };
    });
    const result = await locatePassages(p, document(text), context(), usage(), signal(), limits());
    expect(result.answer.match(/«/g)).toHaveLength(70);
    expect(p.json).toHaveBeenCalledTimes(3);
  });

  it("returns no quotes when the model selects none despite literal mentions", async () => {
    const p = fakeProvider();
    p.json.mockResolvedValueOnce({ extracts: [] });
    const result = await locatePassages(p, document("La memoria existe.\n\nLa memoria cambia."), context(), usage(), signal(), limits());
    expect(result.answer).toContain("No he encontrado extractos pertinentes");
    expect(result.answer).not.toContain("«");
  });
  it("copies selected passages from source with punctuation and line breaks, deduplicating IDs", async () => {
    const quote = "Anthropomorphism: una voz dice “yo” y parece humana.\nNo implica conciencia ni intención.";
    const text = "Introducción.\n\n" + quote;
    const p = fakeProvider();
    p.json.mockResolvedValueOnce({ extracts: [{ ...sentenceSelection(2, 3 )}, { ...sentenceSelection(2, 3 )}] });
    const result = await locatePassages(p, document(text), context(), usage(), signal(), limits());
    expect(result.answer).toContain(`«${quote}»`);
    expect(result.answer).toContain(`caracteres ${text.indexOf(quote) + 1}–${text.length}`);
    expect(result.answer.match(/«/g)).toHaveLength(1);
    expect(result.answer).not.toContain("coincidencias");
  });
  it("reviews paragraphs without matching vocabulary within the same query", async () => {
    const text = "Anthropomorphic projection shapes perceived identity.\n\nAnthropomorphism in everyday interfaces\n\nNames and portraits suggest a social partner.\n\nPeople speak to printers and apologise to objects.\n\nThese cues do not eliminate anthropomorphism.";
    const p = fakeProvider();
    p.json.mockResolvedValueOnce({ extracts: [{ ...sentenceSelection(1, 1 )}] });
    const result = await locatePassages(p, document(text), { ...context(), question: "extrer los secciones donde se hable de antropomorfismo" }, usage(), signal(), limits());
    expect(p.json.mock.calls[0][1].sentences).toHaveLength(5);
    expect(result.answer).toContain("«Anthropomorphic projection shapes perceived identity.»");
    expect(result.answer).not.toContain("«Names and portraits suggest a social partner.»");
    expect(result.answer).not.toContain("«People speak to printers and apologise to objects.»");
    expect(result.answer).toContain("Se ha revisado todo el texto por bloques");
  });
  it("passes the original question directly to the passage selector", async () => {
    const p = fakeProvider();
    p.json.mockResolvedValueOnce({ extracts: [{ ...sentenceSelection(1, 1 )}] });
    const result = await locatePassages(p, document("Anthropomorphism matters."), { ...context(), question: "Extrae citas sobre anthropomorphism en este documento?" }, usage(), signal(), limits());
    expect(result.answer).toContain("«Anthropomorphism matters.»");
    expect(p.json.mock.calls[0][1].question).toBe("Extrae citas sobre anthropomorphism en este documento?");
    expect(p.json).toHaveBeenCalledTimes(1);
  });
  it("matches noun/adjective variants without matching arbitrary word prefixes", () => {
    const terms = relatedTerms(["anthropomorphism", "antropomorfismo"]);
    expect(literalPassages("An anthropomorphic interface.\n\nUna proyección antropomórfica.\n\nAnthropomorphically expressed.\n\nAnthropomorphicness.", terms)).toHaveLength(3);
    const paragraph = "A sentence with enough introductory context. " + "x ".repeat(150) + "anthropomorphism is discussed here.";
    expect(literalPassages(paragraph, ["anthropomorphism"])[0].quote).toBe(paragraph);
  });
  it("retains all relevant candidates when the review budget fits", () => {
    const text = Array.from({ length: 30 }, (_, i) => `Paragraph ${i} about social interfaces.`).join("\n\n");
    const full = retrievePassages(text, ["interfaces"], 5000);
    expect(full.passages).toHaveLength(30);
    const partial = retrievePassages(text, ["interfaces"], 200);
    expect(partial.passages.length).toBeLessThan(30);
  });
  it("retains offsets, accents, line wraps and distant mentions within one paragraph", () => {
    const text = "😀 COGNICIÓN\nsocial " + "x".repeat(4000) + " cognición social. No cognición socialmente.";
    const result = literalPassages(text, ["cognicion social", "COGNICIÓN social"]);
    expect(result).toHaveLength(2);
    expect(result[0].start).toBe(0);
    for (const p of result) {
      expect(p.quote).toBe(text.slice(p.start, p.end));
      expect(p.quote.length).toBeLessThanOrEqual(1600);
    }
    expect(literalPassages("ELIZABETH", ["ELIZA"])).toEqual([]);
  });
  it("selects conceptually related passages, verifies literal quotes and derives page and offsets itself", async () => {
    const text = "Introducción.\n\nLa evocación depende del contexto.";
    const d = document(text);
    d.pages = [{ page: 1, startOffset: 0, text: "Introducción." }, { page: 2, startOffset: 15, text: text.slice(15) }];
    const p = fakeProvider();
    p.json.mockResolvedValueOnce({ extracts: [{ ...sentenceSelection(2, 2 )}] });
    const c = { ...context(), question: "¿En qué partes habla de memoria en este documento?" };
    const result = await investigate(p, c, usage(), [], signal(), limits(), d);
    expect(result.answer).toContain("«La evocación depende del contexto.»");
    expect(result.answer).toContain("Página 2, párrafo 2");
    expect(result.answer).toContain("caracteres 16–49");
    expect(result.evidence).toEqual([]);
    expect(p.search).not.toHaveBeenCalled();
    expect(p.scrape).not.toHaveBeenCalled();
    expect(p.json.mock.calls[0][1]).not.toHaveProperty("document");
  });
  it.each(["Texto inventado", "la memoria existe.", "La memoria… existe."])("rejects model-written quotes rather than displaying them: %s", async quote => {
    const p = fakeProvider();
    p.json.mockResolvedValueOnce({ extracts: [{ ...sentenceSelection(1, 1), quote }] });
    await expect(locatePassages(p, document("La memoria existe."), context(), usage(), signal(), limits())).rejects.toThrow();
  });
  it("rejects unknown passage ids even when the quote exists elsewhere", async () => {
    const p = fakeProvider();
    p.json.mockResolvedValueOnce({ extracts: [{ ...sentenceSelection(99, 99 )}] });
    await expect(locatePassages(p, document("memoria"), context(), usage(), signal(), limits())).rejects.toMatchObject({ code: "INVALID_DOCUMENT_QUOTE" });
  });
  it("rejects IDs from another block even when they exist in the document", async () => {
    const text = Array.from({ length: 3 }, (_, i) => `${i}: ` + "x".repeat(1500)).join("\n\n");
    const p = fakeProvider();
    p.json.mockImplementation(async (_prompt, data) => ({
      extracts: [{ ...sentenceSelection(data.sentences[0].id === 1 ? 3 : 1, data.sentences[0].id === 1 ? 3 : 1 )}],
    }));
    await expect(locatePassages(p, document(text), context(), usage(), signal(), limits()))
      .rejects.toMatchObject({ code: "INVALID_DOCUMENT_QUOTE" });
  });
  it("handles no selections, empty text, cancellation and mock honestly", async () => {
    const p = fakeProvider();
    p.json.mockResolvedValueOnce({ extracts: [] });
    expect((await locatePassages(p, document(), context(), usage(), signal(), limits())).answer).toContain("No he encontrado extractos pertinentes");
    expect(p.json).toHaveBeenCalledTimes(1);
    expect((await locatePassages(p, document(""), context(), usage(), signal(), limits())).answer).toContain("no contiene texto");
    p.mock = true;
    expect((await locatePassages(p, document(), context(), usage(), signal(), limits())).answer).toContain("Modo de prueba");
    const controller = new AbortController(); controller.abort();
    await expect(locatePassages(p, document(), context(), usage(), controller.signal, limits())).rejects.toThrow();
    expect(p.search).not.toHaveBeenCalled();
  });
});

describe("focused sentence ranges", () => {
  it("keeps Unicode offsets, PDF line wraps, abbreviations and unpunctuated headings", () => {
    const text = "😀 Heading\r\n\r\nDr. Smith describes un-\r\nprepared data. It requires oversight.\r\n\r\nSin puntuación final";
    const sentences = documentSentences(text);
    expect(sentences.map(sentence => sentence.text)).toEqual([
      "😀 Heading", "Dr. Smith describes un-\r\nprepared data.", "It requires oversight.", "Sin puntuación final",
    ]);
    for (const sentence of sentences) expect(text.slice(sentence.startOffset, sentence.endOffset)).toBe(sentence.text);
    expect(sentences.map(sentence => sentence.paragraph)).toEqual([1, 2, 2, 3]);
    const covered = sentences.map(sentence => sentence.text).join("").replace(/\s/g, "");
    expect(covered).toBe(text.replace(/\s/g, ""));
  });

  it("extracts just the explanation in the unsupervised-learning example", async () => {
    const relevant = "Unsupervised learning involves teaching the AI algorithm to operate on unprepared data. It requires large amounts of data and little human oversight.";
    const text = relevant + " Copyright law protects original works created by humans. Publishers have raised concerns about AI training data.";
    const p = fakeProvider();
    p.json.mockResolvedValue({ extracts: [{ ...sentenceSelection(1, 2 )}] });
    const result = await locatePassages(p, document(text), { ...context(), question: "unsupervised learning" }, usage(), signal(), limits());
    expect(p.json.mock.calls[0][1].sentences).toHaveLength(4);
    expect(result.answer).toContain(`«${relevant}»`);
    expect(result.answer).not.toContain("Copyright");
    expect(result.answer).not.toContain("Publishers");
  });

  it("keeps independent ideas separate rather than including the unrelated sentence between them", async () => {
    const text = "Learning discovers clusters. Copyright protects human works. Learning can detect anomalies.";
    const p = fakeProvider();
    p.json.mockResolvedValue({ extracts: [{ ...sentenceSelection(1, 1 )}, { ...sentenceSelection(3, 3 )}] });
    const result = await locatePassages(p, document(text), context(), usage(), signal(), limits());
    expect(result.answer.match(/«/g)).toHaveLength(2);
    expect(result.answer).not.toContain("Copyright");
    expect(result.answer).toContain("«Learning can detect anomalies.»");
  });

  it("shares boundary context, counts each sentence once and preserves a cross-block explanation", async () => {
    const text = Array.from({ length: 34 }, (_, i) => `Statement ${i}.`).join(" ");
    const blocks = sentenceBlocks(documentSentences(text), 3200);
    expect(blocks.map(block => block.newCount)).toEqual([32, 2]);
    expect(blocks[1].sentences.map(sentence => sentence.id)).toEqual([32, 33, 34]);
    const p = fakeProvider();
    p.json.mockImplementation(async (_prompt, data) => ({ extracts: data.sentences.some((s: { id: number }) => s.id === 33)
      ? [{ ...sentenceSelection(32, 33 )}] : [] }));
    const tracker = new ResearchTracker(initialProgress(10000), async () => {});
    try {
      const result = await withResearch(tracker, () => locatePassages(p, document(text), context(), usage(), signal(), limits()));
      expect(result.answer).toContain("«Statement 31. Statement 32.»");
      expect(tracker.snapshot().reviewedPassages).toBe(34);
      expect(tracker.snapshot().totalPassages).toBe(34);
    } finally { await tracker.stop("completed"); }
  });

  it("preserves shared context when the provider requires smaller blocks", async () => {
    const p = fakeProvider();
    p.json.mockImplementation(async (_prompt, data) => {
      if (data.sentences.length > 3) throw new ApiError(422, "CONTEXT_LIMIT", "Too large");
      return { extracts: data.sentences.some((s: { id: number }) => s.id === 4)
        ? [{ ...sentenceSelection(3, 4 )}] : [] };
    });
    const result = await locatePassages(p, document("First. Second. Third. Fourth. Fifth."), context(), usage(), signal(), limits());
    expect(result.answer).toContain("«Third. Fourth.»");
    expect(p.json).toHaveBeenCalledTimes(3);
  });

  it("does not silently clip or skip a sentence larger than the context budget", async () => {
    const p = fakeProvider();
    await expect(locatePassages(p, document("x".repeat(3300)), context(), usage(), signal(), limits()))
      .rejects.toMatchObject({ code: "CONTEXT_LIMIT" });
    expect(p.json).not.toHaveBeenCalled();
  });

  it.each([
    { ...sentenceSelection(2, 1 )},
    { ...sentenceSelection(1, 99 )},
    { ...sentenceSelection(1.5, 2 )},
  ])("rejects invalid bounds: %j", async range => {
    const p = fakeProvider();
    p.json.mockResolvedValue({ extracts: [range] });
    await expect(locatePassages(p, document("First. Second."), context(), usage(), signal(), limits())).rejects.toThrow();
  });

  it("persists a complete literal range during generation and reconstructs it on a cache hit", async () => {
    const text = "Introduction. A relevant explanation. It needs this context. Unrelated material.";
    const p = fakeProvider(), snapshots: unknown[] = [];
    const tracker = new ResearchTracker(initialProgress(10000), async value => { snapshots.push(value); });
    p.json.mockImplementation(async (_prompt, _data, _usage, _signal, _schema, onContent) => {
      await onContent('{"extracts":[{"groupId":2,"groupSize":1,"relation":"direct","role":"explanation","needsBefore":false,"needsAfter":false,"startSentenceId":2,');
      expect(tracker.snapshot().documentReview?.passages).toHaveLength(0);
      await onContent('"endSentenceId":3},');
      const cards = tracker.snapshot().documentReview!.passages;
      expect(cards).toHaveLength(1);
      expect(cards[0].excerpt).toBe("A relevant explanation. It needs this context.");
      expect(snapshots.length).toBeGreaterThan(0);
      await onContent('{"groupId":2,"groupSize":1,"relation":"direct","role":"explanation","needsBefore":false,"needsAfter":false,"startSentenceId":2,"endSentenceId":3}]}');
      return { extracts: [{ ...sentenceSelection(2, 3 )}, { ...sentenceSelection(2, 3 )}] };
    });
    let completed;
    try {
      await withResearch(tracker, () => locatePassages(p, document(text), context(), usage(), signal(), limits()));
      completed = await tracker.stop("completed");
    } finally { await tracker.stop("completed"); }
    const saved = completed.documentReview!;
    expect(saved.passages).toHaveLength(1);
    // Stored excerpts are never trusted over the canonical document text.
    const cached = { ...saved, passages: saved.passages.map(passage => ({ ...passage, excerpt: "tampered" })) };
    const replay = new ResearchTracker(initialProgress(10000), async () => {}, async key => key === saved.key ? cached : undefined);
    p.json.mockClear();
    try {
      const result = await withResearch(replay, () => locatePassages(p, document(text), context(), usage(), signal(), limits()));
      expect(p.json).not.toHaveBeenCalled();
      expect(result.answer).toContain("«A relevant explanation. It needs this context.»");
      expect(replay.snapshot().documentReview?.passages).toEqual(saved.passages);
    } finally { await replay.stop("completed"); }
    const changed = new ResearchTracker(initialProgress(10000), async () => {}, async key => key === saved.key ? cached : undefined);
    p.json.mockResolvedValue({ extracts: [] });
    try {
      await withResearch(changed, () => locatePassages(p, document(text + " Another sentence."), context(), usage(), signal(), limits()));
      expect(p.json).toHaveBeenCalledTimes(1);
      expect(changed.snapshot().documentReview?.cacheHit).toBe(false);
    } finally { await changed.stop("completed"); }
  });
});
