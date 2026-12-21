import { createHash } from "node:crypto";
import type { LayoutHint } from "./nomic-layout.js";
import type { SearchDocument } from "./document-search.js";
import { sourceParts, type ReadingDocument, type SourcePart } from "./document-reading.js";

// Deliberately independent of the GPT OSS reading/segmentation versions.
export const preparationVersion = 1;
export const chunkBytes = 1800;
export type PassageKind = "body" | "note" | "ambiguous" | "bibliography" | "layout" | "heading";
export type PreparedChunk = {
  id: number; paragraph: number; lane: PassageKind; confidence: "high" | "low";
  reason: string; text: string; parts: SourcePart[]; sentences: SourcePart[][];
};
export const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export const normalizeSearch = (value: string) => value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
  .replace(/(\p{L})-\s*\r?\n\s*(\p{L})/gu, "$1$2").replace(/\s+/gu, " ").trim();
export const words = (value: string) => normalizeSearch(value).match(/[\p{L}\p{N}]+/gu) ?? [];
export function documentFingerprint(document: SearchDocument, documentId: string) {
  return digest({ documentId, text: document.extractedText, pages: document.pages,
    preparationVersion, icu: process.versions.icu, chunkBytes });
}

type PreparedBlock = { parts: SourcePart[]; lane: PassageKind; reason: string; confidence: "high" | "low" };
/** A derived reading only: every displayed character is recovered through source ranges. */
export function prepareNomicDocument(document: SearchDocument, layout: LayoutHint[] = []): PreparedChunk[] {
  const pages = document.pages.length ? document.pages : [{ page: 1, startOffset: 0, text: document.extractedText }];
  if (layout.some(hint => hint.blockId)) {
    const groups = new Map<string, PreparedBlock>();
    for (const hint of [...layout].sort((a, b) => (a.blockOrder ?? Infinity) - (b.blockOrder ?? Infinity) || a.startOffset - b.startOffset)) {
      const page = pages.find(page => hint.startOffset >= page.startOffset && hint.endOffset <= page.startOffset + page.text.length);
      if (!page || hint.endOffset <= hint.startOffset) throw Error("Invalid Docling source mapping");
      const key = hint.blockId ?? `unassigned:${hint.startOffset}`;
      const group = groups.get(key) ?? { parts: [], lane: hint.kind ?? "ambiguous", reason: hint.blockId ? "docling-layout" : "unassigned-layout", confidence: hint.blockId ? "high" as const : "low" as const };
      group.parts.push({ page: page.page, startOffset: hint.startOffset, endOffset: hint.endOffset,
        text: document.extractedText.slice(hint.startOffset, hint.endOffset) });
      groups.set(key, group);
    }
    return chunkPreparedBlocks(document, [...groups.values()]);
  }
  const lines = pages.map(page => [...page.text.matchAll(/[^\r\n]+/g)].map(match => ({
    page: page.page, text: match[0], startOffset: page.startOffset + match.index!,
    endOffset: page.startOffset + match.index! + match[0].length,
  })));
  const furniture = new Map<string, Set<number>>();
  lines.forEach((items, page) => {
    for (const line of [...items.slice(0, 2), ...items.slice(-2)]) {
      const value = normalizeSearch(line.text).replace(/\d+/g, "#");
      if (value.length > 140 || /[.!?]$/.test(value)) continue;
      const seen = furniture.get(value) ?? new Set<number>(); seen.add(page); furniture.set(value, seen);
    }
  });
  const blocks: PreparedBlock[] = [];
  let bibliography = false;
  lines.forEach((items, pageIndex) => {
    let inNote = false;
    items.forEach((line, index) => {
      if (document.extractedText.slice(line.startOffset, line.endOffset) !== line.text) throw Error("Canonical page mapping mismatch");
      const value = normalizeSearch(line.text);
      const hints = layout.filter(hint => hint.startOffset < line.endOffset && hint.endOffset > line.startOffset);
      const smallPrint = hints.length > 0 && hints.every(hint => hint.smallPrint);
      const newParagraph = hints.some(hint => hint.paragraphStart && hint.startOffset <= line.startOffset + line.text.length - line.text.trimStart().length + 2);
      const edge = index < 2 || index >= items.length - 2;
      const repeated = edge && (furniture.get(value.replace(/\d+/g, "#"))?.size ?? 0) >= Math.max(3, Math.ceil(pages.length * 0.4));
      const heading = /^(?:\d+[.)]?\s*)?(?:references|bibliography|bibliografia|referencias(?: bibliograficas)?|works cited)\s*[:.]?$/iu.test(value);
      // A late dedicated heading is stronger evidence than a DOI inside normal prose.
      if (heading && (pageIndex >= pages.length * 0.45 || line.startOffset >= document.extractedText.length * 0.65)) bibliography = true;
      if ((smallPrint || (index >= items.length / 2 && /https?:\/\/|\b(?:doi|ibid|supra)\b/i.test(value))) && /^\d{1,3}[.)]?\s+/.test(value)) inNote = true;
      // Small print is evidence of a separate lane, not proof of bibliography.
      if (inNote && !smallPrint && hints.length && newParagraph && !/^\d{1,3}[.)]?\s+/.test(value)) inNote = false;
      const lane: PassageKind = repeated ? "layout" : bibliography ? "bibliography" : (inNote || smallPrint) ? "note"
        : /^\s*\d{1,3}[.)]?\s+/.test(line.text) ? "ambiguous" : "body";
      const prior = blocks.at(-1), last = prior?.parts.at(-1);
      const gap = last ? document.extractedText.slice(last.endOffset, line.startOffset) : "";
      const pageContinuation = last && last.page !== line.page && !/[.!?:;][”’"')\]]*$/.test(last.text.trim()) && /^\s*\p{Ll}/u.test(line.text);
      const sameParagraph = !newParagraph && last && last.page === line.page && /^\s*$/.test(gap) && !/\n\s*\n/.test(gap)
        && !( /^\s{2,}\S/u.test(line.text) && /[.!?][”’"')\]]*$/.test(last.text.trim()));
      if (prior && prior.lane === lane && (sameParagraph || pageContinuation) && !heading && !((inNote || smallPrint) && /^\d{1,3}[.)]?\s+/.test(value))) prior.parts.push(line);
      else blocks.push({ parts: [line], lane, confidence: lane === "ambiguous" ? "low" : "high",
        reason: repeated ? "repeated-page-edge" : bibliography ? "late-bibliography-heading" : inNote ? "detached-numbered-note" : lane === "ambiguous" ? "numbered-text" : "text-boundary" });
    });
  });
  return chunkPreparedBlocks(document, blocks);
}

