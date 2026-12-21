import { afterEach, describe, expect, it, vi } from "vitest";
import { heartbeatIntervalMs, heartbeatStaleMs, initialProgress, initialDocumentReview, progressHealth, ResearchTracker, withResearch } from "../services/research-progress.js";
import { ModelQueue } from "../services/model-queue.js";

afterEach(() => vi.useRealTimers());

describe("research progress", () => {
  it("preserves a saved request when Nomic initializes its index-specific progress key", async () => {
    const request = { question: "busca extractos de esto", selectedText: "Texto seleccionado.", highlightIds: ["highlight-id"] };
    const initial = initialProgress(150000);
    initial.documentReview = initialDocumentReview("nomic:research-id", request);
    request.selectedText = "Another selection";
    const tracker = new ResearchTracker(initial, async () => {});
    try {
      await tracker.beginReview("nomic:index-query-key", false);
      expect(tracker.snapshot().documentReview).toMatchObject({ key: "nomic:index-query-key",
        request: { question: "busca extractos de esto", selectedText: "Texto seleccionado.", highlightIds: ["highlight-id"] } });
    } finally { await tracker.stop("completed"); }
  });

  it("keeps heartbeats separate from actual completed work and stops all writes on completion", async () => {
    vi.useFakeTimers();
    const persist = vi.fn(async () => {}), tracker = new ResearchTracker(initialProgress(150000), persist);
    tracker.plan(3, 6);
    const started = tracker.snapshot().lastProgressAt;
    await vi.advanceTimersByTimeAsync(heartbeatIntervalMs);
    expect(tracker.snapshot()).toMatchObject({ completedBatches: 0, lastProgressAt: started });
    expect(tracker.snapshot().lastHeartbeatAt).not.toBe(started);
    tracker.reviewed(2);
    expect(tracker.snapshot()).toMatchObject({ completedBatches: 1, reviewedPassages: 2 });
    expect(tracker.snapshot().lastProgressAt).not.toBe(started);
    const terminal = await tracker.stop("completed");
    const writes = persist.mock.calls.length;
    tracker.reviewed(2);
    await vi.advanceTimersByTimeAsync(heartbeatIntervalMs * 2);
    expect(terminal.phase).toBe("completed");
    expect(persist).toHaveBeenCalledTimes(writes);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("serializes writes and drains them before allowing a terminal state to be stored", async () => {
    const snapshots: string[] = [];
    let release!: () => void;
    const first = new Promise<void>(resolve => { release = resolve; });
    const tracker = new ResearchTracker(initialProgress(150000), async snapshot => {
      if (!snapshots.length) await first;
      snapshots.push(snapshot.phase);
    });
    tracker.phase("planning");
    tracker.phase("reviewing");
    const stop = tracker.stop("failed");
    expect(snapshots).toEqual([]);
    release();
    expect((await stop).phase).toBe("failed");
    expect(snapshots).toEqual(["planning", "reviewing"]);
  });

  it("reports quota waits, capacity waits and running work independently per investigation", async () => {
    vi.useFakeTimers();
    const a = new ResearchTracker(initialProgress(150000), async () => {});
    const b = new ResearchTracker(initialProgress(150000), async () => {});
    const queue = new ModelQueue();
    queue.observe(new Response("", { status: 429, headers: { "retry-after": "2" } }));
    let release!: () => void;
    const hold = new Promise<void>(resolve => { release = resolve; });
    const first = withResearch(a, () => queue.run(10, new AbortController().signal, () => hold));
    const second = withResearch(b, () => queue.run(10, new AbortController().signal, async () => {}));
    expect(a.snapshot()).toMatchObject({ activeCalls: 0, queuedCalls: 1, waitingReason: "quota" });
    expect(a.snapshot().retryAt).not.toBeNull();
    expect(progressHealth("pending", a.snapshot()).activity).toBe("waiting_quota");
    await vi.advanceTimersByTimeAsync(2100);
    expect(a.snapshot()).toMatchObject({ activeCalls: 1, queuedCalls: 0, waitingReason: null });
    expect(b.snapshot()).toMatchObject({ activeCalls: 0, queuedCalls: 1 });
    release();
    await Promise.all([first, second]);
    expect(a.snapshot().completedCalls).toBe(1);
    expect(b.snapshot().completedCalls).toBe(1);
    await a.stop("completed");
    await b.stop("completed");
  });

  it("does not report completion after any partial persistence failure, even if a later heartbeat succeeds", async () => {
    const persist = vi.fn(async () => {});
    const tracker = new ResearchTracker(initialProgress(150000), persist);
    await tracker.beginReview("key");
    await tracker.flush();
    persist.mockRejectedValueOnce(new Error("Database unavailable"));
    await expect(tracker.passage({ id: "key:0:5", passageId: 1, startOffset: 0, endOffset: 5, excerpt: "exact", location: "Page 1" })).rejects.toThrow("Database unavailable");
    tracker.phase("saving");
    await expect(tracker.stop("completed")).rejects.toThrow("Database unavailable");
    expect((await tracker.stop("failed")).documentReview?.passages).toHaveLength(1);
  });

  it("captures immutable snapshots while cards arrive and records separate local timing components", async () => {
    const snapshots: ReturnType<ResearchTracker["snapshot"]>[] = [];
    const tracker = new ResearchTracker(initialProgress(150000), async snapshot => { snapshots.push(snapshot); });
    await tracker.beginReview("key");
    await tracker.flush();
    await tracker.passage({ id: "key:0:5", passageId: 1, startOffset: 0, endOffset: 5, excerpt: "exact", location: "Page 1" });
    tracker.modelTiming({ loadMs: 1, promptEvalMs: 2, generationMs: 3 });
    tracker.modelTiming({ loadMs: 4, promptEvalMs: 5, generationMs: 6 });
    const terminal = await tracker.stop("completed");
    expect(snapshots[0].documentReview?.passages).toEqual([]);
    expect(terminal.documentReview?.metrics).toMatchObject({ loadMs: 5, promptEvalMs: 7, generationMs: 9 });
  });

  it("distinguishes a live heartbeat without progress from a stale or expired execution", () => {
    const progress = initialProgress(150000, 0);
    progress.lastHeartbeatAt = new Date(heartbeatStaleMs).toISOString();
    expect(progressHealth("pending", progress, heartbeatStaleMs)).toEqual({ liveness: "alive", activity: "no_recent_progress" });
    expect(progressHealth("pending", progress, heartbeatStaleMs * 2).liveness).toBe("stale");
    expect(progressHealth("pending", progress, 150000).liveness).toBe("expired");
    expect(progressHealth("pending", null).liveness).toBe("unknown");
    expect(progressHealth("failed", progress).liveness).toBe("finished");
  });
});
