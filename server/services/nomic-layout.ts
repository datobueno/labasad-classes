import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { SearchDocument } from "./document-search.js";
export type LayoutHint = { startOffset: number; endOffset: number; paragraphStart: boolean; smallPrint: boolean;
  page?: number; x?: number; y?: number; width?: number; height?: number;
  blockId?: string; blockOrder?: number; kind?: import("./nomic-preparation.js").PassageKind };
/** Layout is advisory and accepted only when PDF.js reproduces the stored page exactly. */
export async function nomicLayout(document: SearchDocument, buffer: Uint8Array, signal?: AbortSignal): Promise<LayoutHint[]> {
  const task = getDocument({ data: new Uint8Array(buffer), isEvalSupported: false, useSystemFonts: true, disableFontFace: true });
  try {
    const pdf = await task.promise, hints: LayoutHint[] = [];
    if (pdf.numPages !== document.pages.length) return [];
    for (const original of document.pages) {
      signal?.throwIfAborted();
      const page = await pdf.getPage(original.page);
      if (page.rotate !== 0) return []; // Reject unsupported geometry rather than attach labels to the wrong text.
      const content = await page.getTextContent();
      const items = content.items.filter(item => "str" in item);
      const raw = items.map(item => item.str + (item.hasEOL ? "\n" : " ")).join("");
      if (raw.trim() !== original.text) return [];
      const leading = raw.length - raw.trimStart().length;
      let offset = 0;
      for (const item of items) {
        const size = Math.hypot(item.transform[2], item.transform[3]);
        const startOffset = original.startOffset + Math.max(0, offset - leading);
        const endOffset = Math.min(original.startOffset + original.text.length, original.startOffset + offset - leading + item.str.length);
        const y = item.transform[5], x = item.transform[4];
        if (item.str.trim() && endOffset > startOffset) hints.push({ startOffset, endOffset,
          page: original.page, x: x - page.view[0], y: page.view[3] - y - size, width: item.width, height: size,
          paragraphStart: false, smallPrint: false });
        offset += item.str.length + 1;
      }
      page.cleanup();
    }
    return hints;
  } finally { await task.destroy(); }
}
