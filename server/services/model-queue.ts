import { currentResearch } from "./research-progress.js";

type Job = {
  tokens: number;
  signal: AbortSignal;
  start(): void;
  cancel(): void;
  waiting(reason: "capacity" | "quota", until?: number): void;
};

const nonnegative = (value: string | null) => value !== null && value.trim() !== "" && Number.isFinite(Number(value)) && Number(value) >= 0 ? Number(value) : undefined;
function duration(value: string | null) {
  if (!value || !/^(?:\d+(?:\.\d+)?(?:ms|s|m|h))+$/u.test(value)) return undefined;
  return [...value.matchAll(/(\d+(?:\.\d+)?)(ms|s|m|h)/gu)].reduce((sum, match) =>
    sum + Number(match[1]) * ({ ms: 1, s: 1000, m: 60000, h: 3600000 }[match[2]]!), 0);
}

/** Shared by all model calls on the server's provider, including retries. */
export class ModelQueue {
  private jobs: Job[] = [];
  private active = 0;
  private reserved = 0;
  private concurrency: number;
  private remaining?: number;
  private tokenLimit?: number;
  private resetAt = 0;
  private blockedUntil = 0;
  private timer?: ReturnType<typeof setTimeout>;

  constructor(concurrency = 2) { this.concurrency = concurrency; }

  observe(response: Response) {
    const now = Date.now();
    const remaining = nonnegative(response.headers.get("x-ratelimit-remaining-tokens"));
    const limit = nonnegative(response.headers.get("x-ratelimit-limit-tokens"));
    const reset = duration(response.headers.get("x-ratelimit-reset-tokens"));
    if (limit !== undefined) this.tokenLimit = limit;
    if (remaining !== undefined && reset !== undefined) {
      // Responses can arrive out of order; keep the most conservative snapshot.
      this.remaining = Math.min(this.remaining ?? Infinity, remaining);
      this.resetAt = Math.max(this.resetAt, now + reset + 100);
    }
    if (response.status === 429) {
      this.concurrency = 1;
      this.blockedUntil = Math.max(this.blockedUntil, now + (nonnegative(response.headers.get("retry-after")) ?? 60) * 1000 + 100);
    }
  }

  run<T>(tokens: number, signal: AbortSignal, task: () => Promise<T>): Promise<T> {
    signal.throwIfAborted();
    const progress = currentResearch()?.call();
    return new Promise<T>((resolve, reject) => {
      const job: Job = {
        tokens, signal,
        waiting: (reason, until) => progress?.waiting(reason, until),
        cancel: () => {
          this.jobs = this.jobs.filter(item => item !== job);
          signal.removeEventListener("abort", job.cancel);
          progress?.finish(false);
          reject(signal.reason);
          this.pump();
        },
        start: () => {
          signal.removeEventListener("abort", job.cancel);
          progress?.running();
          this.active++;
          this.reserved += tokens;
          void (async () => {
            try {
              signal.throwIfAborted();
              const result = await task();
              progress?.finish(!(result instanceof Response) || result.ok);
              resolve(result);
            }
            catch (error) { progress?.finish(false); reject(error); }
            finally { this.active--; this.reserved -= tokens; this.pump(); }
          })();
        },
      };
      this.jobs.push(job);
      signal.addEventListener("abort", job.cancel, { once: true });
      this.pump();
    });
  }

  private pump() {
    clearTimeout(this.timer);
    this.timer = undefined;
    const now = Date.now();
    if (this.resetAt && now >= this.resetAt) {
      this.remaining = this.tokenLimit;
      this.resetAt = 0;
    }
    for (const job of this.jobs) {
      const insufficient = this.remaining !== undefined && job.tokens > this.remaining - this.reserved;
      const until = Math.max(this.blockedUntil, insufficient ? this.resetAt : 0);
      job.waiting(until > now ? "quota" : "capacity", until > now ? until : undefined);
    }
    while (this.jobs.length && this.active < this.concurrency) {
      const job = this.jobs[0];
      let until = this.blockedUntil;
      if (this.remaining !== undefined && job.tokens > this.remaining - this.reserved) {
        if (this.active) return;
        // A byte-based estimate can exceed the real token limit. Allow one request
        // with a fresh allowance, then use the provider's actual remaining budget.
        if (this.resetAt) until = Math.max(until, this.resetAt);
      }
      if (until > now) {
        this.timer = setTimeout(() => this.pump(), Math.min(until - now, 2147483647));
        return;
      }
      this.jobs.shift()!.start();
    }
  }
}
