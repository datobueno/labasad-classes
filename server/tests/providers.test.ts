import { afterEach, describe, it, expect, vi } from "vitest";
import { makeProvider } from "../services/providers.js";
import { context, document, limits, sentenceSelection, usage } from "./research-fixtures.js";
import { investigate } from "../agents/research.js";

const provider = () => makeProvider({ mode: "live", groqKey: "test-groq", firecrawlKey: "test-firecrawl" });
const signal = () => new AbortController().signal;
const response = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("Groq structured document extraction", () => {
  it("sends the extraction schema without streaming and materializes literal passages", async () => {
    const selection = { extracts: [sentenceSelection(1)] };
    const fetch = vi.fn().mockResolvedValue(response({ choices: [{ message: { content: JSON.stringify(selection) }, finish_reason: "stop" }],
      usage: { prompt_tokens: 40, completion_tokens: 30 } }));
    vi.stubGlobal("fetch", fetch);
    const text = "Las baterías almacenan energía solar sobrante.", u = usage();
    const result = await investigate(provider(), { ...context(text), question: "Extrae los pasajes sobre baterías", allowWeb: false }, u, [], signal(), limits(), document(text));
    expect(result.answer).toContain(`«${text}»`);
    expect(result.evidence).toEqual([]);
    expect(fetch).toHaveBeenCalledTimes(1);
    const body = JSON.parse(fetch.mock.calls[0][1].body);
    expect(body.stream).toBeUndefined();
    expect(body.stream_options).toBeUndefined();
    expect(body.response_format).toMatchObject({ type: "json_schema", json_schema: { strict: true,
      schema: { required: ["extracts"], additionalProperties: false, properties: { extracts: { items: {
        required: ["startSentenceId", "endSentenceId", "groupId", "groupSize", "relation", "role", "needsBefore", "needsAfter"],
        properties: { startSentenceId: { enum: [1] }, endSentenceId: { enum: [1] } },
      } } } } } });
    expect(u).toMatchObject({ inputTokens: 40, outputTokens: 30, searchCalls: 0, scrapeCalls: 0 });
  });

  it("delivers a completed structured block to the sink and preserves sink errors without retrying", async () => {
    const fetch = vi.fn().mockImplementation(async () => response({ choices: [{ message: { content: '{"extracts":[]}' }, finish_reason: "stop" }] }));
    vi.stubGlobal("fetch", fetch);
    const format = { type: "object", additionalProperties: false, required: ["extracts"], properties: { extracts: { type: "array", items: { type: "integer" } } } };
    const sink = vi.fn(async () => {}), p = provider();
    await expect(p.json("system", {}, usage(), signal(), format, sink)).resolves.toEqual({ extracts: [] });
    expect(sink).toHaveBeenCalledExactlyOnceWith('{"extracts":[]}');
    expect(JSON.parse(fetch.mock.calls[0][1].body).response_format.json_schema.schema).toEqual(format);
    const failure = new Error("persistence failed");
    sink.mockRejectedValueOnce(failure);
    await expect(p.json("system", {}, usage(), signal(), format, sink)).rejects.toBe(failure);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["invalid JSON", "stop", "INVALID_MODEL_OUTPUT"],
    ['{"extracts":[]}', "length", "MODEL_OUTPUT_LIMIT"],
  ])("does not publish an invalid or truncated structured block", async (content, finish_reason, code) => {
    const fetch = vi.fn().mockResolvedValue(response({ choices: [{ message: { content }, finish_reason }] }));
    vi.stubGlobal("fetch", fetch);
    const sink = vi.fn(async () => {});
    await expect(provider().json("system", {}, usage(), signal(), { type: "object" }, sink)).rejects.toMatchObject({ code });
    expect(sink).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe("existing GPT-OSS and Firecrawl HTTP integration", () => {
  it("uses Groq token headers to pause calls before starting their HTTP timeout", async () => {
    vi.useFakeTimers();
    const timeouts = vi.spyOn(AbortSignal, "timeout");
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ choices: [{ message: { content: "{}" } }] }), { headers: {
        "x-ratelimit-limit-tokens": "10000", "x-ratelimit-remaining-tokens": "0", "x-ratelimit-reset-tokens": "1s",
      } }))
      .mockResolvedValueOnce(response({ choices: [{ message: { content: "{}" } }] }));
    vi.stubGlobal("fetch", fetch);
    const p = provider();
    await p.json("system", {}, usage(), signal());
    const pending = p.json("system", {}, usage(), signal());
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(timeouts).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1099);
    expect(fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await pending;
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(timeouts).toHaveBeenCalledTimes(2);
  });

  it("shares the model queue across calls and keeps concurrent token accounting exact", async () => {
    const releases: (() => void)[] = [];
    const fetch = vi.fn(async () => {
      const index = releases.length;
      await new Promise<void>(resolve => releases.push(resolve));
      return response({ choices: [{ message: { content: "{}" } }], usage: { prompt_tokens: index + 10, completion_tokens: index + 1 } });
    });
    vi.stubGlobal("fetch", fetch);
    const p = provider(), u = usage();
    const requests = Array.from({ length: 3 }, () => p.json("system", {}, u, signal()));
    expect(fetch).toHaveBeenCalledTimes(2);
    releases[1]();
    await requests[1];
    expect(fetch).toHaveBeenCalledTimes(3);
    releases[2]();
    releases[0]();
    await Promise.all(requests);
    expect(u).toMatchObject({ inputTokens: 33, outputTokens: 6 });
  });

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

it("streams Groq content before completion and accounts terminal usage", async () => {
  let transport!: ReadableStreamDefaultController<Uint8Array>;
  const fetch = vi.fn(async (_url: string, _options: RequestInit) => new Response(new ReadableStream({ start(controller) { transport = controller; } })));
  vi.stubGlobal("fetch", fetch);
  const chunks: string[] = [], u = usage();
  const p = provider();
  const result = p.json("system", {}, u, signal(), undefined, async content => { chunks.push(content); });
  await vi.waitFor(() => expect(transport).toBeDefined());
  const frame = (value: unknown) => new TextEncoder().encode(`data: ${JSON.stringify(value)}\n\n`);
  transport.enqueue(frame({ choices: [{ delta: { content: '{"extracts":[]}' }, finish_reason: null }] }));
  await vi.waitFor(() => expect(chunks).toHaveLength(1));
  expect(JSON.parse(String(fetch.mock.calls[0][1].body)).stream).toBe(true);
  transport.enqueue(frame({ choices: [{ delta: {}, finish_reason: "stop" }] }));
  transport.enqueue(frame({ choices: [], usage: { prompt_tokens: 7, completion_tokens: 9 } }));
  transport.enqueue(new TextEncoder().encode("data: [DONE]\n\n"));
  transport.close();
  expect(await result).toEqual({ extracts: [] });
  expect(u).toMatchObject({ inputTokens: 7, outputTokens: 9 });
});

it("does not retry or complete a truncated Groq stream after delivering content", async () => {
  const fetch = vi.fn(async () => new Response('data: {"choices":[{"delta":{"content":"{}"}}]}\n\n'));
  vi.stubGlobal("fetch", fetch);
  const seen: string[] = [];
  await expect(provider().json("system", {}, usage(), signal(), undefined, async content => { seen.push(content); })).rejects.toMatchObject({ code: "PROVIDER_RESPONSE" });
  expect(seen).toEqual(["{}"]);
  expect(fetch).toHaveBeenCalledTimes(1);
});
