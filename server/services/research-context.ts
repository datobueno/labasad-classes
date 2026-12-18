import type { documents } from "../db/schema.js";
import type { ResearchLimits } from "./research-limits.js";

export type HistoryEntry = { role: string; content: string };
export function buildResearchContext(
  document: typeof documents.$inferSelect,
  input: { question: string; selectedText: string; allowWeb: boolean },
  highlights: string[], _history: HistoryEntry[], limits: ResearchLimits,
) {
  const text = document.extractedText;
  const fullDocument = !!text.trim() && text.length <= limits.documentChars;
  const anchor = input.selectedText || highlights[0] || "";
  // Expand only terms/short expressions; long selections keep their original context.
  const term = anchor.trim();
  const isTerm = !!term && term.length <= 100 && term.split(/\s+/u).length <= 5 && !/[\r\n]/u.test(term);
  const occurrences: number[] = [];
  let totalOccurrences = 0;
  if (isTerm) {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const left = /^[\p{L}\p{N}_]/u.test(term) ? "(?<![\\p{L}\\p{N}_])" : "";
    const right = /[\p{L}\p{N}_]$/u.test(term) ? "(?![\\p{L}\\p{N}_])" : "";
    for (const match of text.matchAll(new RegExp(left + escaped + right, "giu"))) {
      totalOccurrences++;
      if (fullDocument || occurrences.length < 3) occurrences.push(match.index!);
    }
  }
  // Preserve support for arbitrary passages, including selections crossing paragraphs.
  const exactOffset = anchor ? text.indexOf(anchor) : -1;
  const matches = occurrences.length ? occurrences : exactOffset >= 0 ? [exactOffset] : [];
  const separators = [...text.matchAll(/\r?\n[\t ]*\r?\n/g)];
  const ranges: { startOffset: number; endOffset: number }[] = [];
  for (const offset of matches) {
    if (fullDocument) break;
    let start = 0, end = text.length;
    const length = occurrences.length ? term.length : anchor.length;
    // Blank lines delimit reader paragraphs; single PDF line wraps stay intact.
    for (const separator of separators) {
      const position = separator.index!;
      if (position + separator[0].length <= offset) start = position + separator[0].length;
      else if (position >= offset + length) { end = position; break; }
    }
    if (!ranges.some(range => range.startOffset === start && range.endOffset === end)) {
      ranges.push({ startOffset: start, endOffset: end });
    }
  }
  if (fullDocument) ranges.push({ startOffset: 0, endOffset: text.length });
  const start = ranges[0]?.startOffset ?? 0;
  const end = ranges.at(-1)?.endOffset ?? 0;
  const warnings: string[] = [];
  const includedChars = ranges.reduce((sum, range) => sum + range.endOffset - range.startOffset, 0);
  if (includedChars > 0 && includedChars < text.length) {
    warnings.push(`Contexto parcial: se han utilizado los intervalos ${ranges.map(range => `${range.startOffset + 1}–${range.endOffset}`).join(", ")} de ${text.length} caracteres del documento activo.`);
  }
  if (!fullDocument && totalOccurrences > 3) warnings.push(`El término aparece ${totalOccurrences} veces; solo se incluyen los párrafos de las 3 primeras apariciones, sin duplicar párrafos.`);
  if (!text.trim()) warnings.push("El documento activo no contiene texto extraíble.");
  if (text.trim() && !ranges.length) warnings.push("Selecciona un fragmento del documento para incluir su párrafo como contexto.");
  return {
    question: input.question, document: ranges.map(range => text.slice(range.startOffset, range.endOffset)).join("\n\n"), selectedText: anchor,
    metadata: { id: document.id, title: document.title, authors: document.authors, mimeType: document.mimeType,
      pageCount: document.pages.length, extractionStatus: document.extractionStatus },
    highlights: [], history: [], allowWeb: input.allowWeb,
    coverage: { startOffset: start, endOffset: end, totalChars: text.length, ranges, totalOccurrences, includedOccurrences: occurrences.length, warnings },
  };
}
export type ResearchContext = ReturnType<typeof buildResearchContext>;
