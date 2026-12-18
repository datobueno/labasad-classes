import type { Provider,Evidence } from "../services/providers.js";
import type { Usage } from "../db/schema.js";
import type { ResearchContext } from "../services/research-context.js";
import { researchLimits, type ResearchLimits } from "../services/research-limits.js";
import { generateQueries } from "../services/query-generator.js";
import { executeSearch } from "../services/search-executor.js";
import { generateResponse } from "../services/response-generator.js";
import { isDocumentLookup, locatePassages, type SearchDocument } from "../services/document-search.js";

export async function investigate(provider:Provider,context:ResearchContext,usage:Usage,queries:string[],signal:AbortSignal,limits:ResearchLimits=researchLimits(),document?:SearchDocument){
  signal.throwIfAborted();
  if(document&&isDocumentLookup(context.question))return locatePassages(provider,document,context,usage,signal,limits);
  if(provider.mock)return {answer:[...context.coverage.warnings,"Modo de prueba: no se ha consultado ningún proveedor externo. Contexto del documento: "+(context.selectedText||context.document||"No hay un fragmento seleccionado con contexto disponible.").slice(0,500)].join("\n\n"),evidence:[] as Evidence[]};
  const plan=await generateQueries(provider,context,usage,signal,limits);
  signal.throwIfAborted();
  queries.push(...plan.queries);
  const {evidence,warnings}=await executeSearch(provider,queries,usage,signal,limits);
  signal.throwIfAborted();
  const result=await generateResponse(provider,context,evidence,warnings,plan.intent,usage,signal);
  signal.throwIfAborted();
  return {answer:result.answer,evidence:result.evidence};
}
