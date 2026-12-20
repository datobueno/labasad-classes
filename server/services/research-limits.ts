import { z } from "zod";

// Hard ceilings keep configuration changes within the workflow's consumption budget.
const integer = (fallback: number, max: number, min = 1) => z.coerce.number().int().min(min).max(max).default(fallback);
const schema = z.object({
  maxQueries: integer(3, 3),
  resultsPerQuery: integer(10, 10),
  maxScrapes: integer(5, 5, 0),
  documentChars: integer(32000, 64000),
  highlightChars: integer(8000, 16000),
  historyChars: integer(8000, 16000),
  sourceChars: integer(7000, 10000),
  maxInputTokens: integer(100000, 120000),
  maxOutputTokens: integer(4096, 8192),
  providerTimeoutMs: integer(25000, 60000),
  requestTimeoutMs: integer(150000, 300000),
  retries: integer(1, 2, 0),
});
export type ResearchLimits = z.infer<typeof schema>;
export function researchLimits(env: NodeJS.ProcessEnv = process.env, modelProvider = env.RESEARCH_MODEL_PROVIDER): ResearchLimits {
  // Local inference includes loading the model on the user's machine.
  const selected = modelProvider === "ollama" ? schema.extend({
    providerTimeoutMs: integer(300000, 600000),
    requestTimeoutMs: integer(660000, 900000),
  }) : schema;
  return selected.parse({
    maxQueries: env.RESEARCH_MAX_QUERIES, resultsPerQuery: env.RESEARCH_RESULTS_PER_QUERY,
    maxScrapes: env.RESEARCH_MAX_SCRAPES, documentChars: env.RESEARCH_DOCUMENT_CHARS,
    highlightChars: env.RESEARCH_HIGHLIGHT_CHARS, historyChars: env.RESEARCH_HISTORY_CHARS,
    sourceChars: env.RESEARCH_SOURCE_CHARS, maxInputTokens: env.RESEARCH_MAX_INPUT_TOKENS,
    maxOutputTokens: env.RESEARCH_MAX_OUTPUT_TOKENS, providerTimeoutMs: env.RESEARCH_PROVIDER_TIMEOUT_MS,
    requestTimeoutMs: env.RESEARCH_TIMEOUT_MS, retries: env.RESEARCH_RETRIES,
  });
}
