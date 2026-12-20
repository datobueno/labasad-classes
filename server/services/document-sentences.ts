import { documentReading, sourceParts, type SourcePart, type ReadingDocument } from "./document-reading.js";
import { ApiError } from "../middleware/errors.js";

export const sentenceSegmentationVersion = 3;
export const maxSentencesPerBlock = 32;
export type DocumentSentence = { id: number; text: string; startOffset: number; endOffset: number; paragraph: number; parts: SourcePart[]; lane: "body" | "note" };

/** Sentence indices and offsets always refer to the unmodified, stored UTF-16 text. */
export function documentSentences(text: string, pages?: { page: number; startOffset: number; text: string }[]): DocumentSentence[] {
  const reading = documentReading(text, pages);
  const sentences: DocumentSentence[] = [];
  appendSentences(reading, sentences, "body");
  const notes: SourcePart[] = [];
  for (const note of reading.excluded.filter(item => item.kind === "note")) {
    const prior = notes.at(-1);
    if (prior && prior.page === note.page && prior.endOffset === note.startOffset) { prior.text += note.text; prior.endOffset = note.endOffset; }
    else notes.push({ page: note.page, text: note.text, startOffset: note.startOffset, endOffset: note.endOffset });
  }
  for (const note of notes) appendSentences({ text: note.text, map: [{ ...note, readingStart: 0, readingEnd: note.text.length }], excluded: [] }, sentences, "note");
  const paragraphStarts = [...text.matchAll(/[^\r\n]+(?:\r?\n(?![\t ]*\r?\n)[^\r\n]+)*/g)].map(match => match.index!);
  for (const sentence of sentences) {
    let low = 0, high = paragraphStarts.length;
    while (low < high) { const mid = (low + high) >>> 1; if (paragraphStarts[mid] <= sentence.startOffset) low = mid + 1; else high = mid; }
    sentence.paragraph = Math.max(1, low);
  }
  return sentences;
}

function appendSentences(reading: ReadingDocument, sentences: DocumentSentence[], lane: "body" | "note") {
  const readingText = reading.text;
  const segmenter = new Intl.Segmenter("en", { granularity: "sentence" });
  let paragraph = 0;
  for (const match of readingText.matchAll(/[^\r\n]+(?:\r?\n(?![\t ]*\r?\n)[^\r\n]+)*/g)) {
    paragraph++;
    let pendingStart: number | undefined;
    for (const segment of segmenter.segment(match[0])) {
      const start = pendingStart ?? segment.index;
      const end = segment.index + segment.segment.length;
      const value = match[0].slice(start, end);
      // ICU can split PDF lines and titles/initials. Keep continuations in one source range.
      const hasEnding = /[.!?。！？…][\p{Pe}\p{Pf}“”‘’"'»]*$/u.test(value.trimEnd());
      if (end < match[0].length && (!hasEnding || /(?:\b(?:Dr|Dra|Mr|Mrs|Ms|Prof|Sr|Sra|Srta|Fig|Figs|pp|vs|e\.g|i\.e)|\b[A-Z])\.\s*$/u.test(value))) {
        pendingStart = start;
        continue;
      }
      pendingStart = undefined;
      const leading = value.length - value.trimStart().length;
      const startOffset = match.index! + start + leading;
      const endOffset = match.index! + end - (value.length - value.trimEnd().length);
      if (endOffset > startOffset) {
        const parts = sourceParts(reading, startOffset, endOffset);
        if (parts.length) sentences.push({ id: sentences.length + 1,
          startOffset: parts[0].startOffset, endOffset: parts.at(-1)!.endOffset,
          text: readingText.slice(startOffset, endOffset), paragraph, parts, lane });
      }
    }
  }
}

/** Share the preceding sentence where it fits, without counting context twice as reviewed work. */
export function sentenceBlocks(sentences: DocumentSentence[], budget: number) {
  const blocks: { sentences: DocumentSentence[]; newCount: number }[] = [];
  let next = 0;
  while (next < sentences.length) {
    const first = next;
    if (sentences[first].text.length > budget) throw new ApiError(422, "CONTEXT_LIMIT",
      "Una frase del documento supera el contexto disponible; no se ha recortado ni omitido.");
    const previous = sentences[first - 1];
    const block = previous && previous.lane === sentences[first].lane && previous.text.length + sentences[first].text.length <= budget ? [previous] : [];
    let chars = block.reduce((sum, sentence) => sum + sentence.text.length, 0);
    while (next < sentences.length && sentences[next].lane === sentences[first].lane && block.length < maxSentencesPerBlock && chars + sentences[next].text.length <= budget) {
      block.push(sentences[next]);
      chars += sentences[next++].text.length;
    }
    blocks.push({ sentences: block, newCount: next - first });
  }
  return blocks;
}