function chunkPreparedBlocks(document: SearchDocument, blocks: PreparedBlock[]) {
  const chunks: PreparedChunk[] = [];
  blocks.forEach((block, paragraphIndex) => {
    const blockText = block.parts.map(part => part.text).join(" ");
    if (block.lane === "note" && (/\b(?:ibid|supra)\b|https?:\/\/|\bdoi\b/i.test(blockText)
      || /[“"].{5,200}[”"].{0,180}\b(?:19|20)\d{2}\b/u.test(blockText)
      || /\([^)]*\b(?:19|20)\d{2}\b[^)]*\)\s*(?:at|p{1,2}\.)/u.test(blockText))) {
      block.lane = "bibliography"; block.reason = "bibliographic-note";
    }
    const reading: ReadingDocument = { text: "", map: [], excluded: [] };
    for (const part of block.parts) {
      const prior = reading.map.at(-1);
      if (prior) reading.text += prior.page === part.page && /^\s*$/.test(document.extractedText.slice(prior.endOffset, part.startOffset))
        ? document.extractedText.slice(prior.endOffset, part.startOffset) : " ";
      const readingStart = reading.text.length;
      reading.text += part.text;
      reading.map.push({ ...part, readingStart, readingEnd: reading.text.length });
    }
    let current: PreparedChunk | undefined;
    let pendingStart: number | undefined;
    for (const segment of new Intl.Segmenter("en", { granularity: "sentence" }).segment(reading.text)) {
      const segmentStart = pendingStart ?? segment.index;
      const segmentEnd = segment.index + segment.segment.length;
      const value = reading.text.slice(segmentStart, segmentEnd);
      if (segmentEnd < reading.text.length && (!/[.!?。！？…][\p{Pe}\p{Pf}“”‘’"'»]*$/u.test(value.trimEnd())
        || /(?:\b(?:Dr|Mr|Mrs|Prof|Fig|pp|vs)|\b[A-Z])\.\s*$/u.test(value))) {
        pendingStart = segmentStart; continue;
      }
      pendingStart = undefined;
      const start = segmentStart + value.length - value.trimStart().length;
      const end = segmentEnd - (value.length - value.trimEnd().length);
      const sentenceParts = sourceParts(reading, start, end);
      // Oversized individual sentences are split only into derived Unicode-safe ranges.
      const pieces: SourcePart[][] = [];
      let pending: SourcePart[] = [], bytes = 0;
      for (const part of sentenceParts) {
        let from = 0, offset = 0;
        for (const char of part.text) {
          const size = Buffer.byteLength(char, "utf8");
          if (bytes + size + 1 > chunkBytes) {
            if (offset > from) pending.push({ ...part, startOffset: part.startOffset + from, endOffset: part.startOffset + offset, text: part.text.slice(from, offset) });
            pieces.push(pending); pending = []; bytes = 0; from = offset;
          }
          bytes += size; offset += char.length;
        }
        if (offset > from) pending.push({ ...part, startOffset: part.startOffset + from, endOffset: part.startOffset + offset, text: part.text.slice(from, offset) });
        bytes++;
      }
      if (pending.length) pieces.push(pending);
      for (const parts of pieces) {
        const text = parts.map(part => part.text).join(" ");
        // Bound inferred paragraphs to small, complete sentence groups. Explicit boundaries stay separate.
        if (!current || Buffer.byteLength(current.text + " " + text, "utf8") > chunkBytes || (current.sentences.length >= 3 && /\p{L}/u.test(text))) {
          current = { ...block, id: chunks.length + 1, paragraph: paragraphIndex + 1, text: "", parts: [], sentences: [] };
          chunks.push(current);
        }
        current.sentences.push(parts); current.parts.push(...parts);
        current.text = current.parts.map((part, i, parts) => {
          const prior = parts[i - 1];
          const gap = prior && prior.page === part.page ? document.extractedText.slice(prior.endOffset, part.startOffset) : " ";
          return (i ? (/^\s*$/.test(gap) ? gap : " ") : "") + part.text;
        }).join("").replace(/(\p{L})[\t ]*-[\t ]*\r?\n[\t ]*(\p{Ll})/gu, "$1$2").replace(/\s+/gu, " ").trim();
      }
    }
  });
  return chunks;
}
