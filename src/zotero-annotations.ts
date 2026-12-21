import type { Page } from './api';
import type { PdfSegment, PdfSelection, CanonicalSelection } from './zotero-reader-bridge';

// Every normalized UTF-16 code unit retains its original start/end. Never persist
// normalized offsets or search globally across pages.
export function normalizedMap(text: string) {
  let value = '', offset = 0;
  const starts: number[] = [], ends: number[] = [];
  for (const char of text) {
    const normalized = char.normalize('NFKC').replace(/[\s\u00ad\u200b-]/gu, '');
    for (let i = 0; i < normalized.length; i++) { starts.push(offset); ends.push(offset + char.length); }
    value += normalized; offset += char.length;
  }
  return { value, starts, ends };
}
function uniqueMatch(haystack: string, needle: string) {
  if (!needle) throw Error('La selección no contiene texto que se pueda guardar.');
  const index = haystack.indexOf(needle);
  if (index < 0 || haystack.indexOf(needle, index + 1) >= 0) throw Error('No se puede localizar esta selección de forma inequívoca. Selecciona un pasaje más amplio o usa la vista de texto.');
  return index;
}
// Match surrounding text as well as the word: short entity names often occur
// several times on a page whose extracted text differs from PDF.js.
function contextualMatch(target: string, source: string, start: number, length: number) {
  const needle = source.slice(start, start + length);
  if (!needle) return uniqueMatch(target, needle);
  const first = target.indexOf(needle);
  if (first < 0 || target.indexOf(needle, first + 1) < 0) return uniqueMatch(target, needle);
  for (const radius of [16, 32, 64, 128]) {
    const left = Math.max(0, start - radius), right = Math.min(source.length, start + length + radius);
    const candidates = new Set<number>();
    for (const [from, to] of [[left, right], [left, start + length], [start, right]]) {
      const context = source.slice(from, to);
      const index = target.indexOf(context);
      if (index >= 0 && target.indexOf(context, index + 1) < 0) candidates.add(index + start - from);
    }
    if (candidates.size === 1) return [...candidates][0];
    if (candidates.size > 1) break;
  }
  return uniqueMatch(target, needle);
}
function preserveBoundaryText(source: string, map: ReturnType<typeof normalizedMap>, index: number, length: number, start: number, end: number, target: string, targetStart: number, targetEnd: number) {
  const prefix = source.slice(start, map.starts[index]), suffix = source.slice(map.ends[index + length - 1], end);
  if (prefix && target.slice(Math.max(0, targetStart - prefix.length), targetStart) === prefix) targetStart -= prefix.length;
  if (suffix && target.slice(targetEnd, targetEnd + suffix.length) === suffix) targetEnd += suffix.length;
  return { start: targetStart, end: targetEnd };
}
function segmentOffsets(segment: PdfSegment, page: Page) {
  if (!Number.isInteger(segment.start) || !Number.isInteger(segment.end) || segment.start < 0 || segment.end <= segment.start || segment.end > segment.chars.length) throw Error('Selección PDF no válida.');
  const raw = segment.chars.join(''), start = segment.chars.slice(0, segment.start).join('').length;
  const end = start + segment.chars.slice(segment.start, segment.end).join('').length;
  const engine = normalizedMap(raw), canonical = normalizedMap(page.text);
  const selected = normalizedMap(raw.slice(start, end)).value;
  if (!selected) throw Error('La selección no contiene texto extraíble.');
  const engineIndex = engine.starts.findIndex(offset => offset >= start);
  const index = engine.value === canonical.value ? engineIndex : contextualMatch(canonical.value, engine.value, engineIndex, selected.length);
  if (index < 0 || canonical.value.slice(index, index + selected.length) !== selected) throw Error('La selección PDF no coincide con el texto guardado.');
  // Do not split compatibility ligatures or surrogate pairs.
  if ((index > 0 && canonical.starts[index] === canonical.starts[index - 1]) || (index + selected.length < canonical.starts.length && canonical.ends[index + selected.length - 1] === canonical.ends[index + selected.length])) throw Error('Selecciona el carácter completo.');
  const mapped = preserveBoundaryText(raw, engine, engineIndex, selected.length, start, end, page.text, canonical.starts[index], canonical.ends[index + selected.length - 1]);
  return { start: page.startOffset + mapped.start, end: page.startOffset + mapped.end };
}
export function canonicalSelection(selection: PdfSelection, pages: Page[]): CanonicalSelection {
  const segments = selection.segments;
  if (!Array.isArray(segments) || !segments.length || segments.length > 2) throw Error('Selecciona texto de una página o de dos páginas consecutivas.');
  const offsets = segments.map((segment, i) => {
    if (i && segment.pageIndex !== segments[i - 1].pageIndex + 1) throw Error('La selección debe ser continua.');
    const page = pages.find(p => p.page === segment.pageIndex + 1);
    if (!page) throw Error('No hay texto canónico para esta página.');
    return segmentOffsets(segment, page);
  });
  const startOffset = offsets[0].start, endOffset = offsets.at(-1)!.end;
  if (offsets.length === 2) {
    const first = pages.find(p => p.page === segments[0].pageIndex + 1)!, second = pages.find(p => p.page === segments[1].pageIndex + 1)!;
    if (first.text.slice(offsets[0].end - first.startOffset).trim() || second.text.slice(0, offsets[1].start - second.startOffset).trim()) throw Error('La selección entre páginas no es continua en el texto guardado.');
  }
  // Importer currently separates pages with exactly two newlines. Preserve their
  // saved offsets rather than re-extracting or compacting text.
  const selectedText = pages.filter(p => p.startOffset < endOffset && p.startOffset + p.text.length > startOffset)
    .map(p => p.text.slice(Math.max(0, startOffset - p.startOffset), Math.min(p.text.length, endOffset - p.startOffset))).join('\n\n');
  if (!selectedText.trim() || endOffset - startOffset !== selectedText.length || selectedText.length > 20000) throw Error('La selección no se puede guardar con los offsets actuales.');
  return { selectedText, startOffset, endOffset, page: segments[0].pageIndex + 1 };
}
export function engineRange(page: Page, chars: string[], startOffset: number, endOffset: number): PdfSegment {
  const canonical = normalizedMap(page.text), raw = chars.join(''), engine = normalizedMap(raw);
  const localStart = Math.max(0, startOffset - page.startOffset), localEnd = Math.min(page.text.length, endOffset - page.startOffset);
  const needle = normalizedMap(page.text.slice(localStart, localEnd)).value;
  const canonicalIndex = canonical.starts.findIndex(s => s >= localStart);
  const index = canonical.value === engine.value ? canonicalIndex : contextualMatch(engine.value, canonical.value, canonicalIndex, needle.length);
  if (index < 0 || engine.value.slice(index, index + needle.length) !== needle) throw Error('No se pudo recuperar el ancla PDF.');
  const mapped = preserveBoundaryText(page.text, canonical, canonicalIndex, needle.length, localStart, localEnd, raw, engine.starts[index], engine.ends[index + needle.length - 1]);
  const utfStart = mapped.start, utfEnd = mapped.end;
  let offset = 0, start = -1, end = -1;
  chars.forEach((char, i) => { if (offset === utfStart) start = i; offset += char.length; if (offset === utfEnd) end = i + 1; });
  if (start < 0 || end <= start) throw Error('No se pudo recuperar el carácter completo.');
  return { pageIndex: page.page - 1, chars, start, end };
}
