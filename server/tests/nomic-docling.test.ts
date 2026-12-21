import { describe, it, expect } from "vitest";
import { mapDoclingLayout, type DoclingResult } from "../services/nomic-docling.js";
import { prepareNomicDocument } from "../services/nomic-preparation.js";
import type { LayoutHint } from "../services/nomic-layout.js";
import { document } from "./research-fixtures.js";
const result = (texts: DoclingResult["document"]["texts"]): DoclingResult => ({ status: "success", elapsedMs: 1, document: { texts, pages: { "1": { size: { width: 200, height: 300 } } } } });
describe("Docling structure mapped onto canonical PDF ranges", () => {
  it("maps top/bottom coordinate origins, excludes furniture, and preserves every unassigned item", () => {
    const d = document("HEADER\nAn explanation.\nUnassigned content.");
    const hints: LayoutHint[] = [
      { startOffset: 0, endOffset: 6, page: 1, x: 10, y: 10, width: 80, height: 10, paragraphStart: false, smallPrint: false },
      { startOffset: 7, endOffset: 22, page: 1, x: 10, y: 50, width: 100, height: 10, paragraphStart: false, smallPrint: false },
      { startOffset: 23, endOffset: d.extractedText.length, page: 1, x: 10, y: 200, width: 100, height: 10, paragraphStart: false, smallPrint: false },
    ];
    const mapped = mapDoclingLayout(hints, result([
      { self_ref: "header", label: "page_header", prov: [{ page_no: 1, bbox: { l: 0, r: 150, t: 0, b: 25, coord_origin: "TOPLEFT" } }] },
      { self_ref: "body", label: "text", prov: [{ page_no: 1, bbox: { l: 0, r: 150, t: 260, b: 230, coord_origin: "BOTTOMLEFT" } }] },
    ]));
    expect(mapped[0].kind).toBe("layout"); expect(mapped[1].kind).toBe("body"); expect(mapped[2].kind).toBe("ambiguous");
    const chunks = prepareNomicDocument(d, mapped);
    expect(chunks.some(chunk => chunk.lane === "ambiguous" && chunk.text === "Unassigned content.")).toBe(true);
    for (const part of chunks.flatMap(chunk => chunk.parts)) expect(d.extractedText.slice(part.startOffset, part.endOffset)).toBe(part.text);
  });
  it("retains separate source parts when a block skips a footnote and never embeds that skipped text", () => {
    const d = document("First sentence.\nA bibliography.\nAnother sentence.");
    const second = d.extractedText.indexOf("Another sentence.");
    const chunks = prepareNomicDocument(d, [
      { startOffset: 0, endOffset: 15, page: 1, blockId: "body", blockOrder: 0, kind: "body", paragraphStart: false, smallPrint: false },
      { startOffset: second, endOffset: d.extractedText.length, page: 1, blockId: "body", blockOrder: 0, kind: "body", paragraphStart: false, smallPrint: false },
      { startOffset: 16, endOffset: second - 1, page: 1, blockId: "references", blockOrder: 1, kind: "bibliography", paragraphStart: false, smallPrint: false },
    ]);
    expect(chunks[0].text).toBe("First sentence. Another sentence.");
    expect(chunks[0].parts).toHaveLength(2);
    expect(chunks[1].lane).toBe("bibliography");
  });
  it("rejects partial conversions instead of treating them as fully indexed documents", () => {
    expect(() => mapDoclingLayout([], { ...result([]), status: "partial_success" })).toThrow("no terminó");
  });
});
