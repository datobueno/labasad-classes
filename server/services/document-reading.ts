/** A derived reading order; canonical text and annotation offsets never change. */
export type SourcePart = { page: number; startOffset: number; endOffset: number; text: string };
export type ReadingMap = SourcePart & { readingStart: number; readingEnd: number };
export type ReadingDocument = { text: string; map: ReadingMap[]; excluded: (SourcePart & { kind: "layout" | "note" })[] };
type Page = { page: number; startOffset: number; text: string };

export function documentReading(text: string, pages: Page[] = []): ReadingDocument {
  const source = pages.length ? pages : [{ page: 1, startOffset: 0, text }];
  const lines = source.map(page => [...page.text.matchAll(/[^\r\n]*(?:\r?\n|$)/g)].filter(match => match[0].length > 0).map(match => ({
    page: page.page, startOffset: page.startOffset + match.index!,
    endOffset: page.startOffset + match.index! + match[0].length, text: match[0],
  })));
  const normalize = (value: string) => value.trim().replace(/\s+/g, " ");
  const occurrences = new Map<string, Set<number>>();
  lines.forEach((items, page) => {
    for (const line of [...items.slice(0, 2), ...items.slice(-2)]) {
      const value = normalize(line.text);
      if (value.length < 3 || value.length > 140 || /[.!?]$/.test(value)) continue;
      const found = occurrences.get(value) ?? new Set<number>(); found.add(page); occurrences.set(value, found);
    }
  });
  const pageNumberOffsets = new Map<number, Set<number>>();
  lines.forEach((items, pageIndex) => {
    for (const line of [...items.slice(0, 2), ...items.slice(-2)]) {
      const match = /^(?:page\s+)?(\d{1,4})$/i.exec(normalize(line.text));
      if (!match) continue;
      const offset = Number(match[1]) - pageIndex;
      const found = pageNumberOffsets.get(offset) ?? new Set<number>(); found.add(pageIndex); pageNumberOffsets.set(offset, found);
    }
  });
  let reading = "";
  const map: ReadingMap[] = [], excluded: (SourcePart & { kind: "layout" | "note" })[] = [];
  lines.forEach((items, pageIndex) => {
    let inNote = false;
    items.forEach((line, index) => {
      if (text.slice(line.startOffset, line.endOffset) !== line.text) throw Error("Page text does not match canonical offsets");
      const value = normalize(line.text), edge = index < 2 || index >= items.length - 2;
      const repeated = edge && (occurrences.get(value)?.size ?? 0) >= 3;
      const number = /^(?:page\s+)?(\d{1,4})$/i.exec(value);
      const pageNumber = edge && !!number && (pageNumberOffsets.get(Number(number[1]) - pageIndex)?.size ?? 0) >= 3;
      // Only unmistakable detached bibliographic notes near the foot of a page.
      // Ambiguous numbered body text is retained for the model to assess.
      if (index >= items.length / 2 && /^\d{1,3}[.)]?\s+/.test(value)
        && /https?:\/\/|doi\b|\b(?:ibid|supra)\b/i.test(value)) inNote = true;
      if (repeated || pageNumber || inNote) { excluded.push({ ...line, kind: repeated || pageNumber ? "layout" : "note" }); return; }
      const readingStart = reading.length;
      reading += line.text;
      map.push({ ...line, readingStart, readingEnd: reading.length });
    });
    // Page boundaries are layout, not sentence boundaries. A complete preceding
    // sentence still splits naturally through Intl.Segmenter.
    if (pageIndex < lines.length - 1) reading += " ";
  });
  return { text: reading, map, excluded };
}

export function sourceParts(reading: ReadingDocument, start: number, end: number): SourcePart[] {
  const parts: SourcePart[] = [];
  for (const item of reading.map) {
    const from = Math.max(start, item.readingStart), to = Math.min(end, item.readingEnd);
    if (from >= to) continue;
    const startOffset = item.startOffset + from - item.readingStart;
    const endOffset = item.startOffset + to - item.readingStart;
    const text = item.text.slice(from - item.readingStart, to - item.readingStart);
    const prior = parts.at(-1);
    if (prior && prior.page === item.page && prior.endOffset === startOffset) { prior.endOffset = endOffset; prior.text += text; }
    else parts.push({ page: item.page, startOffset, endOffset, text });
  }
  return parts;
}
