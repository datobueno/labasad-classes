import { z } from "zod";
import type { Provider } from "./providers.js";
import type { Usage } from "../db/schema.js";
import type { ResearchContext } from "./research-context.js";
import type { ResearchLimits } from "./research-limits.js";
import { loadPrompt } from "./prompts.js";
import { ApiError } from "../middleware/errors.js";

const plan = z.object({ intent: z.string().trim().min(1).max(1000), queries: z.array(z.string().trim().max(200)).max(20) }).strict();
function privateQuery(query: string) {
  return /[\w.+-]+@[\w.-]+\.[a-z]{2,}|https?:\/\/|(?:api[_ -]?key|password|contrase(?:ñ|n)a|bearer)\s*[:=]|\b\d{8}[A-Z]\b|\b(?:\d[ .()+-]*){9,}\b/i.test(query);
}
export async function generateQueries(provider: Provider, context: ResearchContext, usage: Usage, signal: AbortSignal, limits: ResearchLimits) {
  signal.throwIfAborted();
  const prompt = await loadPrompt("query-generation");
  const result = plan.parse(await provider.json(prompt.text, { ...context, limits: { maxQueries: limits.maxQueries } }, usage, signal, {
    type: "object", additionalProperties: false, required: ["intent", "queries"],
    properties: {
      intent: { type: "string", minLength: 1, maxLength: 1000 },
      queries: { type: "array", maxItems: limits.maxQueries, items: { type: "string", minLength: 1, maxLength: 200 } },
    },
  }));
  const seen = new Set<string>();
  const queries = result.queries.filter(query => {
    const key = query.normalize("NFKC").replace(/\s+/g, " ").toLocaleLowerCase();
    if (!key || privateQuery(query) || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, limits.maxQueries);
  if (context.allowWeb && !queries.length) throw new ApiError(422, "NO_SAFE_QUERY", "No safe public query could be generated");
  return { intent: result.intent, queries: context.allowWeb ? queries : [], promptVersion: prompt.version };
}
