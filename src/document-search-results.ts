/** Preserve arrival order and every visible card; only exact ranges are duplicates. */
export function uniqueDocumentPassages<T extends { startOffset: number; endOffset: number }>(passages: readonly T[]): T[] {
  const seen = new Set<string>();
  return passages.filter(passage => {
    const key = `${passage.startOffset}:${passage.endOffset}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Read the existing document lookup response without changing the API contract. */
export function documentSearchResults(answer: string) {
  const partial = answer.startsWith("Búsqueda en el contexto seleccionado.");
  if (!partial && !answer.startsWith("Búsqueda en todo el texto extraído.")) return null;
  const passages = [...answer.matchAll(/(?:^|\n\n)\d+\. ((?:Página[^\n]*|Párrafo[^\n]*) · caracteres \d+–\d+)\n«([\s\S]*?)»(?=\n\n\d+\. |\s*$)/g)]
    .map((match, index) => {
      const offsets = /caracteres (\d+)–(\d+)$/.exec(match[1])!;
      return { id: String(index + 1), location: match[1], excerpt: match[2],
        startOffset: Number(offsets[1]) - 1, endOffset: Number(offsets[2]) };
    });
  if (!passages.length) return null;
  return {
    summary: `He encontrado ${passages.length} ${passages.length === 1 ? "extracto literal" : "extractos literales"} ${partial ? "en el contexto seleccionado. No se ha revisado todo el documento." : "en el documento."}`,
    passages,
  };
}
