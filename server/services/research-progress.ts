import type { SourcePart } from "./document-reading.js";
import type { PendingIdea } from "./document-selection.js";
import { AsyncLocalStorage } from "node:async_hooks";

export const heartbeatIntervalMs = 5000;
export const heartbeatStaleMs = 30000;
export type ResearchPhase = "preparing" | "planning" | "reviewing" | "searching" | "synthesizing" | "saving" | "completed" | "failed" | "cancelled" | "interrupted";
export type CallState = { state: "queued" | "running"; reason: "capacity" | "quota" | null; retryAt: string | null };
export type DocumentPassage = { id: string; passageId: number; startOffset: number; endOffset: number; excerpt: string; location: string;
  parts?: (SourcePart & { location: string })[]; groupId?: string; groupIds?: string[]; relation?: "direct" | "comparative";
  role?: "introduction" | "explanation" | "conclusion" };
export type ReviewBlock = { id: string; startSentenceId: number; endSentenceId: number; newCount: number; pages: number[];
  state: "pending" | "running" | "completed"; selectionComplete: boolean };
export type ReviewRequest = { question: string; selectedText: string; highlightIds: string[] };
export type ReviewResume = { researchId: string; review: DocumentReview };
export type DocumentReview = {
  key: string;
  version?: number;
  request?: ReviewRequest;
  resumedFrom?: string;
  blocks?: ReviewBlock[];
  pendingIdeas?: PendingIdea[];
  pageCoverage?: { page: number; state: "pending" | "partial" | "completed" }[];
  passages: DocumentPassage[];
  cacheHit: boolean;
  metrics: { firstCardMs: number | null; cardIntervalsMs: number[]; totalMs: number | null; queueMs: number; loadMs: number | null; promptEvalMs: number | null; generationMs: number | null };
};
export type ResearchProgress = {
  documentReview?: DocumentReview;
  phase: ResearchPhase;
  startedAt: string;
  deadlineAt: string;
  lastHeartbeatAt: string;
  lastProgressAt: string;
  totalBatches: number;
  completedBatches: number;
  totalPassages: number;
  reviewedPassages: number;
  completedCalls: number;
  activeCalls: number;
  queuedCalls: number;
  waitingReason: "capacity" | "quota" | null;
  retryAt: string | null;
};

export function initialProgress(timeoutMs: number, now = Date.now()): ResearchProgress {
  const timestamp = new Date(now).toISOString();
  return { phase: "preparing", startedAt: timestamp, deadlineAt: new Date(now + timeoutMs).toISOString(),
    lastHeartbeatAt: timestamp, lastProgressAt: timestamp,
    totalBatches: 0, completedBatches: 0, totalPassages: 0, reviewedPassages: 0,
    completedCalls: 0, activeCalls: 0, queuedCalls: 0, waitingReason: null, retryAt: null };
}

export function initialDocumentReview(key: string, request?: ReviewRequest): DocumentReview {
  return { key, passages: [], cacheHit: false, ...(request ? { request: structuredClone(request) } : {}),
    metrics: { firstCardMs: null, cardIntervalsMs: [], totalMs: null, queueMs: 0, loadMs: null, promptEvalMs: null, generationMs: null } };
}

const context = new AsyncLocalStorage<ResearchTracker>();
export const currentResearch = () => context.getStore();
export const withResearch = <T>(tracker: ResearchTracker, run: () => T): T => context.run(tracker, run);

/** Heartbeats prove activity; only phases and completed work advance lastProgressAt. */
export class ResearchTracker {
  private value: ResearchProgress;
  private calls = new Map<symbol, CallState>();
  private writes: Promise<void> = Promise.resolve();
  private timer: ReturnType<typeof setInterval>;
  private stopped = false;
  private persistenceError: unknown;

  constructor(initial: ResearchProgress, private persist: (progress: ResearchProgress) => Promise<void>,
    private findReview?: (key: string) => Promise<DocumentReview | undefined>,
    readonly resume?: ReviewResume) {
    this.value = { ...initial };
    this.timer = setInterval(() => this.save(), heartbeatIntervalMs);
    this.timer.unref();
  }

