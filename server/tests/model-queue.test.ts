import { afterEach, describe, expect, it, vi } from "vitest";
import { ModelQueue } from "../services/model-queue.js";

const signal = () => new AbortController().signal;
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
afterEach(() => vi.useRealTimers());

describe("shared model queue", () => {
  it("shares two slots, preserves FIFO admission and releases failed slots", async () => {
    const queue = new ModelQueue(), first = deferred<void>(), second = deferred<void>();
    const started: number[] = [];
    const a = queue.run(10, signal(), async () => { started.push(1); await first.promise; throw Error("failed"); });
    const failure = expect(a).rejects.toThrow("failed");
    const b = queue.run(10, signal(), async () => { started.push(2); await second.promise; });
    const c = queue.run(10, signal(), async () => { started.push(3); });
    expect(started).toEqual([1, 2]);
    first.resolve();
    await failure;
    await c;
    expect(started).toEqual([1, 2, 3]);
    second.resolve();
    await b;
  });

  it("removes cancelled queued work without calling its task", async () => {
    const queue = new ModelQueue(), hold = deferred<void>();
    const a = queue.run(10, signal(), () => hold.promise);
    const b = queue.run(10, signal(), () => hold.promise);
    const controller = new AbortController(), task = vi.fn(async () => {});
    const pending = queue.run(10, controller.signal, task);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    hold.resolve();
    await Promise.all([a, b]);
    expect(task).not.toHaveBeenCalled();
  });

  it("pauses all queued calls after a 429, then stays sequential", async () => {
    vi.useFakeTimers();
    const queue = new ModelQueue(), hold = deferred<void>(), started: number[] = [];
    queue.observe(new Response("", { status: 429, headers: { "retry-after": "2" } }));
    const a = queue.run(10, signal(), async () => { started.push(1); await hold.promise; });
    const b = queue.run(10, signal(), async () => { started.push(2); });
    await vi.advanceTimersByTimeAsync(2099);
    expect(started).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(started).toEqual([1]);
    hold.resolve();
    await Promise.all([a, b]);
    expect(started).toEqual([1, 2]);
  });

  it("reserves tokens for in-flight calls and waits for the reported reset", async () => {
    vi.useFakeTimers();
    const queue = new ModelQueue(), hold = deferred<void>(), task = vi.fn(async () => {});
    queue.observe(new Response("", { headers: {
      "x-ratelimit-limit-tokens": "100", "x-ratelimit-remaining-tokens": "80", "x-ratelimit-reset-tokens": "1m2.5s",
    } }));
    const a = queue.run(60, signal(), () => hold.promise);
    const b = queue.run(60, signal(), task);
    expect(task).not.toHaveBeenCalled();
    queue.observe(new Response("", { headers: {
      "x-ratelimit-remaining-tokens": "20", "x-ratelimit-reset-tokens": "1m2.5s",
    } }));
    hold.resolve();
    await a;
    await vi.advanceTimersByTimeAsync(62599);
    expect(task).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await b;
    expect(task).toHaveBeenCalledOnce();
  });

  it("cancels cooldown waits and never sends cancelled requests", async () => {
    vi.useFakeTimers();
    const queue = new ModelQueue(), controller = new AbortController(), task = vi.fn(async () => {});
    queue.observe(new Response("", { status: 429 }));
    const pending = queue.run(10, controller.signal, task);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(vi.getTimerCount()).toBe(0);
    expect(task).not.toHaveBeenCalled();
  });

  it("admits one conservative estimate larger than a fresh allowance without deadlocking", async () => {
    vi.useFakeTimers();
    const queue = new ModelQueue(), task = vi.fn(async () => 42);
    queue.observe(new Response("", { headers: {
      "x-ratelimit-limit-tokens": "100", "x-ratelimit-remaining-tokens": "0", "x-ratelimit-reset-tokens": "10ms",
    } }));
    const pending = queue.run(120, signal(), task);
    expect(task).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(110);
    await expect(pending).resolves.toBe(42);
  });
});
