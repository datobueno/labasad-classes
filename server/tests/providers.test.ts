import { afterEach, describe, it, expect, vi } from "vitest";
import { makeProvider } from "../services/providers.js";
import { usage } from "./research-fixtures.js";

const provider = () => makeProvider({ mode: "live", groqKey: "test-groq", firecrawlKey: "test-firecrawl" });
const signal = () => new AbortController().signal;
const response = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("existing GPT-OSS and Firecrawl HTTP integration", () => {
  it("reduces the output allowance once when a Groq 413 provides an actionable token budget", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetch = vi.fn()
      .mockResolvedValueOnce(response({ error: { code: "rate_limit_exceeded", message: "tokens per minute (TPM): Limit 8000, Requested 9000, private details" } }, 413))
      .mockResolvedValueOnce(response({ choices: [{ message: { content: "{}" } }] }));
    vi.stubGlobal("fetch", fetch);
    await expect(provider().json("system", { document: "Complete source" }, usage(), signal())).resolves.toEqual({});
    const original = JSON.parse(fetch.mock.calls[0][1].body);
    const reduced = JSON.parse(fetch.mock.calls[1][1].body);
    expect(reduced.max_completion_tokens).toBe(2696);
    expect(reduced.messages).toEqual(original.messages);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it.each([undefined, "tokens per minute (TPM): Limit 8000, Requested 20000, private details"])("reports oversized context safely without retrying an unchanged request: %s", async message => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetch = vi.fn().mockResolvedValue(response({ error: { code: "rate_limit_exceeded", message } }, 413));
    vi.stubGlobal("fetch", fetch);
    await expect(provider().json("system", {}, usage(), signal())).rejects.toMatchObject({ status: 422, code: "CONTEXT_LIMIT", message: expect.not.stringContaining("private details") });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("shows Groq's numeric token count and TPM allowance without exposing the original error", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response({ error: { code: "rate_limit_exceeded", message: "private org: tokens per minute (TPM): Limit 8000, Requested 20000, private content" } }, 413)));
    await expect(provider().json("system", {}, usage(), signal())).rejects.toMatchObject({
      code: "CONTEXT_LIMIT", message: expect.stringContaining("20000 tokens solicitados y un límite de 8000 tokens por minuto (TPM)"),
    });
  });
  it("retries a short Groq rate limit using Retry-After", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response("{}", { status: 429, headers: { "Retry-After": "0" } }))
      .mockResolvedValueOnce(response({ choices: [{ message: { content: "{}" } }] }));
    vi.stubGlobal("fetch", fetch);
    await expect(provider().json("system", {}, usage(), signal())).resolves.toEqual({});
    expect(fetch).toHaveBeenCalledTimes(2);
    fetch.mockReset().mockResolvedValue(new Response("{}", { status: 429, headers: { "Retry-After": "3600" } }));
    await expect(provider().json("system", {}, usage(), signal())).rejects.toMatchObject({ code: "PROVIDER_QUOTA" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("identifies rejected requests without exposing provider messages or generated content", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetch = vi.fn().mockResolvedValue(response({ error: { code: "invalid_api_key", message: "private provider message", failed_generation: "private document" } }, 401));
    vi.stubGlobal("fetch", fetch);
    await expect(provider().json("system", {}, usage(), signal())).rejects.toMatchObject({
      code: "PROVIDER_ERROR", message: "GroqCloud rechazó la petición (HTTP 401, invalid_api_key).",
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith("Provider rejection", { provider: "GroqCloud", status: 401, code: "invalid_api_key" });
    fetch.mockResolvedValue(response({ error: { code: "unsafe code containing document text" } }, 403));
    await expect(provider().search("query", usage(), signal())).rejects.toMatchObject({
      code: "PROVIDER_ERROR", message: "Firecrawl rechazó la petición (HTTP 403, unknown).",
    });
  });
  it("sends system instructions and JSON context only to GPT-OSS and records tokens", async () => {
    const fetch = vi.fn().mockResolvedValue(response({ choices: [{ message: { content: '{"intent":"test","queries":["solar"]}' }, finish_reason: "stop" }], usage: { prompt_tokens: 42, completion_tokens: 9 } }));
    vi.stubGlobal("fetch", fetch);
    const u = usage();
    await expect(provider().json("System prompt", { question: "Why?", document: "Solar" }, u, signal())).resolves.toMatchObject({ queries: ["solar"] });
    expect(fetch.mock.calls[0][0]).toBe("https://api.groq.com/openai/v1/chat/completions");
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({ model: "openai/gpt-oss-20b", response_format: { type: "json_object" }, messages: [{ role: "system", content: "System prompt" }, { role: "user", content: JSON.stringify({ question: "Why?", document: "Solar" }) }] });
    expect(u).toMatchObject({ inputTokens: 42, outputTokens: 9 });
  });
  it("executes /search and /scrape with bounded results and no document content in search", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(response({ success: true, data: { web: [{ url: "https://example.com/p#section", title: "Paper", description: "Evidence" }, { url: "http://10.1.1.1/secret", title: "Private" }] } }))
      .mockResolvedValueOnce(response({ success: true, data: { markdown: "x".repeat(8000) } }));
    vi.stubGlobal("fetch", fetch);
    const p = provider(), u = usage();
    const hits = await p.search("public solar query", u, signal());
    expect(hits).toHaveLength(1);
    const result = await p.scrape(hits[0], u, signal());
    expect(fetch.mock.calls[0][0]).toBe("https://api.firecrawl.dev/v2/search");
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ query: "public solar query", limit: 10, sources: ["web"] });
    expect(fetch.mock.calls[1][0]).toBe("https://api.firecrawl.dev/v2/scrape");
    expect(JSON.parse(fetch.mock.calls[1][1].body)).toMatchObject({ url: "https://example.com/p", formats: ["markdown"], onlyMainContent: true });
    expect(result?.excerpt).toHaveLength(7000);
    expect(result?.truncated).toBe(true);
    expect(u).toMatchObject({ searchCalls: 1, scrapeCalls: 1 });
  });
  it("retries transient model errors once, without retrying paid search or quota errors", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(response({}, 503)).mockResolvedValueOnce(response({ choices: [{ message: { content: "{}" } }] }));
    vi.stubGlobal("fetch", fetch);
    await provider().json("system", {}, usage(), signal());
    expect(fetch).toHaveBeenCalledTimes(2);
    fetch.mockReset().mockResolvedValue(response({}, 429));
    await expect(provider().search("query", usage(), signal())).rejects.toMatchObject({ code: "PROVIDER_QUOTA" });
    expect(fetch).toHaveBeenCalledTimes(1);
    fetch.mockReset().mockResolvedValue(response({}, 503));
    await expect(provider().search("query", usage(), signal())).rejects.toMatchObject({ code: "PROVIDER_ERROR" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("extracts site and author metadata without inventing missing authors", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(response({success:true,data:{markdown:"Evidence",metadata:{"og:site_name":" Solar Research ",author:["Ana García","Luis Pérez"]}}}))
      .mockResolvedValueOnce(response({success:true,data:{markdown:"Evidence",metadata:{"article:author":"https://example.com/profile"}}}));
    vi.stubGlobal("fetch",fetch);
    const p=provider(),hit={url:"https://example.com/study",title:"Article title",description:"Search description"};
    expect(await p.scrape(hit,usage(),signal())).toMatchObject({siteName:"Solar Research",author:"Ana García, Luis Pérez"});
    expect((await p.scrape(hit,usage(),signal()))?.author).toBeNull();
  });
  it("uses request limits supplied to the provider for a bounded live smoke test", async () => {
    const { researchLimits } = await import("../services/research-limits.js");
    const fetch = vi.fn().mockResolvedValue(response({ success: true, data: { web: [] } }));
    vi.stubGlobal("fetch", fetch);
    const p = makeProvider({ mode: "live", firecrawlKey: "test-key", limits: { ...researchLimits({}), resultsPerQuery: 2, maxQueries: 1 } });
    const u = usage();
    await p.search("query", u, signal());
    expect(JSON.parse(fetch.mock.calls[0][1].body).limit).toBe(2);
    await expect(p.search("second query", u, signal())).rejects.toMatchObject({ code: "SEARCH_LIMIT" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("bounds model retries, rejects malformed JSON, truncated output and unauthenticated requests", async () => {
    const fetch = vi.fn().mockResolvedValue(response({}, 503));
    vi.stubGlobal("fetch", fetch);
    await expect(provider().json("system", {}, usage(), signal())).rejects.toMatchObject({ code: "PROVIDER_ERROR" });
    expect(fetch).toHaveBeenCalledTimes(2);
    fetch.mockReset().mockResolvedValueOnce(response({ choices: [{ message: { content: "invalid JSON" } }] }));
    await expect(provider().json("system", {}, usage(), signal())).rejects.toMatchObject({ code: "INVALID_MODEL_OUTPUT" });
    fetch.mockResolvedValueOnce(response({ choices: [{ message: { content: "{}" }, finish_reason: "length" }] }));
    await expect(provider().json("system", {}, usage(), signal())).rejects.toMatchObject({ code: "MODEL_OUTPUT_LIMIT" });
    fetch.mockClear();
    await expect(makeProvider({ mode: "live" }).json("system", {}, usage(), signal())).rejects.toMatchObject({ code: "PROVIDER_NOT_CONFIGURED" });
    expect(fetch).not.toHaveBeenCalled();
  });
  it("handles malformed provider envelopes and never retries authentication errors", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(response(null));
    vi.stubGlobal("fetch", fetch);
    await expect(provider().json("system", {}, usage(), signal())).rejects.toMatchObject({ code: "INVALID_MODEL_OUTPUT" });
    fetch.mockResolvedValueOnce(response({ success: true, data: {} }));
    await expect(provider().search("query", usage(), signal())).rejects.toMatchObject({ code: "INVALID_SEARCH_RESPONSE" });
    fetch.mockReset().mockResolvedValue(response({}, 401));
    await expect(provider().json("system", {}, usage(), signal())).rejects.toMatchObject({ code: "PROVIDER_ERROR" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("rejects oversized context before calling providers and enforces call budgets", async () => {
    vi.stubEnv("RESEARCH_MAX_INPUT_TOKENS", "1000");
    const fetch = vi.fn(); vi.stubGlobal("fetch", fetch);
    await expect(provider().json("system", { document: "x".repeat(1000) }, usage(), signal())).rejects.toMatchObject({ code: "CONTEXT_LIMIT" });
    const u = { ...usage(), searchCalls: 3, scrapeCalls: 5 };
    await expect(provider().search("query", u, signal())).rejects.toMatchObject({ code: "SEARCH_LIMIT" });
    await expect(provider().scrape({ url: "https://example.com", title: "Source", description: "" }, u, signal())).rejects.toMatchObject({ code: "SCRAPE_LIMIT" });
    expect(fetch).not.toHaveBeenCalled();
  });
  it("aborts timed out provider calls and preserves cancellation without retries", async () => {
    vi.stubEnv("RESEARCH_PROVIDER_TIMEOUT_MS", "10"); vi.stubEnv("RESEARCH_RETRIES", "0");
    const fetch = vi.fn(async (_url, options) => new Promise((_resolve, reject) => {
      options.signal.addEventListener("abort", () => reject(options.signal.reason), { once: true });
    }));
    vi.stubGlobal("fetch", fetch);
    await expect(provider().search("query", usage(), signal())).rejects.toMatchObject({ code: "PROVIDER_TIMEOUT" });
    const controller = new AbortController();
    const pending = provider().json("system", {}, usage(), controller.signal);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