  snapshot(): ResearchProgress { return structuredClone(this.value); }

  async beginReview(key: string, reuseCompletedReview = true) {
    const cached = reuseCompletedReview ? await this.findReview?.(key) : undefined;
    this.value.documentReview = { ...initialDocumentReview(key, this.value.documentReview?.request), cacheHit: !!cached };
    this.advance();
    return cached;
  }

  async passage(passage: DocumentPassage) { await this.passageGroup([passage]); }

  /** A dependent introduction and its developments become visible in one committed snapshot. */
  async passageGroup(passages: DocumentPassage[], order: "arrival" | "source" = "arrival") {
    if (this.stopped) throw new Error("Review already stopped");
    const review = this.value.documentReview;
    if (!review) return;
    for (const passage of passages) {
      const existing = review.passages.find(item => item.id === passage.id);
      if (existing) { Object.assign(existing, passage); continue; }
      const elapsed = Date.now() - Date.parse(this.value.startedAt), metrics = review.metrics;
      if (metrics.firstCardMs === null) metrics.firstCardMs = elapsed;
      else metrics.cardIntervalsMs.push(elapsed - metrics.firstCardMs - metrics.cardIntervalsMs.reduce((sum, ms) => sum + ms, 0));
      review.passages.push(passage);
    }
    if (order === "source") review.passages.sort((a, b) => a.startOffset - b.startOffset || a.endOffset - b.endOffset);
    this.advance();
    await this.flush();
  }

  configureReview(blocks: ReviewBlock[], request?: ReviewRequest, resume?: DocumentReview, pages: number[] = []) {
    const review = this.value.documentReview!;
    Object.assign(review, { version: 4, blocks: structuredClone(blocks), request,
      pendingIdeas: structuredClone(resume?.pendingIdeas ?? []), pageCoverage: pages.map(page => ({ page, state: "pending" as const })), resumedFrom: this.resume?.researchId,
      ...(resume ? { cacheHit: false } : {}) });
    this.plan(blocks.length, blocks.reduce((sum, block) => sum + block.newCount, 0));
    this.updateCoverage();
    this.advance();
  }

  blockState(id: string, state: ReviewBlock["state"], selectionComplete?: boolean) {
    const block = this.value.documentReview?.blocks?.find(item => item.id === id);
    if (!block || this.stopped) return;
    block.state = state;
    if (selectionComplete !== undefined) block.selectionComplete = selectionComplete;
    this.updateCoverage();
    this.advance();
  }

  pendingIdeas(ideas: PendingIdea[]) {
    if (!this.value.documentReview || this.stopped) return;
    this.value.documentReview.pendingIdeas = structuredClone(ideas);
    this.advance();
  }

  private updateCoverage() {
    const review = this.value.documentReview;
    if (!review?.blocks) return;
    this.value.completedBatches = review.blocks.filter(block => block.state === "completed").length;
    this.value.reviewedPassages = review.blocks.reduce((sum, block) => sum + (block.state === "completed" ? block.newCount : 0), 0);
    const pages = [...new Set([...(review.pageCoverage ?? []).map(item => item.page), ...review.blocks.flatMap(block => block.pages)])].sort((a, b) => a - b);
    review.pageCoverage = pages.map(page => {
      const blocks = review.blocks!.filter(block => block.pages.includes(page));
      const completed = blocks.filter(block => block.state === "completed").length;
      return { page, state: completed === blocks.length ? "completed" : completed || blocks.some(block => block.state === "running" || block.selectionComplete) ? "partial" : "pending" };
    });
  }

  phase(phase: ResearchPhase) {
    if (this.stopped || this.value.phase === phase) return;
    this.value.phase = phase;
    this.advance();
  }

  plan(totalBatches: number, totalPassages: number) {
    if (this.stopped) return;
    Object.assign(this.value, { phase: "reviewing", totalBatches, totalPassages });
    this.advance();
  }

  reviewed(passages: number) {
    if (this.stopped) return;
    this.value.completedBatches++;
    this.value.reviewedPassages += passages;
    this.advance();
  }

