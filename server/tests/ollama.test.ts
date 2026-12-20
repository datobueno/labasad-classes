import { afterEach, describe, expect, it, vi } from "vitest";
import { makeProvider } from "../services/providers.js";
import { usage, limits } from "./research-fixtures.js";

const signal = () => new AbortController().signal;
const reply = (content = "{}", extra = {}) => new Response(JSON.stringify({
  done: true, done_reason: "stop", message: { content }, prompt_eval_count: 100, eval_count: 20, ...extra,
}));
const provider = () => makeProvider({ mode: "live", modelProvider: "ollama" });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("local GPT-OSS adapter", () => {
  it("passes the requested output schema to Ollama and exposes local time budgets", async () => {
    const fetch = vi.fn().mockResolvedValue(reply('{"answer":"valid","citations":[],"sourceExplanations":[]}'));
    vi.stubGlobal("fetch", fetch);
    const p = provider();
    const format = { type: "object", properties: { answer: { type: "string" } } };
    await p.json("system", {}, usage(), signal(), format);
    expect(JSON.parse(fetch.mock.calls[0][1].body).format).toEqual(format);
    expect(p.limits).toMatchObject({ providerTimeoutMs: 300000, requestTimeoutMs: 660000 });
    expect(makeProvider({ mode: "live" }).limits).toMatchObject({ providerTimeoutMs: 25000, requestTimeoutMs: 150000 });
    expect(makeProvider({ mode: "live", modelProvider: "ollama", limits: limits() }).limits).toEqual(limits());
  });
  it("preserves prompts, content and output budget, accounts tokens and never sends credentials", async () => {
    const fetch = vi.fn().mockResolvedValue(reply('{"answer":"valid"}'));
    vi.stubGlobal("fetch", fetch);
    const u = usage();
    const p = makeProvider({ mode: "live", modelProvider: "ollama", groqKey: "must-not-be-sent" });
    expect(await p.json("Original system", { document: "Complete original context" }, u, signal())).toEqual({ answer: "valid" });
    const [url, options] = fetch.mock.calls[0];
    expect(url).toBe("http://127.0.0.1:11434/api/chat");
    expect(options.headers).toEqual({ "Content-Type": "application/json" });
    expect(options.redirect).toBe("error");
    expect(JSON.parse(options.body)).toEqual({
      model: "gpt-oss:20b", stream: false, format: "json", think: "low", keep_alive: "2m", truncate: false, shift: false,
      messages: [{ role: "system", content: "Original system" }, { role: "user", content: JSON.stringify({ document: "Complete original context" }) }],
      options: { temperature: 0.2, num_ctx: 8192, num_predict: limits().maxOutputTokens },
    });
    expect(u).toMatchObject({ inputTokens: 100, outputTokens: 20, searchCalls: 0, scrapeCalls: 0 });
  });

  it("sends complete input with bounded memory and prohibits truncation or context shifting", async () => {
    const fetch = vi.fn().mockImplementation(async () => reply());
    vi.stubGlobal("fetch", fetch);
    const document = "á".repeat(15000), p = provider();
    await p.json("system", { document }, usage(), signal());
    const body = JSON.parse(fetch.mock.calls[0][1].body);
    expect(body.messages[1].content).toBe(JSON.stringify({ document }));
    expect(body.options.num_ctx).toBe(8192);
    expect(body).toMatchObject({ truncate: false, shift: false });
    await expect(p.json("system", { document: "x".repeat(100000) }, usage(), signal())).rejects.toMatchObject({ code: "CONTEXT_LIMIT" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("reports an actual local context overflow without retrying or dropping document text", async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: "prompt too long for context length" }), { status: 400 }));
    vi.stubGlobal("fetch", fetch);
    await expect(provider().json("system", { document: "Complete document" }, usage(), signal())).rejects.toMatchObject({ code: "CONTEXT_LIMIT", status: 422 });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetch.mock.calls[0][1].body).messages[1].content).toContain("Complete document");
  });

  it("serializes local calls and removes cancelled queued work", async () => {
    let release!: () => void;
    const fetch = vi.fn(async () => { await new Promise<void>(resolve => { release = resolve; }); return reply(); });
    vi.stubGlobal("fetch", fetch);
    const p = provider(), controller = new AbortController();
    const first = p.json("system", {}, usage(), signal());
    const second = p.json("system", {}, usage(), controller.signal);
    const rejected = expect(second).rejects.toMatchObject({ name: "AbortError" });
    expect(fetch).toHaveBeenCalledTimes(1);
    controller.abort();
    await rejected;
    release();
    await first;
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("keeps cancellation and timeout behavior without falling back to Groq", async () => {
    const fetch = vi.fn(async (_url, options) => new Promise((_resolve, reject) => {
      options.signal.addEventListener("abort", () => reject(options.signal.reason), { once: true });
    }));
    vi.stubGlobal("fetch", fetch);
    const controller = new AbortController();
    const pending = provider().json("system", {}, usage(), controller.signal);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    const p = makeProvider({ mode: "live", modelProvider: "ollama", limits: { ...limits(), providerTimeoutMs: 10 } });
    await expect(p.json("system", {}, usage(), signal())).rejects.toMatchObject({ code: "PROVIDER_TIMEOUT" });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it.each([
    [() => reply("invalid"), "INVALID_MODEL_OUTPUT"],
    [() => reply("{}", { done_reason: "length" }), "MODEL_OUTPUT_LIMIT"],
    [() => reply("{}", { prompt_eval_count: -1 }), "PROVIDER_RESPONSE"],
    [() => new Response("broken"), "PROVIDER_RESPONSE"],
    [() => new Response("private server details", { status: 500 }), "PROVIDER_ERROR"],
  ])("rejects invalid local output or failure safely", async (response, code) => {
    const fetch = vi.fn().mockImplementation(async () => response());
    vi.stubGlobal("fetch", fetch);
    await expect(provider().json("system", {}, usage(), signal())).rejects.toMatchObject({ code, message: expect.not.stringContaining("private server details") });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each(["https://example.com", "http://192.168.1.2:11434", "http://localhost:11434/path", "http://user:pass@localhost:11434"])("rejects nonlocal or ambiguous origins: %s", ollamaBaseUrl => {
    expect(() => makeProvider({ mode: "live", modelProvider: "ollama", ollamaBaseUrl })).toThrow("loopback origin");
  });

  it("keeps mock calls offline and does not replace Firecrawl in the app", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const mock = makeProvider({ mode: "mock", modelProvider: "ollama" });
    expect(mock.mock).toBe(true);
    expect(await mock.search("query", usage(), signal())).toEqual([]);
    await expect(provider().search("query", usage(), signal())).rejects.toMatchObject({ code: "PROVIDER_NOT_CONFIGURED" });
    expect(fetch).not.toHaveBeenCalled();
  });
});

it("delivers an Ollama identifier before the final frame and requires a terminal envelope", async () => {
  let transport!: ReadableStreamDefaultController<Uint8Array>;
  const encode = (data: unknown) => new TextEncoder().encode(JSON.stringify(data) + "\n");
  const fetch = vi.fn(async (_url: string, _options: RequestInit) => new Response(new ReadableStream({ start(controller) { transport = controller; } })));
  vi.stubGlobal("fetch", fetch);
  const chunks: string[] = [], u = usage();
  const p = provider();
  const result = p.json("system", {}, u, signal(), {}, async content => { chunks.push(content); });
  await vi.waitFor(() => expect(transport).toBeDefined());
  transport.enqueue(encode({ done: false, message: { content: '{"extracts":[{"passageId":1}]}' } }));
  await vi.waitFor(() => expect(chunks).toHaveLength(1));
  expect(JSON.parse(String(fetch.mock.calls[0][1].body)).stream).toBe(true);
  transport.enqueue(encode({ done: true, done_reason: "stop", message: { content: "" }, prompt_eval_count: 7, eval_count: 9 }));
  transport.close();
  expect(await result).toEqual({ extracts: [{ passageId: 1 }] });
  expect(u).toMatchObject({ inputTokens: 7, outputTokens: 9 });
});

it("does not accept an interrupted Ollama stream as a completed JSON response", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ done: false, message: { content: '{"extracts":[]}' } }) + "\n")));
  await expect(provider().json("system", {}, usage(), signal(), {}, async () => {})).rejects.toMatchObject({ code: "PROVIDER_RESPONSE" });
});
