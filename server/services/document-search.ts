import { createHash } from "node:crypto";
import { sentenceRangeStream, type SentenceRange } from "./model-stream.js";
import { documentSentences, sentenceBlocks, sentenceSegmentationVersion, maxSentencesPerBlock } from "./document-sentences.js";
import type { DocumentPassage, ReviewBlock, DocumentReview } from "./research-progress.js";
import { extractionSchema, type PendingIdea } from "./document-selection.js";
import type { SourcePart } from "./document-reading.js";
import type { Provider, Evidence } from "./providers.js";
import type { Usage } from "../db/schema.js";
import type { ResearchContext } from "./research-context.js";
import type { ResearchLimits } from "./research-limits.js";
import { loadPrompt } from "./prompts.js";
import { ApiError } from "../middleware/errors.js";
import { currentResearch } from "./research-progress.js";

export type SearchDocument = { extractedText: string; pages: { page: number; startOffset: number; text: string }[] };
const normalize = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/gu, " ");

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
  const q = normalize(question).replace(/\b(se\s+)+se\b/g, "se").replace(/\bhabal\b/g, "habla")
    .replace(/\bextarcto(s?)\b/g, "extracto$1");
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
  const progress = currentResearch();
  progress?.phase("planning");
  const extractionPrompt = await loadPrompt("document-extraction");
  const overhead = Buffer.byteLength(extractionPrompt.text + context.question + context.selectedText, "utf8") + 4096;
  const budget = Math.min(3200, limits.documentChars, Math.floor((limits.maxInputTokens - overhead) / 6));
  if (budget < 1600) throw new ApiError(422, "CONTEXT_LIMIT", "El límite de contexto no permite revisar pasajes del documento.");
  const passages = documentSentences(document.extractedText, document.pages);
  const batches = sentenceBlocks(passages, budget);
  const key = createHash("sha256").update(JSON.stringify({ version: 4, segmentation: sentenceSegmentationVersion,
    icu: process.versions.icu, maxSentencesPerBlock, text: document.extractedText, pages: document.pages,
    question: context.question, selection: context.selectedText, model: provider.modelIdentity ?? "unknown",
    prompt: extractionPrompt.version, budget, outputTokens: limits.maxOutputTokens })).digest("hex");
  const blocks: ReviewBlock[] = batches.map((batch, index) => ({ id: `block-${index + 1}`,
    startSentenceId: batch.sentences[0].id, endSentenceId: batch.sentences.at(-1)!.id,
    newCount: batch.newCount, pages: [...new Set(batch.sentences.flatMap(sentence => sentence.parts.map(part => part.page)))],
    state: "pending", selectionComplete: false }));
  const resume = progress?.resume?.review;
  if (resume && (resume.version !== 4 || resume.key !== key || !resume.blocks
    || resume.blocks.length !== blocks.length || blocks.some(block => {
      const stored = resume.blocks!.find(item => item.id === block.id);
      return !stored || stored.startSentenceId !== block.startSentenceId || stored.endSentenceId !== block.endSentenceId
        || stored.newCount !== block.newCount || !Array.isArray(stored.pages) || stored.pages.join(",") !== block.pages.join(",")
        || !["pending", "running", "completed"].includes(stored.state) || typeof stored.selectionComplete !== "boolean"
        || (stored.state === "completed" && !stored.selectionComplete);
    }))) {
    throw new ApiError(409, "REVIEW_CHANGED", "El documento o la configuración han cambiado; inicia una revisión nueva.");
  }
  if (resume) {
    try {
      for (const idea of resume.pendingIdeas ?? []) {
        const block = blocks.find(block => block.id === idea.blockId);
        if (!block || resume.blocks!.find(item => item.id === block.id)!.state === "completed"
          || !Number.isSafeInteger(idea.contextStart) || !Number.isSafeInteger(idea.contextEnd)
          || idea.contextStart < 1 || idea.contextEnd < idea.contextStart || idea.contextEnd > passages.length) throw Error();
        const checked = extractionSchema.parse({ extracts: idea.ranges }).extracts;
        if (!checked.length || checked.some(range => range.startSentenceId < idea.contextStart || range.endSentenceId > idea.contextEnd)) throw Error();
      }
    } catch { throw new ApiError(409, "REVIEW_CHANGED", "El punto de continuación no coincide con los límites del documento."); }
  }
  const cached = await progress?.beginReview(key);
  const byId = new Map(passages.map(passage => [passage.id, passage]));
  const unique: DocumentPassage[] = [];
  let pending: PendingIdea[] = structuredClone(resume?.pendingIdeas ?? []);
  const workers = new AbortController(), reviewSignal = AbortSignal.any([signal, workers.signal]);

  function rangeParts(range: Pick<SentenceRange, "startSentenceId" | "endSentenceId">) {
    const selected = passages.slice(range.startSentenceId - 1, range.endSentenceId);
    if (!selected.length || selected[0].id !== range.startSentenceId || selected.at(-1)!.id !== range.endSentenceId
      || selected.some(sentence => sentence.lane !== selected[0].lane)) throw new ApiError(502, "INVALID_DOCUMENT_QUOTE", "Rango de frases inválido.");
    const parts: SourcePart[] = [];
    for (const part of selected.flatMap(sentence => sentence.parts)) {
      const prior = parts.at(-1);
      if (prior && prior.page === part.page && /^\s*$/.test(document.extractedText.slice(prior.endOffset, part.startOffset))) {
        prior.endOffset = part.endOffset; prior.text = document.extractedText.slice(prior.startOffset, prior.endOffset);
      } else parts.push({ ...part });
    }
    return parts;
  }
  function materialize(range: Pick<SentenceRange, "startSentenceId" | "endSentenceId"> & Partial<SentenceRange>, groupId: string): DocumentPassage {
    const first = byId.get(range.startSentenceId)!;
    const parts = rangeParts(range).map(part => ({ ...part,
      location: `Página ${part.page} · caracteres ${part.startOffset + 1}–${part.endOffset}` }));
    const startOffset = parts[0].startOffset, endOffset = parts.at(-1)!.endOffset;
    const pages = [...new Set(parts.map(part => part.page))];
    return { id: `${key}:${startOffset}:${endOffset}`, passageId: first.id, startOffset, endOffset,
      excerpt: parts.map(part => part.text).join("\n[…]\n"), parts, groupId, groupIds: [groupId],
      relation: range.relation ?? "direct", role: range.role ?? "explanation",
      location: `${pages.length > 1 ? "Páginas" : "Página"} ${pages.join(", ")}, párrafo ${first.paragraph} · caracteres ${startOffset + 1}–${endOffset}` };
  }
  async function publish(ranges: SentenceRange[], groupId: string) {
    reviewSignal.throwIfAborted();
    const items: DocumentPassage[] = [];
    for (const range of ranges) {
      const item = materialize(range, groupId);
      const prior = unique.find(existing => existing.id === item.id);
      if (prior) {
        const groupIds = [...new Set([...(prior.groupIds ?? [prior.groupId!]), groupId])];
        if (groupIds.length !== prior.groupIds?.length) {
          Object.assign(prior, { groupIds }); items.push({ ...prior });
        }
      } else {
        unique.push(item); items.push(item);
      }
    }
    if (items.length) await progress?.passageGroup(items);
  }

  function rebuild(review: DocumentReview): DocumentPassage[] | undefined {
    const restored: DocumentPassage[] = [];
    for (const item of review.passages) {
      const last = passages.find(sentence => sentence.endOffset === item.endOffset && sentence.lane === byId.get(item.passageId)?.lane);
      if (!last || byId.get(item.passageId)?.startOffset !== item.startOffset) return;
      const quote = materialize({ startSentenceId: item.passageId, endSentenceId: last.id,
        relation: item.relation, role: item.role }, item.groupId ?? `${key}:idea:${item.passageId}`);
      if (item.parts && JSON.stringify(item.parts.map(({ page, startOffset, endOffset }) => ({ page, startOffset, endOffset })))
        !== JSON.stringify(quote.parts!.map(({ page, startOffset, endOffset }) => ({ page, startOffset, endOffset })))) return;
      quote.groupIds = item.groupIds ?? [quote.groupId!];
      restored.push(quote);
    }
    return restored;
  }
  function answer() {
    const scope = `Búsqueda en todo el texto extraído. Extractos literales pertinentes para la pregunta. Pasajes candidatos para revisión temática: ${passages.length}; revisados por GPT OSS: ${passages.length}. Se ha revisado todo el texto por bloques, en varias llamadas internas cuando es necesario. Las citas se agrupan por ideas y la revisión completa no garantiza exhaustividad temática.`;
    if (!unique.length) return empty(`${scope}\n\nNo he encontrado extractos pertinentes entre los pasajes revisados.`);
    return empty([scope, ...unique.map((item, index) => `${index + 1}. ${item.location}\n«${item.excerpt}»`)].join("\n\n"));
  }
  if (resume) {
    const restored = rebuild(resume);
    if (!restored) throw new ApiError(409, "REVIEW_CHANGED", "Las citas guardadas no coinciden con el documento actual.");
    for (const item of restored) { unique.push(item); }
    await progress?.passageGroup(restored);
    for (const block of blocks) Object.assign(block, resume.blocks!.find(item => item.id === block.id), {
      state: resume.blocks!.find(item => item.id === block.id)!.state === "completed" ? "completed" : "pending" });
  }
  progress?.configureReview(blocks, { question: context.question, selectedText: context.selectedText, highlightIds: [] }, resume, document.pages.map(page => page.page));
  if (!resume && cached) {
    const restored = rebuild(cached);
    if (restored) {
      await progress?.passageGroup(restored);
      unique.push(...restored);
      for (const block of blocks) progress?.blockState(block.id, "completed", true);
      return answer();
    }
  }
  if (!passages.length) return empty("No he encontrado pasajes revisables en el texto extraído del documento.");
  const pendingChanged = () => progress?.pendingIdeas(pending);
  function groups(ranges: SentenceRange[], blockId: string, contextStart?: number, contextEnd?: number): PendingIdea[] {
    const result = new Map<string, SentenceRange[]>();
    for (const range of ranges) {
      const id = `${key}:${blockId}:idea:${range.groupId ?? `${range.startSentenceId}-${range.endSentenceId}`}`;
      const items = result.get(id) ?? [];
      if (!items.some(item => item.startSentenceId === range.startSentenceId && item.endSentenceId === range.endSentenceId)) items.push(range);
      result.set(id, items);
    }
    return [...result].map(([id, items]) => ({ id, blockId, ranges: items,
      contextStart: contextStart ?? Math.min(...items.map(item => item.startSentenceId)),
      contextEnd: contextEnd ?? Math.max(...items.map(item => item.endSentenceId)) }));
  }
  function needsContext(idea: PendingIdea) {
    return idea.ranges.some(range => range.needsBefore || range.needsAfter)
      || (idea.ranges.some(range => range.role === "introduction") && !idea.ranges.some(range => range.role === "explanation" || range.role === "conclusion"));
  }
  function completeGroup(idea: PendingIdea) {
    const size = idea.ranges[0].groupSize ?? 1;
    return idea.ranges.every(range => (range.groupSize ?? 1) === size) && idea.ranges.length === size;
  }
  async function review(batch: typeof passages, blockId: string, continuation?: PendingIdea): Promise<SentenceRange[]> {
    reviewSignal.throwIfAborted();
    const streamed: SentenceRange[] = [];
    const validate = (range: SentenceRange) => {
      const start = batch.findIndex(sentence => sentence.id === range.startSentenceId), end = batch.findIndex(sentence => sentence.id === range.endSentenceId);
      if (start < 0 || end < start || batch[end].id - batch[start].id !== end - start
        || batch[start].lane !== batch[end].lane || (range.groupId && !batch.some(sentence => sentence.id === range.groupId))) {
        throw new ApiError(502, "INVALID_DOCUMENT_QUOTE", "El rango o grupo no pertenece a las frases enviadas.");
      }
    };
    try {
      const ids = batch.map(sentence => sentence.id);
      const metadata = { groupId: { type: "integer", enum: ids }, groupSize: { type: "integer", minimum: 1, maximum: batch.length },
        relation: { type: "string", enum: ["direct", "comparative"] }, role: { type: "string", enum: ["introduction", "explanation", "conclusion"] },
        needsBefore: { type: "boolean" }, needsAfter: { type: "boolean" } };
      const result = extractionSchema.parse(await provider.json(extractionPrompt.text, {
        question: context.question, selectedText: context.selectedText,
        sentences: batch.map(({ id, text, lane, parts }) => ({ id, text, lane, pages: [...new Set(parts.map(part => part.page))] })),
        maxExtracts: batch.length,
        ...(continuation ? { continuationOf: continuation.ranges, instruction: "Reevalúa y devuelve todos los rangos de esta idea, con su desarrollo y conclusión; omítela si no es pertinente." } : {}),
      }, usage, reviewSignal, {
        type: "object", additionalProperties: false, required: ["extracts"],
        properties: { extracts: { type: "array", maxItems: batch.length, items: {
          type: "object", additionalProperties: false, required: ["startSentenceId", "endSentenceId", ...Object.keys(metadata)],
          properties: { startSentenceId: { type: "integer", enum: ids }, endSentenceId: { type: "integer", enum: ids }, ...metadata },
        } } },
      }, sentenceRangeStream(async range => {
        validate(range); streamed.push(range);
        if (streamed.length > batch.length) throw new ApiError(502, "INVALID_DOCUMENT_QUOTE", "Demasiados rangos para el bloque.");
        if (!continuation) for (const idea of groups(streamed, blockId)) {
          if (completeGroup(idea) && !needsContext(idea)) await publish(idea.ranges, idea.id);
        }
      })));
      if (result.extracts.length > batch.length) throw new ApiError(502, "INVALID_DOCUMENT_QUOTE", "Demasiados rangos para el bloque.");
      result.extracts.forEach(validate);
      for (const idea of groups(result.extracts, blockId)) if (!completeGroup(idea)) throw new ApiError(502, "INVALID_DOCUMENT_QUOTE", "El grupo de citas está incompleto.");
      return result.extracts;
    } catch (error) {
      if (continuation || !(error instanceof ApiError) || error.code !== "CONTEXT_LIMIT" || batch.length < 2) throw error;
      const middle = Math.ceil(batch.length / 2);
      return [...await review(batch.slice(0, middle), blockId), ...await review(batch.slice(batch.length > 2 ? middle - 1 : middle), blockId)];
    }
  }
  async function resolveIdea(idea: PendingIdea) {
    while (needsContext(idea)) {
      reviewSignal.throwIfAborted();
      let start = idea.contextStart, end = idea.contextEnd;
      const before = idea.ranges.some(range => range.needsBefore);
      const after = idea.ranges.some(range => range.needsAfter) || !before;
      let chars = passages.slice(start - 1, end).reduce((sum, sentence) => sum + sentence.text.length, 0), added = 0;
      for (let step = 0; step < 4; step++) {
        for (const direction of [before ? -1 : 0, after ? 1 : 0]) {
          if (!direction) continue;
          const next = byId.get(direction < 0 ? start - 1 : end + 1);
          if (!next || next.lane !== byId.get(start)!.lane || chars + next.text.length > budget || end - start + 1 >= maxSentencesPerBlock) continue;
          chars += next.text.length; added++;
          if (direction < 0) start--; else end++;
        }
      }
      if (!added) throw new ApiError(422, "INCOMPLETE_DOCUMENT_IDEA", "No se pudo completar una explicación dentro del contexto disponible. Se conservan las tarjetas y la cobertura parcial.");
      const selections = await review(passages.slice(start - 1, end), idea.blockId, idea);
      const replacements = groups(selections, idea.blockId, start, end);
      pending = pending.filter(item => item.id !== idea.id);
      for (const replacement of replacements) {
        if (needsContext(replacement)) pending.push(replacement);
        else await publish(replacement.ranges, replacement.id);
      }
      pendingChanged(); await progress?.flush();
      for (const replacement of replacements) if (needsContext(replacement)) await resolveIdea(replacement);
      return;
    }
    await publish(idea.ranges, idea.id);
    pending = pending.filter(item => item.id !== idea.id); pendingChanged();
  }
  const work = blocks.map((block, index) => ({ block, batch: batches[index] })).filter(({ block }) => block.state !== "completed");
  let nextBlock = 0;
  async function worker() {
    try {
      while (nextBlock < work.length) {
        reviewSignal.throwIfAborted();
        const { block, batch } = work[nextBlock++];
        progress?.blockState(block.id, "running");
        if (!block.selectionComplete) {
          pending = pending.filter(idea => idea.blockId !== block.id); pendingChanged();
          const selected = await review(batch.sentences, block.id);
          const ideas = groups(selected, block.id);
          for (const idea of ideas) {
            if (!completeGroup(idea)) throw new ApiError(502, "INVALID_DOCUMENT_QUOTE", "El grupo de citas está incompleto.");
            if (needsContext(idea)) pending.push(idea); else await publish(idea.ranges, idea.id);
          }
          pendingChanged(); block.selectionComplete = true;
          progress?.blockState(block.id, "running", true); await progress?.flush();
        }
        for (const idea of pending.filter(item => item.blockId === block.id)) await resolveIdea(idea);
        block.state = "completed";
        progress?.blockState(block.id, "completed", true); await progress?.flush();
      }
    } catch (error) { workers.abort(error); throw error; }
  }
  await Promise.allSettled(Array.from({ length: Math.min(provider.documentConcurrency ?? 2, work.length) }, () => worker()));
  reviewSignal.throwIfAborted(); signal.throwIfAborted();
  if (pending.length || blocks.some(block => block.state !== "completed")) throw new ApiError(422, "INCOMPLETE_DOCUMENT_IDEA", "La revisión conserva explicaciones pendientes.");
  await progress?.flush();
  return answer();
}
