import { afterEach, expect, it, vi } from "vitest";
import { initializeObservability, observeOperation } from "../services/observability.js";
import { makeProvider } from "../services/providers.js";

const { spans } = vi.hoisted(() => ({ spans: [] as any[] }));
vi.mock("@langfuse/otel", () => ({
  LangfuseSpanProcessor: class {
    onStart() {}
    onEnd(span: unknown) { spans.push(span); }
    async forceFlush() {}
    async shutdown() {}
  },
}));
afterEach(() => vi.unstubAllGlobals());

it("is opt-in and does not initialize for mock mode or incomplete configuration", async () => {
  expect(initializeObservability({})).toBeUndefined();
  expect(initializeObservability({ LANGFUSE_ENABLED: "true", RESEARCH_MODE: "mock" })).toBeUndefined();
  const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
  expect(initializeObservability({ LANGFUSE_ENABLED: "true", RESEARCH_MODE: "live" })).toBeUndefined();
  expect(await observeOperation("disabled", "span", {}, async () => 42)).toBe(42);
  expect(spans).toHaveLength(0);
  warning.mockRestore();
});

it("records linked provider spans, tokens and sanitized failures without content or credentials", async () => {
  const telemetry = initializeObservability({ LANGFUSE_ENABLED: "true", RESEARCH_MODE: "live",
    LANGFUSE_PUBLIC_KEY: "test-public", LANGFUSE_SECRET_KEY: "secret-credential", LANGFUSE_BASE_URL: "https://cloud.langfuse.com" });
  expect(telemetry).toBeDefined();
  const usage = { inputTokens: 0, outputTokens: 0, searchCalls: 0, scrapeCalls: 0 };
  const provider = makeProvider({ mode: "live", groqKey: "secret-groq", firecrawlKey: "secret-firecrawl" });
  vi.stubGlobal("fetch", vi.fn()
    .mockResolvedValueOnce(Response.json({ usage: { prompt_tokens: 17, completion_tokens: 9 }, choices: [{ message: { content: '{"private":"private-answer"}' } }] }))
    .mockResolvedValueOnce(Response.json({ success: true, data: { web: [{ url: "https://example.com/private-url", title: "private-title" }] } }))
    .mockResolvedValueOnce(Response.json({ success: true, data: { markdown: "private-excerpt" } }))
    .mockResolvedValueOnce(Response.json({ choices: [{ message: { content: "invalid-private-json" } }] })));
  try {
    await observeOperation("research", "span", { metadata: { researchId: "research-1" } }, async () => {
      await provider.json("private-system", { document: "private-document" }, usage, new AbortController().signal);
      const hits = await provider.search("private-query", usage, new AbortController().signal);
      await provider.scrape(hits[0], usage, new AbortController().signal);
      await expect(provider.json("private-system", {}, usage, new AbortController().signal)).rejects.toMatchObject({ code: "INVALID_MODEL_OUTPUT" });
      const failure = new Error("private-error-content");
      await expect(observeOperation("failed-operation", "tool", {}, async () => { throw failure; })).rejects.toBe(failure);
    });
    const root = spans.find(span => span.name === "research");
    const children = spans.filter(span => span !== root);
    expect(children).toHaveLength(5);
    for (const child of children) {
      expect(child.spanContext().traceId).toBe(root.spanContext().traceId);
      expect(child.parentSpanContext.spanId).toBe(root.spanContext().spanId);
    }
    const generation = spans.find(span => span.name === "gpt-oss");
    expect(generation.attributes["langfuse.observation.model.name"]).toBe("openai/gpt-oss-20b");
    expect(JSON.parse(generation.attributes["langfuse.observation.usage_details"])).toEqual({ input: 17, output: 9 });
    const exported = JSON.stringify(spans.map(span => ({ attributes: span.attributes, events: span.events })));
    expect(exported).not.toMatch(/private-|secret-/);
    expect(exported).toContain("INVALID_MODEL_OUTPUT");
    expect(exported).toContain("OPERATION_FAILED");
  } finally { await telemetry?.shutdown(); }
});
