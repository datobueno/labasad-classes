import { describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import { isDocumentLookup, literalPassages, locatePassages, relatedTerms, retrievePassages } from "../services/document-search.js";
import { investigate } from "../agents/research.js";
import { context, document, fakeProvider, limits, usage } from "./research-fixtures.js";
import { buildResearchContext } from "../services/research-context.js";
import { ApiError } from "../middleware/errors.js";

const signal = () => new AbortController().signal;
describe("document passage search", () => {
  it("splits oversized reviews and retains exact passages and IDs from both halves", async () => {
    const text = "Una agencia artificial responde.\n\nLa agencia parece humana.";
    const p = fakeProvider();
    const reviewed: number[] = [];
    p.json.mockResolvedValueOnce({ terms: ["agencia"] }).mockImplementation(async (_prompt, data) => {
      if (data.passages.length > 1) throw new ApiError(422, "CONTEXT_LIMIT", "Too large");
      reviewed.push(data.passages[0].id);
      return { extracts: [{ passageId: data.passages[0].id }] };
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
    p.json.mockResolvedValueOnce({ terms: ["memoria"] }).mockImplementation(async (_prompt, data) => {
      expect(data.passages.reduce((sum: number, item: { text: string }) => sum + item.text.length, 0)).toBeLessThanOrEqual(3200);

      return { extracts: [{ passageId: data.passages[0].id }] };
    });
    const result = await locatePassages(p, document(text), context(), usage(), signal(), limits());
    expect(p.json.mock.calls.length).toBeGreaterThan(2);
    const reviewed = p.json.mock.calls.slice(1).flatMap(call => call[1].passages);
    expect(reviewed.map(item => item.text).join("\n\n")).toBe(text);
    expect(new Set(reviewed.map(item => item.id)).size).toBe(reviewed.length);
    expect(result.answer).toContain(`revisados por GPT OSS: ${reviewed.length}`);
    expect(result.answer).toContain("memoria 29:");
    expect(result.answer).toContain("Se ha revisado todo el texto por bloques");
  });
  it("merges thematic selections from late batches without truncating them to the first eight", async () => {
    const paragraphs = Array.from({ length: 12 }, (_, i) => `Passage ${i}: ` + "A person talks to an artificial voice. ".repeat(30));
    const p = fakeProvider();
    const u = usage();
    p.json.mockResolvedValueOnce({ terms: ["anthropomorphism"] }).mockImplementation(async (_prompt, data, consumption) => {
      consumption.inputTokens += 10;
      return { extracts: data.passages.map((item: { id: number }) => ({ passageId: item.id })) };
    });
    const result = await locatePassages(p, document(paragraphs.join("\n\n")), context(), u, signal(), limits());
    for (const paragraph of paragraphs) expect(result.answer).toContain(`«${paragraph}»`);
    expect(result.answer.match(/«/g)).toHaveLength(12);
    expect(result.answer).toContain("revisados por GPT OSS: 12");
    expect(u.inputTokens).toBe((p.json.mock.calls.length - 1) * 10);
  });
  it("does not split unrelated provider failures or an indivisible oversized passage", async () => {
    for (const [text, code] of [["Primera agencia.\n\nSegunda agencia.", "PROVIDER_QUOTA"], ["Una única agencia.", "CONTEXT_LIMIT"]]) {
      const p = fakeProvider();
      p.json.mockResolvedValueOnce({ terms: ["agencia"] }).mockRejectedValue(new ApiError(422, code, "Failure"));
      await expect(locatePassages(p, document(text), context(), usage(), signal(), limits())).rejects.toMatchObject({ code });
      expect(p.json).toHaveBeenCalledTimes(2);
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
    p.json.mockResolvedValueOnce({ terms: ["máquinas humanas", "human-like"] })
      .mockImplementation(async (_prompt, data) => {
        const passage = data.passages.find((item: { text: string }) => item.text.includes("astonishingly human-like dialogue"));
        expect(data.passages.map((item: { text: string }) => item.text).join("\n\n")).not.toBe(text);
        return { extracts: passage ? [{ passageId: passage.id }] : [] };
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
    p.json.mockResolvedValueOnce({ terms: ["antropomorfismo", "anthropomorphism"] })
      .mockResolvedValueOnce({ extracts: [] });
    const result = await investigate(p, { ...context(), question }, usage(), [], signal(), limits(), document("Anthropomorphism is discussed here."));
    expect(result.answer).toContain("«Anthropomorphism is discussed here.»");
    expect(result.evidence).toEqual([]);
    expect(p.json).toHaveBeenCalledTimes(2);
    expect(p.json.mock.calls[1][1]).toHaveProperty("passages");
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
  it("keeps all literal passages beyond model selection and review limits", async () => {
    const text = Array.from({ length: 25 }, (_, i) => `Occurrence ${i}: anthropomorphism is discussed here.`).join("\n\n");
    const p = fakeProvider();
    p.json.mockResolvedValueOnce({ terms: ["anthropomorphism"] })
      .mockResolvedValueOnce({ extracts: [{ passageId: 1 }] });
    const result = await investigate(p, { ...context(), question: "donde se se habal anthropomorphism" }, usage(), [], signal(), limits(), document(text));
    expect(result.answer.match(/«/g)).toHaveLength(25);
    expect(result.answer).toContain("Occurrence 24:");
    expect(p.search).not.toHaveBeenCalled();
    expect(p.json).toHaveBeenCalledTimes(2);
  });
  it("preserves literal mentions when the model selects none", async () => {
    const p = fakeProvider();
    p.json.mockResolvedValueOnce({ terms: ["memoria"] }).mockResolvedValueOnce({ extracts: [] });
    const result = await locatePassages(p, document("La memoria existe.\n\nLa memoria cambia."), context(), usage(), signal(), limits());
    expect(result.answer).toContain("«La memoria existe.»");
    expect(result.answer).toContain("«La memoria cambia.»");
  });
  it("copies selected passages from source with punctuation and line breaks, deduplicating IDs", async () => {
    const quote = "Anthropomorphism: una voz dice “yo” y parece humana.\nNo implica conciencia ni intención.";
    const text = "Introducción.\n\n" + quote;
    const p = fakeProvider();
    p.json.mockResolvedValueOnce({ terms: ["anthropomorphism"] })
      .mockResolvedValueOnce({ extracts: [{ passageId: 2 }, { passageId: 2 }] });
    const result = await locatePassages(p, document(text), context(), usage(), signal(), limits());
    expect(result.answer).toContain(`«${quote}»`);
    expect(result.answer).toContain(`caracteres ${text.indexOf(quote) + 1}–${text.length}`);
    expect(result.answer.match(/«/g)).toHaveLength(1);
    expect(result.answer).toContain("1 pasajes con coincidencias");
  });
  it("reviews paragraphs without matching vocabulary within the same query", async () => {
    const text = "Anthropomorphic projection shapes perceived identity.\n\nAnthropomorphism in everyday interfaces\n\nNames and portraits suggest a social partner.\n\nPeople speak to printers and apologise to objects.\n\nThese cues do not eliminate anthropomorphism.";
    const p = fakeProvider();
    p.json.mockResolvedValueOnce({ terms: ["antropomorfismo", "anthropomorphism"] })
      .mockResolvedValueOnce({ extracts: [{ passageId: 1 }] });
    const result = await locatePassages(p, document(text), { ...context(), question: "extrer los secciones donde se hable de antropomorfismo" }, usage(), signal(), limits());
    expect(p.json.mock.calls[1][1].passages).toHaveLength(5);
    expect(result.answer).toContain("«Anthropomorphic projection shapes perceived identity.»");
    expect(result.answer).not.toContain("«Names and portraits suggest a social partner.»");
    expect(result.answer).not.toContain("«People speak to printers and apologise to objects.»");
    expect(result.answer).toContain("Se ha revisado todo el texto por bloques");
  });
  it("preserves explicit wording when query generation omits it", async () => {
    const p = fakeProvider();
    p.json.mockResolvedValueOnce({ terms: ["social attribution"] }).mockResolvedValueOnce({ extracts: [] });
    const result = await locatePassages(p, document("Anthropomorphism matters."), { ...context(), question: "Extrae citas sobre anthropomorphism en este documento?" }, usage(), signal(), limits());
    expect(result.answer).toContain("«Anthropomorphism matters.»");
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
  it("uses model synonyms, verifies literal quotes and derives page and offsets itself", async () => {
    const text = "Introducción.\n\nLa evocación depende del contexto.";
    const d = document(text);
    d.pages = [{ page: 1, startOffset: 0, text: "Introducción." }, { page: 2, startOffset: 15, text: text.slice(15) }];
    const p = fakeProvider();
    p.json.mockResolvedValueOnce({ terms: ["memoria", "evocación"] })
      .mockResolvedValueOnce({ extracts: [{ passageId: 2 }] });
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
    p.json.mockResolvedValueOnce({ terms: ["memoria"] }).mockResolvedValueOnce({ extracts: [{ passageId: 1, quote }] });
    await expect(locatePassages(p, document("La memoria existe."), context(), usage(), signal(), limits())).rejects.toThrow();
  });
  it("rejects unknown passage ids even when the quote exists elsewhere", async () => {
    const p = fakeProvider();
    p.json.mockResolvedValueOnce({ terms: ["memoria"] }).mockResolvedValueOnce({ extracts: [{ passageId: 99 }] });
    await expect(locatePassages(p, document("memoria"), context(), usage(), signal(), limits())).rejects.toMatchObject({ code: "INVALID_DOCUMENT_QUOTE" });
  });
  it("handles no matches, ambiguous topics, empty text, cancellation and mock honestly", async () => {
    const p = fakeProvider();
    p.json.mockResolvedValueOnce({ terms: ["inexistente"] }).mockResolvedValueOnce({ extracts: [] });
    expect((await locatePassages(p, document(), context(), usage(), signal(), limits())).answer).toContain("No he encontrado extractos pertinentes");
    expect(p.json).toHaveBeenCalledTimes(2);
    p.json.mockReset().mockResolvedValueOnce({ terms: [] });
    expect((await locatePassages(p, document(), context(), usage(), signal(), limits())).answer).toContain("tema");
    expect((await locatePassages(p, document(""), context(), usage(), signal(), limits())).answer).toContain("no contiene texto");
    p.mock = true;
    expect((await locatePassages(p, document(), context(), usage(), signal(), limits())).answer).toContain("Modo de prueba");
    const controller = new AbortController(); controller.abort();
    await expect(locatePassages(p, document(), context(), usage(), controller.signal, limits())).rejects.toThrow();
    expect(p.search).not.toHaveBeenCalled();
  });
});