  modelTiming(timing: { loadMs?: number; promptEvalMs?: number; generationMs?: number }) {
    const metrics = this.value.documentReview?.metrics;
    if (!metrics || this.stopped) return;
    for (const field of ["loadMs", "promptEvalMs", "generationMs"] as const) {
      const value = timing[field];
      if (value !== undefined) metrics[field] = (metrics[field] ?? 0) + value;
    }
    this.advance();
  }

  call() {
    const id = Symbol(), queuedAt = Date.now();
    const update = (state: CallState) => {
      if (this.stopped) return;
      this.calls.set(id, state);
      this.refreshCalls();
    };
    update({ state: "queued", reason: "capacity", retryAt: null });
    return {
      waiting: (reason: "capacity" | "quota", until?: number) => update({ state: "queued", reason, retryAt: until ? new Date(until).toISOString() : null }),
      running: () => {
        const metrics = this.value.documentReview?.metrics;
        if (metrics && !this.stopped) metrics.queueMs += Date.now() - queuedAt;
        update({ state: "running", reason: null, retryAt: null });
      },
      finish: (success: boolean) => {
        if (this.stopped || !this.calls.delete(id)) return;
        if (success) {
          this.value.completedCalls++;
          this.value.lastProgressAt = new Date().toISOString();
        }
        this.refreshCalls();
      },
    };
  }

  private refreshCalls() {
    const calls = [...this.calls.values()], waiting = calls.filter(call => call.state === "queued");
    this.value.activeCalls = calls.length - waiting.length;
    this.value.queuedCalls = waiting.length;
    this.value.waitingReason = waiting.some(call => call.reason === "quota") ? "quota" : waiting.length ? "capacity" : null;
    const retries = waiting.flatMap(call => call.retryAt ? [call.retryAt] : []).sort();
    this.value.retryAt = retries[0] ?? null;
    this.save();
  }

  private advance() {
    this.value.lastProgressAt = new Date().toISOString();
    this.save();
  }

  private save() {
    if (this.stopped) return;
    this.value.lastHeartbeatAt = new Date().toISOString();
    const snapshot = this.snapshot();
    // Serialize writes so slower heartbeats cannot overwrite newer progress.
    this.writes = this.writes.then(() => this.persist(snapshot)).then(() => {
      // A missed write must keep the review incomplete even if a later heartbeat succeeds.
    }).catch(error => {
      this.persistenceError = error;
      console.warn("Research progress persistence failed");
    });
  }

  /** Drain in-flight writes before the caller atomically saves the terminal state. */
  async stop(phase: ResearchPhase): Promise<ResearchProgress> {
    this.stopped = true;
    clearInterval(this.timer);
    await this.writes;
    Object.assign(this.value, { phase, activeCalls: 0, queuedCalls: 0, waitingReason: null, retryAt: null,
      lastHeartbeatAt: new Date().toISOString(), lastProgressAt: new Date().toISOString() });
    if (phase !== "completed") {
      for (const block of this.value.documentReview?.blocks ?? []) if (block.state === "running") block.state = "pending";
      this.updateCoverage();
    }
    if (this.value.documentReview) this.value.documentReview.metrics.totalMs = Date.now() - Date.parse(this.value.startedAt);
    if (phase === "completed" && this.persistenceError) throw this.persistenceError;
    return this.snapshot();
  }

  async flush() {
    await this.writes;
    if (this.persistenceError) throw this.persistenceError;
  }
}

export function progressHealth(status: string, progress: ResearchProgress | null, now = Date.now()) {
  if (status !== "pending") return { liveness: "finished", activity: "finished" };
  if (!progress) return { liveness: "unknown", activity: "unknown" };
  if (now >= Date.parse(progress.deadlineAt)) return { liveness: "expired", activity: "no_recent_progress" };
  if (now - Date.parse(progress.lastHeartbeatAt) >= heartbeatStaleMs) return { liveness: "stale", activity: "no_recent_progress" };
  const activity = progress.activeCalls ? "working" : progress.waitingReason === "quota" ? "waiting_quota" : progress.queuedCalls ? "queued"
    : now - Date.parse(progress.lastProgressAt) >= heartbeatStaleMs ? "no_recent_progress" : "advancing";
  return { liveness: "alive", activity };
}
