// Explicit, bounded smoke test. Never loads or prints credential files.
import assert from "node:assert/strict";
import { makeProvider } from "../services/providers.js";
import { buildResearchContext } from "../services/research-context.js";
import { researchLimits } from "../services/research-limits.js";
import { investigate } from "../agents/research.js";

if (!process.env.GROQ_API_KEY || !process.env.FIRECRAWL_API_KEY) {
  console.log("SKIP: GROQ_API_KEY and FIRECRAWL_API_KEY are required in the process environment.");
} else {
  const text = "Solar photovoltaic generation is intermittent. Batteries can store surplus energy for later use.";
  const limits = { ...researchLimits(), maxQueries: 1, resultsPerQuery: 2, maxScrapes: 1, sourceChars: 4000, retries: 0 };
  const context = buildResearchContext({ id: "public-smoke-test", position: 0, title: "Public energy research", authors: "", folderId: null,
    filePath: "unused.txt", mimeType: "text/plain", extractedText: text, pages: [{ page: 1, startOffset: 0, text }],
    extractionStatus: "ready", size: text.length, createdAt: "", updatedAt: "" },
  { question: "¿Qué evidencia pública respalda el uso descrito de baterías?", selectedText: "", allowWeb: true }, [], [], limits);
  const provider = makeProvider({ mode: "live", groqKey: process.env.GROQ_API_KEY, firecrawlKey: process.env.FIRECRAWL_API_KEY, limits });
  const usage = { inputTokens: 0, outputTokens: 0, searchCalls: 0, scrapeCalls: 0 }, queries: string[] = [];
  const result = await investigate(provider, context, usage, queries, AbortSignal.timeout(limits.requestTimeoutMs), limits);
  assert.equal(queries.length, 1);
  assert.ok(result.answer.trim());
  assert.ok(result.evidence.length > 0, "No usable external evidence was returned");
  assert.ok(usage.searchCalls <= 1 && usage.scrapeCalls <= 1);
  console.log("PASS: live GPT-OSS → Firecrawl → GPT-OSS with validated citations.", { queries: queries.length, websources: result.evidence.length, usage });
}
