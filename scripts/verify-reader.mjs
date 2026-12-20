import assert from "node:assert/strict";
import { createServer } from "vite";

const vite = await createServer({ server: { middlewareMode: true, hmr: false }, appType: "custom", cacheDir: ".validation/reader-cache" });
const nativeFetch = globalThis.fetch;
const previousStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
const storage = new Map();
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
  getItem: key => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
} });
try {
  const { getReaderSections, ensureResearchDocument, restoreResearchDocument } = await vite.ssrLoadModule("/src/reader-source.ts");
  const { exampleSource, walkthrough } = await vite.ssrLoadModule("/src/library-demo.ts");
  const { documentSearchResults, uniqueDocumentPassages } = await vite.ssrLoadModule("/src/document-search-results.ts");
  const partialResult = documentSearchResults("Búsqueda en el contexto seleccionado.\n\n1. Página 1, párrafo 1 · caracteres 6–17\n«Texto exacto»");
  assert.equal(partialResult.passages[0].excerpt, "Texto exacto");
  assert.deepEqual([partialResult.passages[0].startOffset, partialResult.passages[0].endOffset], [5, 17]);
  assert.match(partialResult.summary, /extracto literal.*contexto seleccionado/);
  assert.match(partialResult.summary, /No se ha revisado todo el documento/);
  const savedAnswers = [
    "Búsqueda en todo el texto extraído.\n\n1. Párrafo 2 · caracteres 101–120\n«Un pasaje repetido.»",
    "Búsqueda en todo el texto extraído.\n\n1. Párrafo 1 · caracteres 1–20\n«Un pasaje repetido.»\n\n2. Párrafo 2 · caracteres 101–120\n«Un pasaje repetido.»",
    "Búsqueda en todo el texto extraído.\n\n1. Párrafo 2 · caracteres 101–120\n«Un pasaje repetido.»\n\n2. Párrafo 2 · caracteres 105–115\n«pasaje»",
  ];
  const savedPassages = savedAnswers.flatMap(answer => documentSearchResults(answer).passages);
  const originalPassages = [...savedPassages];
  assert.deepEqual(uniqueDocumentPassages(savedPassages).map(p => [p.startOffset, p.endOffset]), [[100, 120], [0, 20], [104, 115]],
    "Restored answers must deduplicate exact ranges in arrival order, preserving contained and overlapping cards");
  assert.deepEqual(savedPassages, originalPassages, "Deduplication must preserve saved history");
  assert.deepEqual(uniqueDocumentPassages([{ startOffset: 10, endOffset: 30 }, { startOffset: 0, endOffset: 20 }]),
    [{ startOffset: 10, endOffset: 30 }, { startOffset: 0, endOffset: 20 }], "Partially overlapping quotes must preserve distinct context");
  const text = exampleSource.document.sections.flatMap(section => section.paragraphs).join("\n\n");
  const researchText = exampleSource.document.sections.flatMap(section => [section.title, ...section.paragraphs]).filter(Boolean).join("\n\n");
  const sections = getReaderSections(exampleSource);
  assert.equal(sections[0].title, "Abstract");
  assert.equal(sections[1].title, "Introduction");
  for (const paragraph of sections.flatMap(section => section.paragraphs)) {
    assert.equal(text.slice(paragraph.startOffset, paragraph.startOffset + paragraph.text.length), paragraph.text);
    assert.equal(researchText.slice(paragraph.researchStartOffset, paragraph.researchStartOffset + paragraph.text.length), paragraph.text,
      "Search positions must account for headings without shifting existing highlights");
  }
  for (const section of sections) {
    if (section.title) assert.equal(researchText.slice(section.titleStartOffset, section.titleStartOffset + section.title.length), section.title);
  }
  const target = sections[1].paragraphs[0];
  const excerpt = target.text.slice(5, 50);
  const start = target.researchStartOffset + 5;
  const parsed = documentSearchResults(`Búsqueda en todo el texto extraído.\n\n1. Párrafo 3 · caracteres ${start + 1}–${start + excerpt.length}\n«${excerpt}»`).passages[0];
  assert.equal(parsed.startOffset, start);
  assert.equal(parsed.endOffset, start + excerpt.length);
  assert.equal(researchText.slice(parsed.startOffset, parsed.endOffset), excerpt, "A result must navigate to its exact source range");
  const repeated = { ...exampleSource, document: { ...exampleSource.document, sections: [
    { title: "Título", paragraphs: ["Repetido", "Repetido"] }, { title: "Solo título", paragraphs: [] },
    { title: "Último", paragraphs: ["Final"] },
  ] } };
  const repeatedText = repeated.document.sections.flatMap(section => [section.title, ...section.paragraphs]).filter(Boolean).join("\n\n");
  for (const paragraph of getReaderSections(repeated).flatMap(section => section.paragraphs)) {
    assert.equal(repeatedText.slice(paragraph.researchStartOffset, paragraph.researchStartOffset + paragraph.text.length), paragraph.text);
  }
  for (const highlight of walkthrough.highlights) {
    assert.equal(text.slice(highlight.startOffset, highlight.endOffset), highlight.selectedText);
  }
  const pageText = "  Primera 😀.\r\n\r\nSegunda.\n\nTercera.";
  const imported = { ...exampleSource, remote: true, pages: [{ page: 2, startOffset: 42, text: pageText }] };
  const importedSections = getReaderSections(imported);
  assert.equal(importedSections[0].paragraphs.length, 3);
  for (const paragraph of importedSections[0].paragraphs) {
    assert.equal(pageText.slice(paragraph.startOffset - 42, paragraph.startOffset - 42 + paragraph.text.length), paragraph.text);
    assert.equal(paragraph.page, 2);
    assert.equal(paragraph.researchStartOffset, paragraph.startOffset, "Imported documents must preserve their original search positions");
  }
  let uploads = 0;
  const saved = new Map();
  globalThis.fetch = async (url, init) => {
    init.signal?.throwIfAborted();
    if (init.method === "POST") {
      assert.equal(init.body.get("title"), exampleSource.document.title);
      assert.equal(init.body.get("authors"), exampleSource.document.authors);
      const id = `saved-${++uploads}`;
      saved.set(id, await init.body.get("file").text());
      return Response.json({ id });
    }
    const id = String(url).match(/documents\/([^/]+)\/content$/)?.[1];
    return saved.has(id) ? Response.json({ text: saved.get(id) }) : Response.json({ error: { message: "Document not found" } }, { status: 404 });
  };
  const signal = new AbortController().signal;
  assert.equal(await restoreResearchDocument(exampleSource, signal), null);
  assert.equal(uploads, 0, "Opening a reader without history must not upload a document");
  const id = await ensureResearchDocument(exampleSource, signal);
  assert.equal(await restoreResearchDocument(exampleSource, signal), id, "Returning to the reader must resolve the saved history document");
  assert.equal(saved.get(id), researchText, "Research must receive all visible headings and paragraphs");
  assert.ok(saved.get(id).includes("Anthropomorphism in everyday interfaces"), "Search must include literal mentions in section headings");
  assert.equal(await ensureResearchDocument(exampleSource, signal), id);
  assert.equal(uploads, 1, "Repeated questions must reuse the prepared document");
  saved.delete(id);
  assert.equal(await restoreResearchDocument(exampleSource, signal), null, "Missing history documents must not prevent opening the reader");
  assert.notEqual(await ensureResearchDocument(exampleSource, signal), id, "A removed research document can be prepared again");
  globalThis.fetch = async () => Response.json({ error: { message: "Unavailable" } }, { status: 503 });
  await assert.rejects(ensureResearchDocument(exampleSource, signal), /Unavailable/);
  assert.equal(uploads, 2, "A server failure must not create another copy");
  assert.equal(await ensureResearchDocument({ ...exampleSource, remote: true }, signal), exampleSource.id);
  console.log("PASS: confirmed document, all highlight offsets, imported paragraph offsets, full research context, reuse and API failures.");
} finally {
  globalThis.fetch = nativeFetch;
  if (previousStorage) Object.defineProperty(globalThis, "localStorage", previousStorage);
  else delete globalThis.localStorage;
  await vite.close();
}
