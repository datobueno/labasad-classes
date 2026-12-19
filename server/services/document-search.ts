import { z } from "zod";
import type { Provider, Evidence } from "./providers.js";
import type { Usage } from "../db/schema.js";
import type { ResearchContext } from "./research-context.js";
import type { ResearchLimits } from "./research-limits.js";
import { loadPrompt } from "./prompts.js";
import { ApiError } from "../middleware/errors.js";

export type SearchDocument = { extractedText: string; pages: { page: number; startOffset: number; text: string }[] };
const normalize = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/gu, " ");

// Preserve explicitly requested wording even if query generation replaces it with synonyms.
function requestedTerms(question: string, selectedText: string) {
  const quoted = [...question.matchAll(/["“«]([^"”»]{1,100})["”»]/gu)].map(match => match[1]);
  const topic = question.match(/(?:\b(?:sobre|acerca de|hable de|habla de|hablan de|menciona|about|discuss)\s+)(.+?)(?:\s+(?:en|de)\s+(?:este|el)\s+(?:doc(?:umento)?|texto))?[?.!]*$/iu)?.[1]?.trim();
  return [...quoted, ...(topic && topic.length <= 100 ? [topic] : []),
    ...(/\b(?:esto|this)\b/iu.test(question) && selectedText.trim().length <= 100 ? [selectedText.trim()] : [])].filter(Boolean);
}

// Conservative noun/adjective variants, rather than unrestricted prefix matching.
export function relatedTerms(terms: string[]) {
  return [...new Set(terms.flatMap(term => {
    const value = normalize(term).trim();
    if (/^[\p{L}]{5,}ism$/u.test(value)) return [term, value.slice(0, -3) + "ic", value.slice(0, -3) + "ically"];
    if (/^[\p{L}]{5,}ismo$/u.test(value)) return [term, ...["ico", "ica", "icos", "icas"].map(suffix => value.slice(0, -4) + suffix)];
    return [term];
  }))];
}

// Explicit location requests use the active document even when web permission is enabled.
export function isDocumentLookup(question: string) {
  const q = normalize(question).replace(/\b(se\s+)+se\b/g, "se").replace(/\bhabal\b/g, "habla");
  return /\b(en que (?:partes?|paginas?|parrafos?|seccion(?:es)?|fragmentos?)|donde (?:se )?(?:habl[ae]n?|mencion[ae]n?|trat[ae]n?|apare(?:ce|zca)n?|dice|diga|expli(?:ca|que))|(?:busca|buscar|localiza|localizar|encuentra|encontrar|extrae|extraer|extrer|muestra|mostrar|dame).{0,55}\b(?:partes?|paginas?|parrafos?|seccion(?:es)?|extractos?|citas?|pasajes?|fragmentos?|menciones?|referencias?))\b/.test(q)
    || /\bque (?:partes?|paginas?|parrafos?|seccion(?:es)?).{0,60}\b(?:habl[ae]n?|mencion[ae]n?|trat[ae]n?|documento)\b/.test(q)
    || /\b(?:where|which (?:parts?|pages?|sections?)).{0,80}\b(?:discuss(?:es)?|mentions?|talks?|document|text)\b|\b(?:find|extract|show).{0,45}\b(?:quotes?|passages?|excerpts?)\b/.test(q);
}

/** Literal matches are evidence themselves; the model must not discard repetitions. */
export function literalPassages(text: string, terms: string[]) {
  const patterns = [...new Set(terms.map(term => normalize(term).trim()).filter(Boolean))].map(term => {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const pattern = escaped.replace(/[aeiou]/g, vowel => ({ a: "[aáàâä]", e: "[eéèêë]", i: "[iíìîï]", o: "[oóòôö]", u: "[uúùûü]" })[vowel]!).replace(/\s+/g, "\\s+");
    return new RegExp(`${/^[\p{L}\p{N}_]/u.test(term) ? "(?<![\\p{L}\\p{N}_])" : ""}${pattern}${/[\p{L}\p{N}_]$/u.test(term) ? "(?![\\p{L}\\p{N}_])" : ""}`, "giu");
  });
  const extracts: { start: number; end: number; paragraph: number; quote: string }[] = [];
  let paragraph = 0;
  for (const block of text.matchAll(/[^\r\n]+(?:\r?\n(?![\t ]*\r?\n)[^\r\n]+)*/g)) {
    paragraph++;
    for (const pattern of patterns) {
      for (const match of block[0].matchAll(pattern)) {
        // A short, exact context around every occurrence, even in long PDF paragraphs.
        let from = block[0].length <= 1600 ? 0 : Math.max(0, match.index! - 600);
        let to = block[0].length <= 1600 ? block[0].length : Math.min(block[0].length, match.index! + match[0].length + 600);
        // Do not start/end a context window in the middle of a word.
        while (from > 0 && from < match.index! && /\S/u.test(block[0][from - 1])) from++;
        while (to < block[0].length && to > match.index! + match[0].length && /\S/u.test(block[0][to])) to--;
        const start = block.index! + from, end = block.index! + to;
        extracts.push({ start, end, paragraph, quote: text.slice(start, end) });
      }
    }
  }
  // Nearby occurrences share a card when their combined context fits in one quote.
  const merged: typeof extracts = [];
  for (const item of extracts.sort((a, b) => a.start - b.start || a.end - b.end)) {
    const prior = merged.at(-1);
    if (prior && prior.paragraph === item.paragraph && item.start <= prior.end && Math.max(prior.end, item.end) - prior.start <= 1600) {
      prior.end = Math.max(prior.end, item.end);
      prior.quote = text.slice(prior.start, prior.end);
    } else merged.push(item);
  }
  return merged;
}

function passageLocation(document: SearchDocument, start: number, end: number, paragraph: number) {
  const pages = document.pages.filter(page => page.startOffset < end && page.startOffset + page.text.length > start);
  return pages.length ? `Página${pages.length > 1 ? "s" : ""} ${pages.map(page => page.page).join(", ")}, párrafo ${paragraph}` : `Párrafo ${paragraph}`;
}

const querySchema = z.object({ terms: z.array(z.string().trim().min(1).max(100)).max(8) }).strict();
const extractionSchema = z.object({ extracts: z.array(z.object({
  passageId: z.number().int().positive(),
}).strict()).max(8) }).strict();

export function retrievePassages(text: string, terms: string[], budget: number, reviewAll = false) {
  const needles = [...new Set(terms.map(normalize).filter(Boolean))];
  const candidates: { id: number; text: string; startOffset: number; paragraph: number; score: number }[] = [];
  let paragraph = 0;
  // Keep exact source offsets, including when a long paragraph needs overlapping windows.
  for (const match of text.matchAll(/[^\r\n]+(?:\r?\n(?![\t ]*\r?\n)[^\r\n]+)*/g)) {
    paragraph++;
    for (let offset = 0; offset < match[0].length; offset += 1400) {
      const value = match[0].slice(offset, offset + 1600), normalized = normalize(value);
      const score = needles.reduce((sum, term, index) => {
        const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const left = /^[\p{L}\p{N}_]/u.test(term) ? "(?<![\\p{L}\\p{N}_])" : "";
        const right = /[\p{L}\p{N}_]$/u.test(term) ? "(?![\\p{L}\\p{N}_])" : "";
        return sum + (new RegExp(left + escaped + right, "u").test(normalized) ? needles.length - index : 0);
      }, 0);
      candidates.push({ id: 0, text: value, startOffset: match.index! + offset, paragraph, score });
      if (offset + 1600 >= match[0].length) break;
    }
  }
  const eligible = reviewAll ? candidates : candidates.filter(item => item.score > 0);
  let chars = 0;
  const passages = eligible.sort((a, b) => b.score - a.score || a.startOffset - b.startOffset)
    .filter(item => {
      if (chars + item.text.length > budget) return false;
      chars += item.text.length;
      return true;
    }).sort((a, b) => a.startOffset - b.startOffset)
    .map((item, index) => ({ ...item, id: index + 1 }));
  return { passages, totalCandidates: eligible.length };
}

export async function locatePassages(provider: Provider, document: SearchDocument, context: ResearchContext,
  usage: Usage, signal: AbortSignal, limits: ResearchLimits) {
  signal.throwIfAborted();
  const empty = (answer: string) => ({ answer, evidence: [] as Evidence[] });
  if (provider.mock) return empty("Modo de prueba: la búsqueda documental con GPT OSS requiere el modo live; no se han consultado proveedores externos.");
  if (!document.extractedText.trim()) return empty("El documento activo no contiene texto extraíble para buscar pasajes.");
  const queryPrompt = await loadPrompt("document-query");
  const generated = querySchema.parse(await provider.json(queryPrompt.text, {
    question: context.question, selectedText: context.selectedText,
  }, usage, signal));
  const terms = [...new Set([...requestedTerms(context.question, context.selectedText), ...generated.terms])];
  signal.throwIfAborted();
  if (!terms.length) return empty("No he podido identificar el tema que quieres localizar. Indica un término o concepto concreto del documento.");
  const searchTerms = relatedTerms(terms);
  const literal = literalPassages(document.extractedText, searchTerms).map(item => ({
    ...item, location: passageLocation(document, item.start, item.end, item.paragraph),
  }));
  const extractionPrompt = await loadPrompt("document-extraction");
  // The provider conservatively bounds input tokens by UTF-8 bytes. Leave room for JSON and instructions.
  const overhead = Buffer.byteLength(extractionPrompt.text + context.question + context.selectedText, "utf8") + 4096;
  const budget = Math.min(3200, limits.documentChars, Math.floor((limits.maxInputTokens - overhead) / 6));
  if (budget < 1600) throw new ApiError(422, "CONTEXT_LIMIT", "El límite de contexto no permite revisar pasajes del documento.");
  const { passages, totalCandidates } = retrievePassages(document.extractedText, searchTerms, Infinity, true);
  if (!passages.length) return empty("No he encontrado pasajes con los términos buscados en el texto extraído del documento. Esto no descarta que el tema aparezca expresado de otra forma.");
  // Split rejected batches without dropping candidate passages or changing their IDs.
  async function review(batch: typeof passages): Promise<z.infer<typeof extractionSchema>["extracts"]> {
    signal.throwIfAborted();
    try {
      const result = extractionSchema.parse(await provider.json(extractionPrompt.text, {
        question: context.question, selectedText: context.selectedText,
        passages: batch.map(({ id, text }) => ({ id, text })),
      }, usage, signal));
      if (result.extracts.some(item => !batch.some(p => p.id === item.passageId))) {
        throw new ApiError(502, "INVALID_DOCUMENT_QUOTE", "GPT OSS seleccionó un pasaje que no existe entre los enviados.");
      }
      return result.extracts;
    } catch (error) {
      if (!(error instanceof ApiError) || error.code !== "CONTEXT_LIMIT" || batch.length < 2) throw error;
      const middle = Math.ceil(batch.length / 2);
      const first = await review(batch.slice(0, middle));
      const second = await review(batch.slice(middle));
      return [...first, ...second];
    }
  }
  // Bound each request proactively instead of waiting for Groq to reject a full review.
  const extracts: z.infer<typeof extractionSchema>["extracts"] = [];
  let batch: typeof passages = [], chars = 0;
  for (const passage of passages) {
    if (batch.length && chars + passage.text.length > budget) {
      extracts.push(...await review(batch));
      batch = []; chars = 0;
    }
    batch.push(passage); chars += passage.text.length;
  }
  if (batch.length) extracts.push(...await review(batch));
  const result = { extracts };
  signal.throwIfAborted();
  const verified = result.extracts.map(item => {
    const passage = passages.find(p => p.id === item.passageId);
    if (!passage) {
      throw new ApiError(502, "INVALID_DOCUMENT_QUOTE", "GPT OSS seleccionó un pasaje que no existe entre los enviados.");
    }
    // The model selects IDs; quoted text always comes directly from the source.
    const start = passage.startOffset, end = start + passage.text.length;
    const location = passageLocation(document, start, end, passage.paragraph);
    return { start, end, quote: document.extractedText.slice(start, end), location };
  }).sort((a, b) => a.start - b.start);
  const combined = [...literal, ...verified.filter(item => !literal.some(prior => item.start < prior.end && item.end > prior.start))].sort((a, b) => a.start - b.start);
  const unique = combined.filter((item, index) => !combined.slice(0, index).some(prior => prior.start === item.start && prior.end === item.end));
  const scope = `Búsqueda en todo el texto extraído. Términos y variantes: ${searchTerms.join(", ")}. ${literal.length} pasajes con coincidencias de esos términos, conservados literalmente. Pasajes candidatos para revisión temática: ${totalCandidates}; revisados por GPT OSS: ${passages.length}. Se ha revisado todo el texto por bloques, en varias llamadas internas cuando es necesario. Las coincidencias de términos se incluyen sin selección del modelo; la selección temática es de hasta 8 citas por bloque y no garantiza exhaustividad.`;
  if (!unique.length) return empty(`${scope}\n\nNo he encontrado extractos pertinentes entre los pasajes revisados.`);
  return empty([scope, ...unique.map((item, index) => `${index + 1}. ${item.location} · caracteres ${item.start + 1}–${item.end}\n«${item.quote}»`)].join("\n\n"));
}
