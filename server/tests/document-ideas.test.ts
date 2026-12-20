import { describe, expect, it, vi } from "vitest";
import { documentReading } from "../services/document-reading.js";
import { documentSentences } from "../services/document-sentences.js";
import { locatePassages } from "../services/document-search.js";
import { initialProgress, ResearchTracker, withResearch } from "../services/research-progress.js";
import { ApiError } from "../middleware/errors.js";
import { context, document, fakeProvider, limits, usage } from "./research-fixtures.js";

const signal = () => new AbortController().signal;
const range = (start: number, end = start, extra = {}) => ({ startSentenceId: start, endSentenceId: end,
  groupId: start, groupSize: 1, relation: "direct" as const, role: "explanation" as const, needsBefore: false, needsAfter: false, ...extra });
function paged(texts: string[]) {
  const d = document(texts.join("\n\n"));
  let offset = 0;
  d.pages = texts.map((text, index) => { const page = { page: index + 1, startOffset: offset, text }; offset += text.length + 2; return page; });
  return d;
}

describe("complete documentary ideas", () => {
  it("continues a sentence across pages and retrieves each part from its original location", async () => {
    const d = paged(["Learning discovers patterns in", "unlabelled data. A separate idea."]);
    const sentences = documentSentences(d.extractedText, d.pages);
    expect(sentences[0].text.replace(/\s+/g, " ")).toBe("Learning discovers patterns in unlabelled data.");
    expect(sentences[0].parts.map(part => part.page)).toEqual([1, 2]);
    const p = fakeProvider(), tracker = new ResearchTracker(initialProgress(10000), async () => {});
    p.json.mockResolvedValue({ extracts: [range(1)] });
    try {
      await withResearch(tracker, () => locatePassages(p, d, context(), usage(), signal(), limits()));
      const card = tracker.snapshot().documentReview!.passages[0];
      expect(card.parts!.map(part => part.page)).toEqual([1, 2]);
      for (const part of card.parts!) expect(part.text).toBe(d.extractedText.slice(part.startOffset, part.endOffset));
      expect(card.location).toContain("Páginas 1, 2");
      expect(card.excerpt).toContain("[…]");
    } finally { await tracker.stop("completed"); }
  });

  it("separates detached notes and repeated page furniture without losing note evidence", () => {
    const d = paged([
      "JOURNAL HEADER\nLearning discovers\n1 See https://example.test/footnote\n1",
      "JOURNAL HEADER\npatterns in unlabelled data.\nAnother body assertion.\n2",
      "JOURNAL HEADER\nA final body assertion.\n3",
    ]);
    const reading = documentReading(d.extractedText, d.pages);
    expect(reading.text).not.toContain("JOURNAL HEADER");
    expect(reading.text).not.toContain("https://");
    const sentences = documentSentences(d.extractedText, d.pages);
    expect(sentences[0].lane).toBe("body");
    expect(sentences[0].text.replace(/\s+/g, " ")).toBe("Learning discovers patterns in unlabelled data.");
    expect(sentences.some(sentence => sentence.lane === "note" && sentence.text.includes("https://"))).toBe(true);
    for (const part of sentences.flatMap(sentence => sentence.parts)) expect(part.text).toBe(d.extractedText.slice(part.startOffset, part.endOffset));
  });

  it("retains ambiguous numbered body text for semantic assessment", () => {
    const text = "Opening.\n1. Learning discovers patterns.\n2. Training requires examples.";
    expect(documentReading(text).text).toBe(text);
  });

  it("publishes a dependent introduction atomically with both compared approaches", async () => {
    const d = document("There are two approaches. Supervised learning uses labels. Unsupervised learning discovers patterns.");
    const selections = [range(1, 1, { groupSize: 3, role: "introduction" }),
      range(2, 2, { groupId: 1, groupSize: 3, relation: "comparative" }), range(3, 3, { groupId: 1, groupSize: 3 })];
    const sizes: number[] = [];
    const tracker = new ResearchTracker(initialProgress(10000), async value => { sizes.push(value.documentReview?.passages.length ?? 0); });
    const p = fakeProvider();
    p.json.mockImplementation(async (_prompt, _data, _usage, _signal, _schema, onContent) => {
      await onContent('{"extracts":[' + JSON.stringify(selections[0]) + ',');
      expect(tracker.snapshot().documentReview!.passages).toHaveLength(0);
      await onContent(JSON.stringify(selections[1]) + ',');
      expect(tracker.snapshot().documentReview!.passages).toHaveLength(0);
      await onContent(JSON.stringify(selections[2]) + ']}');
      expect(tracker.snapshot().documentReview!.passages).toHaveLength(3);
      return { extracts: selections };
    });
    try {
      await withResearch(tracker, () => locatePassages(p, d, context(), usage(), signal(), limits()));
      const cards = tracker.snapshot().documentReview!.passages;
      expect(new Set(cards.map(card => card.groupId)).size).toBe(1);
      expect(cards[1].relation).toBe("comparative");
      expect(sizes).not.toContain(1); expect(sizes).not.toContain(2);
    } finally { await tracker.stop("completed"); }
  });

  it("retrieves adjacent context for an isolated classification and adds the comparative explanation", async () => {
    const d = document("There are two approaches. Supervised learning uses labels. Unsupervised learning discovers patterns. It needs no labels. Copyright is another topic.");
    const p = fakeProvider(), tracker = new ResearchTracker(initialProgress(10000), async () => {});
    p.json.mockResolvedValueOnce({ extracts: [range(1, 1, { role: "introduction" })] })
      .mockResolvedValueOnce({ extracts: [range(1, 1, { groupSize: 3, role: "introduction" }),
        range(2, 2, { groupId: 1, groupSize: 3, relation: "comparative" }), range(3, 4, { groupId: 1, groupSize: 3 })] });
    try {
      const result = await withResearch(tracker, () => locatePassages(p, d, context(), usage(), signal(), limits()));
      expect(p.json).toHaveBeenCalledTimes(2);
      expect(p.json.mock.calls[1][1].continuationOf).toHaveLength(1);
      expect(result.answer).not.toContain("Copyright is");
      expect(tracker.snapshot().documentReview!.passages).toHaveLength(3);
      expect(tracker.snapshot().documentReview!.pendingIdeas).toEqual([]);
    } finally { await tracker.stop("completed"); }
  });

  it("keeps a premise and its necessary conclusion together across pages", async () => {
    const d = paged(["Introduction. The measurements contain no creative choices.", "Therefore the claimed protection does not follow. Another topic."]);
    const p = fakeProvider(), tracker = new ResearchTracker(initialProgress(10000), async () => {});
    p.json.mockResolvedValueOnce({ extracts: [range(2, 2, { needsAfter: true })] })
      .mockResolvedValueOnce({ extracts: [range(2, 3)] });
    try {
      await withResearch(tracker, () => locatePassages(p, d, context(), usage(), signal(), limits()));
      const cards = tracker.snapshot().documentReview!.passages;
      expect(cards).toHaveLength(1);
      expect(cards[0].parts!.map(part => part.page)).toEqual([1, 2]);
      expect(cards[0].excerpt).toContain("Therefore");
      expect(cards[0].excerpt).not.toContain("Another topic");
    } finally { await tracker.stop("completed"); }
  });

  it("withholds incomplete ideas and records their checkpoint while preserving autonomous cards", async () => {
    const d = document("A complete explanation. There are two approaches.");
    const p = fakeProvider(), tracker = new ResearchTracker(initialProgress(10000), async () => {});
    p.json.mockResolvedValue({ extracts: [range(1), range(2, 2, { role: "introduction", needsAfter: true })] });
    await expect(withResearch(tracker, () => locatePassages(p, d, context(), usage(), signal(), limits())))
      .rejects.toMatchObject({ code: "INCOMPLETE_DOCUMENT_IDEA" });
    const stopped = await tracker.stop("failed");
    expect(stopped.documentReview!.passages.map(card => card.excerpt)).toEqual(["A complete explanation."]);
    expect(stopped.documentReview!.pendingIdeas).toHaveLength(1);
    expect(stopped.documentReview!.blocks![0]).toMatchObject({ state: "pending", selectionComplete: true });
    expect(stopped.completedBatches).toBe(0);
  });

  it("rejects an incomplete declared group before publishing its introduction", async () => {
    const p = fakeProvider(), tracker = new ResearchTracker(initialProgress(10000), async () => {});
    p.json.mockResolvedValue({ extracts: [range(1, 1, { groupSize: 2, role: "introduction" })] });
    try {
      await expect(withResearch(tracker, () => locatePassages(p, document("Two approaches. First approach."), context(), usage(), signal(), limits())))
        .rejects.toMatchObject({ code: "INVALID_DOCUMENT_QUOTE" });
      expect(tracker.snapshot().documentReview!.passages).toHaveLength(0);
    } finally { await tracker.stop("failed"); }
  });

  it("resumes the actual missing blocks after out-of-order completion, keeping confirmed cards", async () => {
    const d = document(Array.from({ length: 3 }, (_, i) => `Block ${i}: ` + "context ".repeat(250) + ".").join("\n\n"));
    const p = fakeProvider(), tracker = new ResearchTracker(initialProgress(10000), async () => {});
    let fail!: () => void;
    p.json.mockImplementation(async (_prompt, data) => {
      const id = data.sentences[0].id;
      if (id === 1) await new Promise<void>((_resolve, reject) => { fail = () => reject(new ApiError(502, "PROVIDER_ERROR", "Interrupted")); });
      return { extracts: [range(id)] };
    });
    const first = withResearch(tracker, () => locatePassages(p, d, context(), usage(), signal(), limits()));
    const rejected = expect(first).rejects.toMatchObject({ code: "PROVIDER_ERROR" });
    await vi.waitFor(() => expect(tracker.snapshot().completedBatches).toBe(2)); fail(); await rejected;
    const checkpoint = (await tracker.stop("failed")).documentReview!;
    expect(checkpoint.blocks!.map(block => block.state)).toEqual(["pending", "completed", "completed"]);
    const next = new ResearchTracker(initialProgress(10000), async () => {}, undefined, { researchId: "previous", review: checkpoint });
    const nextProvider = fakeProvider();
    nextProvider.json.mockImplementation(async (_prompt, data) => ({ extracts: [range(data.sentences[0].id)] }));
    try {
      await withResearch(next, () => locatePassages(nextProvider, d, context(), usage(), signal(), limits()));
      expect(nextProvider.json).toHaveBeenCalledTimes(1);
      expect(nextProvider.json.mock.calls[0][1].sentences[0].id).toBe(1);
      expect(next.snapshot().documentReview!.passages).toHaveLength(3);
      expect(next.snapshot().documentReview!.passages.slice(0, 2)).toEqual(checkpoint.passages);
      expect(next.snapshot().completedBatches).toBe(3);
      expect(next.snapshot().reviewedPassages).toBe(3);
      expect(next.snapshot().documentReview!.resumedFrom).toBe("previous");
    } finally { await next.stop("completed"); }
  });

  it("resumes pending contextual completion without repeating a validated block selection", async () => {
    const d = document("There are two approaches. The first uses labels. The second discovers patterns.");
    const p = fakeProvider(), tracker = new ResearchTracker(initialProgress(10000), async () => {});
    p.json.mockResolvedValueOnce({ extracts: [range(1, 1, { role: "introduction", needsAfter: true })] })
      .mockRejectedValueOnce(new ApiError(502, "PROVIDER_ERROR", "Stopped during expansion"));
    await expect(withResearch(tracker, () => locatePassages(p, d, context(), usage(), signal(), limits()))).rejects.toThrow();
    const checkpoint = (await tracker.stop("failed")).documentReview!;
    expect(checkpoint.blocks![0].selectionComplete).toBe(true);
    const next = new ResearchTracker(initialProgress(10000), async () => {}, undefined, { researchId: "previous", review: checkpoint });
    const nextProvider = fakeProvider(); nextProvider.json.mockResolvedValue({ extracts: [range(1, 3)] });
    try {
      await withResearch(next, () => locatePassages(nextProvider, d, context(), usage(), signal(), limits()));
      expect(nextProvider.json).toHaveBeenCalledTimes(1);
      expect(nextProvider.json.mock.calls[0][1].continuationOf).toBeDefined();
      expect(next.snapshot().documentReview!.passages).toHaveLength(1);
      expect(next.snapshot().documentReview!.pendingIdeas).toEqual([]);
    } finally { await next.stop("completed"); }
  });

  it("adds related-group metadata to an already visible citation without duplicating or moving it", async () => {
    const d = document(Array.from({ length: 4 }, (_, i) => `Statement ${i}: ` + "context ".repeat(180) + ".").join("\n\n"));
    const p = fakeProvider(), tracker = new ResearchTracker(initialProgress(10000), async () => {});
    p.documentConcurrency = 1;
    p.json.mockImplementation(async (_prompt, data) => {
      const first = data.sentences[0].id;
      if (first === 1) return { extracts: [range(1, 1, { groupSize: 2, role: "introduction" }), range(2, 2, { groupId: 1, groupSize: 2 })] };
      if (first === 2) return { extracts: [range(2, 2, { groupId: 3, groupSize: 2 }), range(3, 3, { groupId: 3, groupSize: 2, role: "introduction" })] };
      return { extracts: [] };
    });
    try {
      await withResearch(tracker, () => locatePassages(p, d, context(), usage(), signal(), limits()));
      const cards = tracker.snapshot().documentReview!.passages;
      expect(cards).toHaveLength(3);
      expect(cards.map(card => card.passageId)).toEqual([1, 2, 3]);
      expect(cards[1].groupIds).toHaveLength(2);
      expect(cards[1].groupIds).toContain(cards[0].groupId);
      expect(cards[1].groupIds).toContain(cards[2].groupId);
    } finally { await tracker.stop("completed"); }
  });

  it("reconstructs cached multipart citations from their original parts, excluding page furniture", async () => {
    const d = paged(["JOURNAL HEADER\nLearning discovers", "JOURNAL HEADER\npatterns in data.", "JOURNAL HEADER\nAnother idea."]);
    const p = fakeProvider(), tracker = new ResearchTracker(initialProgress(10000), async () => {});
    p.json.mockResolvedValue({ extracts: [range(1)] });
    await withResearch(tracker, () => locatePassages(p, d, context(), usage(), signal(), limits()));
    const cached = (await tracker.stop("completed")).documentReview!;
    expect(cached.passages[0].parts).toHaveLength(2);
    expect(cached.passages[0].excerpt).not.toContain("JOURNAL");
    const replay = new ResearchTracker(initialProgress(10000), async () => {}, async key => key === cached.key
      ? { ...cached, passages: cached.passages.map(card => ({ ...card, excerpt: "Invented" })) } : undefined);
    p.json.mockClear();
    try {
      const result = await withResearch(replay, () => locatePassages(p, d, context(), usage(), signal(), limits()));
      expect(p.json).not.toHaveBeenCalled();
      expect(result.answer).not.toContain("Invented");
      expect(replay.snapshot().documentReview!.passages).toEqual(cached.passages);
    } finally { await replay.stop("completed"); }
  });

  it("refuses to resume against changed canonical text", async () => {
    const d = document("A complete idea."), p = fakeProvider();
    const tracker = new ResearchTracker(initialProgress(10000), async () => {});
    await withResearch(tracker, () => locatePassages(p, d, context(), usage(), signal(), limits()));
    const checkpoint = (await tracker.stop("failed")).documentReview!;
    const next = new ResearchTracker(initialProgress(10000), async () => {}, undefined, { researchId: "previous", review: checkpoint });
    p.json.mockClear();
    try {
      await expect(withResearch(next, () => locatePassages(p, document("Changed text."), context(), usage(), signal(), limits())))
        .rejects.toMatchObject({ code: "REVIEW_CHANGED" });
      expect(p.json).not.toHaveBeenCalled();
    } finally { await next.stop("failed"); }
  });
});
