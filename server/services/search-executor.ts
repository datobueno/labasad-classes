import type { Provider, Evidence, Hit } from "./providers.js";
import { publicUrl } from "./providers.js";
import type { Usage } from "../db/schema.js";
import type { ResearchLimits } from "./research-limits.js";
import { ApiError } from "../middleware/errors.js";

function canonicalUrl(value: string) {
  const safe = publicUrl(value);
  if (!safe) return null;
  const url = new URL(safe);
  for (const key of [...url.searchParams.keys()]) if (/^utm_|^(fbclid|gclid)$/i.test(key)) url.searchParams.delete(key);
  url.searchParams.sort();
  url.pathname = url.pathname.replace(/\/+$/, "") || "/";
  return url.href;
}
export async function executeSearch(provider: Provider, queries: string[], usage: Usage, signal: AbortSignal, limits: ResearchLimits) {
  const candidates = new Map<string, { hit: Hit; score: number }>();
  const warnings: string[] = [];
  for (const query of queries.slice(0, limits.maxQueries)) {
    signal.throwIfAborted();
    const seen = new Set<string>();
    for (const [rank, hit] of (await provider.search(query, usage, signal)).slice(0, limits.resultsPerQuery).entries()) {
      const url = canonicalUrl(hit.url);
      if (!url || seen.has(url)) continue;
      seen.add(url);
      const prior = candidates.get(url);
      if (prior) prior.score += 1 / (rank + 1);
      else candidates.set(url, { hit: { ...hit, url, title: (hit.title.trim() || url).slice(0, 300), description: hit.description.slice(0, 1000) }, score: 1 / (rank + 1) });
    }
  }
  // Reciprocal rank fusion gives a deterministic order without a third model call.
  const chosen = [...candidates.values()].sort((a, b) => b.score - a.score).slice(0, 5);
  const evidence: Evidence[] = [];
  let attempts = 0;
  for (const { hit } of chosen) {
    signal.throwIfAborted();
    let item: Evidence | null = null;
    if (attempts < limits.maxScrapes) {
      attempts++;
      try { item = await provider.scrape(hit, usage, signal); }
      catch (error) {
        signal.throwIfAborted();
        if (!(error instanceof ApiError) || !["PROVIDER_TIMEOUT", "PROVIDER_ERROR", "PROVIDER_QUOTA", "PROVIDER_RESPONSE"].includes(error.code)) throw error;
        warnings.push(`No se pudo extraer ${hit.url} (${error.code}); se utiliza el extracto de búsqueda disponible.`);
        // Do not continue spending credits after quota exhaustion.
        if (error.code === "PROVIDER_QUOTA") attempts = limits.maxScrapes;
      }
    }
    const raw = item?.excerpt?.trim() || hit.description.trim();
    if (!raw) continue;
    if (!item) warnings.push(`La fuente ${hit.url} solo contiene el extracto de búsqueda; no se ha verificado su página completa.`);
    if (item?.truncated || raw.length > limits.sourceChars) warnings.push(`La fuente ${hit.url} se ha limitado a ${limits.sourceChars} caracteres.`);
    evidence.push({ ...hit, siteName: item?.siteName || hit.siteName || new URL(hit.url).hostname.replace(/^www\./, ""),
      author: item?.author || hit.author || null, excerpt: raw.slice(0, limits.sourceChars) });
  }
  return { evidence, warnings };
}
