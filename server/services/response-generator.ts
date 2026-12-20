import { z } from "zod";
import type { Provider, Evidence } from "./providers.js";
import type { Usage } from "../db/schema.js";
import type { ResearchContext } from "./research-context.js";
import { loadPrompt } from "./prompts.js";
import { ApiError } from "../middleware/errors.js";

const synthesis = z.object({ answer: z.string().trim().min(1).max(16000), citations: z.array(z.number().int().positive()).max(5),
  sourceExplanations: z.array(z.object({number:z.number().int().positive(),explanation:z.string().trim().min(1).max(800)}).strict()).max(5).default([]),
}).strict();
export async function generateResponse(provider: Provider, context: ResearchContext, evidence: Evidence[], warnings: string[], intent: string, usage: Usage, signal: AbortSignal) {
  signal.throwIfAborted();
  const prompt = await loadPrompt("response-synthesis");
  const reference = { type: "integer", minimum: 1, maximum: Math.max(1, evidence.length) };
  const format = {
    type: "object", additionalProperties: false, required: ["answer", "citations", "sourceExplanations"],
    properties: {
      answer: { type: "string", minLength: 1, maxLength: 16000 },
      citations: { type: "array", items: reference, maxItems: evidence.length },
      sourceExplanations: { type: "array", maxItems: evidence.length, items: {
        type: "object", additionalProperties: false, required: ["number", "explanation"],
        properties: { number: reference, explanation: { type: "string", minLength: 1, maxLength: 800 } },
      } },
    },
  };
  const result = synthesis.parse(await provider.json(prompt.text, {
    ...context, intent, retrievalWarnings: warnings,
    evidence: evidence.map((item, index) => ({ number: index + 1, title: item.title, excerpt: item.excerpt })),
  }, usage, signal, format));
  const references = [...result.answer.matchAll(/\[(\d+)\]/g)].map(match => Number(match[1]));
  const malformedReference = [...result.answer.matchAll(/\[([^\]\n]*)\]/g)].some(match => /\d|source|fuente/i.test(match[1]) && !/^[1-9]\d*$/.test(match[1]));
  if ([...references, ...result.citations].some(index => index < 1 || index > evidence.length)
    || references.some(index => !result.citations.includes(index))
    || result.citations.some(index => !references.includes(index))
    || malformedReference
    || (evidence.length > 0 && references.length === 0)
    || /https?:\/\/|www\.|\]\(|<\/?(?:a|script)\b/i.test(result.answer)) {
    throw new ApiError(502, "INVALID_CITATIONS", "Model returned invalid source references");
  }
  const explanations=new Map(result.sourceExplanations.map(item=>[item.number,item.explanation]));
  if(explanations.size!==result.sourceExplanations.length
    ||result.sourceExplanations.some(item=>item.number>evidence.length)){
    throw new ApiError(502,"INVALID_SOURCE_EXPLANATIONS","Model returned incomplete or invalid source explanations");
  }
  // Persist the scope warning with the answer so reloaded conversations retain it.
  const notices = [...context.coverage.warnings, ...warnings];
  if (context.allowWeb && !evidence.length) notices.push("No se han recuperado fuentes externas con evidencia utilizable.");
  return { answer: [...new Set(notices), result.answer].join("\n\n"), promptVersion: prompt.version,
    evidence:evidence.map((item,index)=>({...item,explanation:explanations.get(index+1)
      ??"No se ha generado una explicación de esta fuente. Consulta el extracto para valorar su relación con la pregunta."})),
  };
}
