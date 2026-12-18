/** Keep each document range once, including quotes already covered by a longer one. */
export function uniqueDocumentPassages<T extends { startOffset: number; endOffset: number }>(passages: readonly T[]): T[] {
  const ordered = [...passages].sort((a, b) => a.startOffset - b.startOffset || b.endOffset - a.endOffset);
  const unique: T[] = [];
  let furthestEnd = -1;
  for (const passage of ordered) {
    if (passage.endOffset <= furthestEnd) continue;
    unique.push(passage);
    furthestEnd = passage.endOffset;
  }
  return unique;
}

/** Read the existing document lookup response without changing the API contract. */
export function documentSearchResults(answer: string) {
  if (!answer.startsWith("Búsqueda en todo el texto extraído.")) return null;
  const passages = [...answer.matchAll(/(?:^|\n\n)\d+\. ((?:Página[^\n]*|Párrafo[^\n]*) · caracteres \d+–\d+)\n«([\s\S]*?)»(?=\n\n\d+\. |\s*$)/g)]
    .map((match, index) => {
      const offsets = /caracteres (\d+)–(\d+)$/.exec(match[1])!;
      return { id: String(index + 1), location: match[1], excerpt: match[2],
        startOffset: Number(offsets[1]) - 1, endOffset: Number(offsets[2]) };
    });
  if (!passages.length) return null;
  return {
    summary: `He encontrado ${passages.length} ${passages.length === 1 ? "pasaje relacionado" : "pasajes relacionados"} en el documento.`,
    passages,
  };
}
