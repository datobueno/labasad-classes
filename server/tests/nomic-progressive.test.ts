import { describe, expect, it, vi } from "vitest";
import { makeSemanticDocumentSearch } from "../services/semantic-document-search.js";
import { initialProgress, ResearchTracker, withResearch, type ResearchProgress } from "../services/research-progress.js";
import { document, usage, limits } from "./research-fixtures.js";
import { buildResearchContext } from "../services/research-context.js";
function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>(accept => { resolve = accept; });
  return { promise, resolve };
}
const context = (d: ReturnType<typeof document>, question: string) => buildResearchContext(d, { question, selectedText: "", allowWeb: false }, [], [], limits());
const vectors = (input: string[]) => input.map(() => Float32Array.from([1, 0]));

describe("progressive Nomic passage delivery", () => {
  it("commits literal cards separately while the initial document index is still being built", async () => {
    const d = document("La autonomía permite decidir.\n\nLa autonomía incluye organizar las tareas.");
    const blocked = deferred(), release = deferred();
    const embed = vi.fn(async (input: string[]) => { if (input[0].startsWith("search_document:")) { blocked.resolve(); await release.promise; } return vectors(input); });
    const committed: ResearchProgress[] = [];
    const tracker = new ResearchTracker(initialProgress(10000), async snapshot => { committed.push(snapshot); });
    let completed = false;
    const result = withResearch(tracker, () => makeSemanticDocumentSearch({ identity: "progressive", embed }).locate(d, context(d, "Encuentra extractos sobre autonomía"), usage(), new AbortController().signal))
      .then(result => { completed = true; return result; });
    try {
      await blocked.promise;
      expect(completed).toBe(false);
      expect(committed.some(snapshot => snapshot.documentReview?.passages.length === 1)).toBe(true);
      expect(committed.at(-1)?.documentReview?.passages).toHaveLength(2);
      expect(committed.at(-1)?.documentReview?.passages[0].excerpt).toBe("La autonomía permite decidir.");
      release.resolve(); await result;
    } finally { release.resolve(); await result; await tracker.stop("completed"); }
  });

  it("a search joining an upload's index build sees matches before that background build finishes", async () => {
    const d = document("La autonomía permite decidir."), blocked = deferred(), release = deferred(), visible = deferred();
    const embed = vi.fn(async (input: string[]) => { if (input[0].startsWith("search_document:")) { blocked.resolve(); await release.promise; } return vectors(input); });
    const search = makeSemanticDocumentSearch({ identity: "background-progressive", embed });
    const background = search.prepare(d, d.id, new AbortController().signal);
    await blocked.promise;
    const controller = new AbortController();
    const tracker = new ResearchTracker(initialProgress(10000), async snapshot => { if (snapshot.documentReview?.passages.length) visible.resolve(); });
    const result = withResearch(tracker, () => search.locate(d, context(d, "Encuentra extractos sobre autonomía"), usage(), controller.signal));
    try {
      await visible.promise;
      expect(tracker.snapshot().documentReview?.passages).toHaveLength(1);
      controller.abort();
      await expect(result).rejects.toMatchObject({ name: "AbortError" });
      const stopped = await tracker.stop("cancelled");
      expect(stopped.documentReview?.passages).toHaveLength(1);
      release.resolve(); await background;
      expect(tracker.snapshot().documentReview?.passages).toHaveLength(1);
    } finally { release.resolve(); await background; await tracker.stop("cancelled"); }
  });

  it("commits each semantic card before persisting the next, without waiting for the final response", async () => {
    const d = document("Workers decide how to perform their tasks.\n\nEmployees choose when to work.");
    const nextCard = deferred(), release = deferred();
    let lastCommitted: ResearchProgress | undefined, complete = false;
    const tracker = new ResearchTracker(initialProgress(10000), async snapshot => {
      if (snapshot.documentReview?.passages.length === 2) { nextCard.resolve(); await release.promise; }
      lastCommitted = snapshot;
    });
    const search = makeSemanticDocumentSearch({ identity: "semantic-progressive", embed: async input => vectors(input) }, { mode: "semantic" });
    const result = withResearch(tracker, () => search.locate(d, context(d, "Find passages about autonomy"), usage(), new AbortController().signal)).then(result => { complete = true; return result; });
    try {
      await nextCard.promise;
      expect(complete).toBe(false);
      expect(lastCommitted?.documentReview?.passages).toHaveLength(1);
      expect(lastCommitted?.documentReview?.passages[0].excerpt).toBe("Workers decide how to perform their tasks.");
      release.resolve(); await result;
      expect(tracker.snapshot().documentReview?.passages.map(p => p.startOffset)).toEqual([0, d.extractedText.indexOf("Employees")]);
    } finally { release.resolve(); await result; await tracker.stop("completed"); }
  });

  it("preserves already published literal cards if Ollama fails afterwards", async () => {
    const d = document("La autonomía permite decidir."), committed: ResearchProgress[] = [];
    const tracker = new ResearchTracker(initialProgress(10000), async snapshot => { committed.push(snapshot); });
    const search = makeSemanticDocumentSearch({ identity: "failed-progressive", embed: async () => { throw Error("Ollama unavailable"); } });
    try {
      await expect(withResearch(tracker, () => search.locate(d, context(d, "Encuentra extractos sobre autonomía"), usage(), new AbortController().signal))).rejects.toThrow("Ollama unavailable");
      expect(committed.some(snapshot => snapshot.documentReview?.passages.length === 1)).toBe(true);
      expect((await tracker.stop("failed")).documentReview?.passages[0].excerpt).toBe(d.extractedText);
    } finally { await tracker.stop("failed"); }
  });
});
