import { randomUUID } from "node:crypto";
import { vi } from "vitest";
import type { Provider } from "../services/providers.js";
import { buildResearchContext } from "../services/research-context.js";
import { researchLimits } from "../services/research-limits.js";

export const limits = () => researchLimits({});
export const usage = () => ({ inputTokens: 0, outputTokens: 0, searchCalls: 0, scrapeCalls: 0 });
export function document(text = "Solar energy and battery storage.") {
  return { id: randomUUID(), position: 0, title: "Energy research", authors: "Public author", folderId: null,
    filePath: "test.txt", mimeType: "text/plain", extractedText: text, pages: [{ page: 1, startOffset: 0, text }],
    extractionStatus: "ready", size: text.length, createdAt: "2026-01-01", updatedAt: "2026-01-01" };
}
export const context = (text?: string) => buildResearchContext(document(text), {
  question: "What evidence supports this?", selectedText: "", allowWeb: true,
}, [], [], limits());
export function sentenceSelection(start: number, end = start) {
  return { startSentenceId: start, endSentenceId: end, groupId: start, groupSize: 1,
    relation: "direct" as const, role: "explanation" as const, needsBefore: false, needsAfter: false };
}
export function fakeProvider(): Provider & { json: ReturnType<typeof vi.fn>; search: ReturnType<typeof vi.fn>; scrape: ReturnType<typeof vi.fn> } {
  return {
    mock: false,
    json: vi.fn(async (_system, data, consumption, signal) => {
      signal.throwIfAborted();
      consumption.inputTokens += 100;
      consumption.outputTokens += 25;
      if (Array.isArray(data.sentences)) return { extracts: data.sentences.slice(0, 1).map((passage: { id: number }) => sentenceSelection(passage.id)) };
      if (!data.evidence) return { intent: "Compare battery evidence", queries: ["solar battery evidence"] };
      return { answer: data.evidence.length ? "El documento coincide con la evidencia externa [1]." : "No hay evidencia externa suficiente.", citations: data.evidence.length ? [1] : [],
        sourceExplanations:data.evidence.map((item:{number:number})=>({number:item.number,explanation:"Esta fuente explica cómo el almacenamiento apoya la energía solar."})),
      };
    }),
    search: vi.fn(async (_query, consumption, signal) => {
      signal.throwIfAborted();
      consumption.searchCalls++;
      return [{ url: "https://example.com/study", title: "Battery study", description: "Public battery evidence" }];
    }),
    scrape: vi.fn(async (hit, consumption, signal) => {
      signal.throwIfAborted();
      consumption.scrapeCalls++;
      return { ...hit, excerpt: "Solar battery storage supported by public evidence." };
    }),
  };
}
