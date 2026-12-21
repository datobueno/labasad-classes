import { afterEach, describe, expect, it, vi } from "vitest";
import { makeNomicModel, nomicDimensions, nomicModel } from "../services/nomic.js";
import { makeProvider } from "../services/providers.js";
import { usesLocalDocumentSearch } from "../agents/research.js";
import { usage } from "./research-fixtures.js";

const signal = () => new AbortController().signal;
const vector = () => [2, ...Array(nomicDimensions - 1).fill(0)];
const reply = (extra = {}) => new Response(JSON.stringify({ embeddings: [vector()], prompt_eval_count: 7, ...extra }));
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("Nomic local embeddings", () => {
  it("uses the pinned embedding endpoint, prefixes and normalized 768-dimensional vectors without credentials", async () => {
    const fetch = vi.fn().mockResolvedValue(reply());
    vi.stubGlobal("fetch", fetch);
    const u = usage();
    const vectors = await makeNomicModel().embed(["search_query: autonomía"], u, signal());
    const [url, options] = fetch.mock.calls[0];
    expect(String(url)).toBe("http://127.0.0.1:11434/api/embed");
    expect(options).toMatchObject({ method: "POST", redirect: "error", headers: { "Content-Type": "application/json" } });
    expect(JSON.parse(options.body)).toEqual({ model: nomicModel, input: ["search_query: autonomía"], truncate: false, keep_alive: "5m" });
    expect(vectors[0]).toHaveLength(nomicDimensions);
    expect(vectors[0][0]).toBe(1);
    expect(u).toEqual({ inputTokens: 7, outputTokens: 0, searchCalls: 0, scrapeCalls: 0 });
  });

  it.each([
    [{ embeddings: [] }], [{ embeddings: [[1, 0]] }], [{ embeddings: [Array(nomicDimensions).fill(0)] }],
    [{ embeddings: [vector(), vector()] }], [{ prompt_eval_count: -1 }],
  ])("rejects malformed, zero or mismatched vectors: %j", async extra => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(reply(extra)));
    await expect(makeNomicModel().embed(["text"], usage(), signal())).rejects.toMatchObject({ code: "PROVIDER_RESPONSE" });
  });

  it.each(["https://example.com", "http://192.168.1.1:11434", "http://localhost:11434/path", "http://user:pass@localhost:11434", "http://localhost:11434/?foo=1"])("rejects nonlocal and ambiguous origins: %s", url => {
    expect(() => makeNomicModel(url)).toThrow("loopback origin");
  });

  it("reports missing models and context overflow without leaking upstream details or falling back", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(new Response("private detail", { status: 404 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: "input length exceeds context length" }), { status: 400 }));
    vi.stubGlobal("fetch", fetch);
    const model = makeNomicModel();
    await expect(model.embed(["text"], usage(), signal())).rejects.toMatchObject({ code: "PROVIDER_ERROR", message: expect.stringContaining(nomicModel) });
    await expect(model.embed(["text"], usage(), signal())).rejects.toMatchObject({ code: "CONTEXT_LIMIT" });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("cancels both active and queued calls and maps timeouts without a cloud fallback", async () => {
    const fetch = vi.fn(async (_url, options) => new Promise((_resolve, reject) => {
      options.signal.addEventListener("abort", () => reject(options.signal.reason), { once: true });
    }));
    vi.stubGlobal("fetch", fetch);
    const model = makeNomicModel(), active = new AbortController(), queued = new AbortController();
    const first = model.embed(["first"], usage(), active.signal);
    const second = model.embed(["second"], usage(), queued.signal);
    const check = expect(second).rejects.toMatchObject({ name: "AbortError" });
    queued.abort(); await check;
    const firstCheck = expect(first).rejects.toMatchObject({ name: "AbortError" });
    active.abort(); await firstCheck;
    expect(fetch).toHaveBeenCalledTimes(1);
    await expect(makeNomicModel(undefined, 10).embed(["timeout"], usage(), signal())).rejects.toMatchObject({ code: "PROVIDER_TIMEOUT" });
  });

  it("keeps mock mode offline and exempts only the actual local document route", () => {
    const mock = makeProvider({ mode: "mock", documentSearch: "nomic" });
    expect(mock.documentSearch).toBeUndefined();
    const local = makeProvider({ mode: "live", documentSearch: "nomic" });
    expect(usesLocalDocumentSearch(local, "Encuentra extractos sobre autonomía", false)).toBe(true);
    expect(usesLocalDocumentSearch(local, "Encuentra extractos sobre autonomía", true)).toBe(true);
    expect(usesLocalDocumentSearch(local, "Compara con evidencia externa", true)).toBe(false);
    expect(usesLocalDocumentSearch(makeProvider({ mode: "live" }), "Encuentra extractos", false)).toBe(false);
    expect(usesLocalDocumentSearch(mock, "Encuentra extractos", false)).toBe(false);
  });
});
