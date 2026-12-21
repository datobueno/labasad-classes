import type { Usage } from "../db/schema.js";
import type { EmbeddingModel } from "./nomic.js";
import type { SearchDocument } from "./document-search.js";
import { isDocumentLookup } from "./document-search.js";
import type { SourcePart } from "./document-reading.js";
import type { ResearchContext } from "./research-context.js";
import { currentResearch, withResearch, type DocumentPassage } from "./research-progress.js";
import { ModelQueue } from "./model-queue.js";
import { ApiError } from "../middleware/errors.js";
import { chunkBytes, digest, documentFingerprint, prepareNomicDocument, words, normalizeSearch, type PreparedChunk } from "./nomic-preparation.js";
import { buildLexicalIndex, lexicalSearch } from "./nomic-lexical.js";
import type { IndexSnapshot, NomicIndexStore } from "./nomic-index-store.js";

const batchSize = 8, maxResults = 8, candidateLimit = 40;
// Pilot retrieval gates, never a probability or a validation of an answer.
const minSemanticScore = 0.52, maxSemanticGap = 0.06;
const maxCacheBytes = 24 * 1024 * 1024, maxCacheEntries = 8;
export const retrievalVersion = 3;
const stopwords = new Set("a al algo algunas algunos ante como con cual cuando de del desde donde el ella ellas ellos en entre era es esa esas ese eso esos esta estan estar estas este esto estos encuentra encontrar encuentra extracto extractos fragmento fragmentos fue ha hay la las le les lo los me menciona mi muestra no nos o para pasaje pasajes por porque puedo que quien se si sin sobre son su sus te texto tiene todo un una unas uno unos y ya busca buscar dame extrae extraer cita citas documento this that these those the a an and are as at be been by can could do does explain find for from has have how i in into is it its me of on or our passage passages please quote quotes retrieve search show some text their them there they to was were what when where which who why with would you your".split(" "));
stopwords.add("contexto");
export function semanticQuery(question: string, selectedText: string) {
  let topic = question.trim()
    .replace(/^(?:por favor[,\s]*)?(?:busca(?:r)?|encuentra|encontrar|extrae(?:r)?|muestra|mostrar|dame)\s+(?:(?:los?|las?|unos?|unas?)\s+)?(?:extractos?|citas?|pasajes?|fragmentos?|referencias?)\s*(?:(?:relacionad[oa]s?\s+con|acerca de|sobre|de)\s+)?/iu, "")
    .replace(/^(?:please\s+)?(?:find|retrieve|show|extract|search for)\s+(?:me\s+)?(?:the\s+)?(?:quotes?|excerpts?|passages?|extracts?)\s*(?:(?:about|on|regarding|related to)\s+)?/iu, "")
    .replace(/\s+(?:en (?:este|el) documento|in (?:this|the) document)[.?!]?$/iu, "").trim();
  if (selectedText && /^(?:esto|eso|ello|lo seleccionado|este concepto|this|that|it)[.?!]?$/iu.test(topic)) return selectedText.trim();
  if (selectedText) topic = topic.replace(/\b(?:esto|eso|ello|this|that|it)\b/giu, selectedText.trim());
  if (!topic && selectedText) return selectedText.trim();
  return (topic || question.trim()) + (selectedText && !topic.includes(selectedText.trim()) ? `\nContexto: ${selectedText}` : "");
}
export function semanticChunks(document: SearchDocument): PreparedChunk[] {
  return prepareNomicDocument(document).filter(chunk => !(["bibliography", "layout", "heading"] as string[]).includes(chunk.lane));
}

export function materializeNomicPassage(document: SearchDocument, parts: SourcePart[], paragraph: number, passageId: number, key: string): DocumentPassage {
  const recovered: (SourcePart & { location: string })[] = [];
  for (const part of parts) {
    if (part.startOffset < 0 || part.endOffset <= part.startOffset || part.endOffset > document.extractedText.length
      || document.extractedText.slice(part.startOffset, part.endOffset) !== part.text
      || (document.pages.length && !document.pages.some(page => page.page === part.page && part.startOffset >= page.startOffset && part.endOffset <= page.startOffset + page.text.length)))
      throw new ApiError(409, "NOMIC_SOURCE_CHANGED", "El pasaje no coincide con la versión original del documento.");
    const prior = recovered.at(-1);
    if (prior && prior.page === part.page && prior.endOffset <= part.startOffset
      && /^\s*$/.test(document.extractedText.slice(prior.endOffset, part.startOffset))) {
      prior.endOffset = part.endOffset;
      prior.text = document.extractedText.slice(prior.startOffset, prior.endOffset);
      prior.location = `Página ${prior.page} · caracteres ${prior.startOffset + 1}–${prior.endOffset}`;
    } else recovered.push({ ...part, text: document.extractedText.slice(part.startOffset, part.endOffset),
      location: `Página ${part.page} · caracteres ${part.startOffset + 1}–${part.endOffset}` });
  }
  if (!recovered.length) throw new ApiError(409, "NOMIC_SOURCE_CHANGED", "El pasaje no contiene posiciones originales.");
  const startOffset = recovered[0].startOffset, endOffset = recovered.at(-1)!.endOffset;
  const pages = [...new Set(recovered.map(part => part.page))];
  return { id: `${key}:${digest(recovered.map(part => [part.page, part.startOffset, part.endOffset]))}`, passageId,
    startOffset, endOffset, parts: recovered, excerpt: recovered.map(part => part.text).join("\n[…]\n"),
    location: `${pages.length > 1 ? "Páginas" : "Página"} ${pages.join(", ")}, párrafo ${paragraph} · caracteres ${startOffset + 1}–${endOffset}` };
}

type Index = IndexSnapshot & { vectorMap: Map<number, Float32Array>; bytes: number };
export type SearchOptions = { store?: NomicIndexStore; mode?: "semantic" | "hybrid" };
export function makeSemanticDocumentSearch(model: EmbeddingModel, options: SearchOptions = {}) {
  const cache = new Map<string, Index>(), indexing = new ModelQueue(1);
  let cacheBytes = 0;
  type PreparedObserver = (chunks: PreparedChunk[]) => Promise<void>;
  const observers = new Map<string, Set<PreparedObserver>>();
  const activeChunks = new Map<string, PreparedChunk[]>();
  async function announcePrepared(indexKey: string, chunks: PreparedChunk[]) {
    activeChunks.set(indexKey, chunks);
    // Observers own their request/cancellation. A failed search must not abort background indexing.
    await Promise.all([...observers.get(indexKey) ?? []].map(observer => observer(chunks)));
  }
  const indexKeyFor = (document: SearchDocument, documentId: string) => digest({ fingerprint: documentFingerprint(document, documentId), model: model.identity, layout: options.store?.layoutIdentity ?? "canonical-text-only" });
  async function prepare(document: SearchDocument, documentId: string, signal: AbortSignal, usage: Usage = { inputTokens: 0, outputTokens: 0, searchCalls: 0, scrapeCalls: 0 }, onPrepared?: PreparedObserver): Promise<Index> {
    const progress = currentResearch(), indexKey = indexKeyFor(document, documentId);
    let notified = false, notificationError: unknown;
    const notificationFailed = new AbortController();
    const observer: PreparedObserver = async chunks => {
      if (notified || !onPrepared) return;
      notified = true;
      try { signal.throwIfAborted(); await onPrepared(chunks); }
      catch (error) { notificationError = error; notificationFailed.abort(error); }
    };
    if (onPrepared) {
      const listeners = observers.get(indexKey) ?? new Set<PreparedObserver>();
      listeners.add(observer); observers.set(indexKey, listeners);
    }
    const build = async () => {
      signal.throwIfAborted();
      const cached = cache.get(indexKey);
      if (cached) { cache.delete(indexKey); cache.set(indexKey, cached); progress?.plan(1, 0); await announcePrepared(indexKey, cached.chunks); if (notificationError) throw notificationError; return cached; }
      let snapshot = await options.store?.load(indexKey);
      if (!snapshot || snapshot.state === "preparing" || (snapshot.state === "failed" && !snapshot.chunks.length)) {
        snapshot = { chunks: [], lexical: buildLexicalIndex([]), vectors: [], state: "preparing" };
        await options.store?.save(indexKey, documentId, model.identity, snapshot);
        try {
          const preparationKey = digest({ fingerprint: documentFingerprint(document, documentId), layout: options.store?.layoutIdentity ?? "canonical-text-only" });
          let prepared = await options.store?.loadPreparation?.(preparationKey);
          if (!prepared) {
            const layout = await options.store?.layout?.(documentId, document, signal) ?? [];
            signal.throwIfAborted();
            prepared = prepareNomicDocument(document, layout);
            await options.store?.savePreparation?.(preparationKey, documentId, prepared);
          }
          signal.throwIfAborted();
          const chunks = prepared.filter(chunk => !(["bibliography", "layout", "heading"] as string[]).includes(chunk.lane));
          snapshot = { chunks, lexical: buildLexicalIndex(chunks), vectors: [], state: "prepared" };
          await options.store?.save(indexKey, documentId, model.identity, snapshot);
        } catch (error) {
          snapshot.state = "failed"; snapshot.error = signal.aborted ? "cancelled" : error instanceof ApiError ? error.code : "preparation-failed";
          await options.store?.save(indexKey, documentId, model.identity, snapshot);
          throw error;
        }
      }
      if (snapshot.vectors.length > snapshot.chunks.length) throw new ApiError(409, "NOMIC_INDEX_INVALID", "El índice local necesita reconstruirse.");
      // Only committed batches are resumed. Partial indexes cannot be used for retrieval.
      const remaining = snapshot.chunks.length - snapshot.vectors.length;
      progress?.plan(Math.ceil(remaining / batchSize) + 1, remaining);
      try {
        await announcePrepared(indexKey, snapshot.chunks);
        if (notificationError) throw notificationError;
        for (let offset = snapshot.vectors.length; offset < snapshot.chunks.length; offset += batchSize) {
          signal.throwIfAborted();
          const batch = snapshot.chunks.slice(offset, offset + batchSize);
          const embedded = await model.embed(batch.map(chunk => `search_document: ${chunk.text}`), usage, signal);
          signal.throwIfAborted();
          snapshot.vectors.push(...embedded.map(vector => Array.from(vector)));
          snapshot.state = "indexing"; delete snapshot.error;
          await options.store?.save(indexKey, documentId, model.identity, snapshot);
          progress?.reviewed(batch.length);
        }
        signal.throwIfAborted();
        snapshot.state = "ready"; delete snapshot.error;
        await options.store?.save(indexKey, documentId, model.identity, snapshot);
      } catch (error) {
        snapshot.state = "failed";
        snapshot.error = signal.aborted ? "cancelled" : error instanceof ApiError ? error.code : "embedding-failed";
        await options.store?.save(indexKey, documentId, model.identity, snapshot);
        throw error;
      }
      const vectorMap = new Map(snapshot.chunks.map((chunk, index) => [chunk.id, Float32Array.from(snapshot!.vectors[index])]));
      const bytes = Buffer.byteLength(JSON.stringify(snapshot), "utf8") + [...vectorMap.values()].reduce((sum, vector) => sum + vector.byteLength, 0);
      const built = { ...snapshot, vectorMap, bytes };
      if (bytes <= maxCacheBytes) {
        while (cache.size && (cacheBytes + bytes > maxCacheBytes || cache.size >= maxCacheEntries)) {
          const oldest = cache.keys().next().value!; cacheBytes -= cache.get(oldest)!.bytes; cache.delete(oldest);
        }
        cache.set(indexKey, built); cacheBytes += bytes;
      }
      return built;
    };
    try {
      // A search joining an upload's index build receives prepared matches immediately,
      // rather than waiting behind the entire background embedding job.
      const available = activeChunks.get(indexKey);
      if (available) await observer(available);
      const result = await indexing.run(0, AbortSignal.any([signal, notificationFailed.signal]), async () => {
        try { return await (progress ? withResearch(progress, build) : build()); }
        finally { activeChunks.delete(indexKey); }
      });
      if (notificationError) throw notificationError;
      return result;
    } finally {
      const listeners = observers.get(indexKey);
      listeners?.delete(observer);
      if (!listeners?.size) observers.delete(indexKey);
    }
  }
  return {
    prepare,
    async locate(document: SearchDocument, context: ResearchContext, usage: Usage, signal: AbortSignal) {
      signal.throwIfAborted();
      const progress = currentResearch();
      if (progress?.resume) throw new ApiError(409, "REVIEW_CHANGED", "La revisión anterior usa otro motor; inicia una búsqueda nueva.");
      const partial = !isDocumentLookup(context.question) && !!context.selectedText && context.coverage.ranges.length > 0;
      const scope = partial ? "Búsqueda en el contexto seleccionado." : "Búsqueda en todo el texto extraído.";
      const answer = (passages: DocumentPassage[]) => ({ answer: [
        `${scope} Pasajes relacionados. Citas literales sin validación adicional de respuesta; la búsqueda no garantiza todas las menciones pertinentes.`,
        ...(passages.length ? passages.map((item, index) => `${index + 1}. ${item.location}\n«${item.excerpt}»`)
          : ["No he encontrado extractos con suficiente similitud para esta pregunta."]),
      ].join("\n\n"), evidence: [] });
      if (!document.extractedText.trim()) return { answer: "El documento activo no contiene texto extraíble para buscar pasajes.", evidence: [] };
      const query = semanticQuery(context.question, context.selectedText);
      if (Buffer.byteLength(`search_query: ${query}`, "utf8") > chunkBytes)
        throw new ApiError(422, "CONTEXT_LIMIT", "La pregunta y selección superan el contexto local de Nomic. Reduce su tamaño antes de reintentar.");
      const fingerprint = documentFingerprint(document, context.metadata.id);
      const key = `nomic:${fingerprint}:${digest({ index: indexKeyFor(document, context.metadata.id), question: context.question,
        selection: context.selectedText, partial, ranges: partial ? context.coverage.ranges : [], retrievalVersion,
        mode: options.mode ?? "hybrid", presentation: "source-order" })}`;
      const previous = await progress?.beginReview(key);
      if (previous) {
        const passages = previous.passages.map(passage => ({ ...materializeNomicPassage(document, passage.parts ?? [], 0, passage.passageId, key), location: passage.location })).sort((a, b) => a.startOffset - b.startOffset || a.endOffset - b.endOffset);
        progress?.plan(1, 0);
        for (const passage of passages) { signal.throwIfAborted(); await progress?.passageGroup([passage], "source"); }
        progress?.reviewed(0);
        return answer(passages);
      }
      const selected: DocumentPassage[] = [];
      const inScope = (chunk: PreparedChunk) => !partial || chunk.parts.some(part => context.coverage.ranges.some(range => part.startOffset < range.endOffset && part.endOffset > range.startOffset));
      const publish = async (chunk: PreparedChunk) => {
        signal.throwIfAborted();
        if (selected.length >= maxResults || selected.some(passage => passage.passageId === chunk.id)) return;
        const passage = materializeNomicPassage(document, chunk.parts, chunk.paragraph, chunk.id, key);
        if (selected.some(prior => prior.parts?.some(part => passage.parts!.some(other => part.startOffset < other.endOffset && part.endOffset > other.startOffset)))) return;
        await progress?.passageGroup([passage], "source");
        selected.push(passage);
      };
      const index = await prepare(document, context.metadata.id, signal, usage, async chunks => {
        if (options.mode === "semantic") return;
        const phrase = normalizeSearch(context.selectedText || query);
        if (!phrase) return;
        // Exact, in-scope matches are valid lexical results even if embeddings are
        // still being built or Ollama subsequently fails. Never retract a published card.
        for (const chunk of [...chunks].filter(inScope).sort((a, b) => a.parts[0].startOffset - b.parts[0].startOffset || a.id - b.id)) {
          if (selected.length >= maxResults) break;
          if (normalizeSearch(chunk.text).includes(phrase)) await publish(chunk);
        }
      });
      if (!index.chunks.length) { progress?.reviewed(0); return answer([]); }
      progress?.phase("searching");
      const [queryVector] = await model.embed([`search_query: ${query}`], usage, signal);
      const terms = [...new Set(words(query).filter(term => term.length > 2 && !stopwords.has(term)))];
      const allowed = index.chunks.filter(inScope);
      const cosine = (chunk: PreparedChunk) => {
        const vector = index.vectorMap.get(chunk.id)!;
        if (vector.length !== queryVector.length) throw new ApiError(409, "NOMIC_INDEX_INVALID", "Dimensiones incompatibles en el índice local.");
        return vector.reduce((sum, value, i) => sum + value * queryVector[i], 0);
      };
      const semantic = allowed.map(chunk => ({ chunk, score: cosine(chunk) })).sort((a, b) => b.score - a.score || a.chunk.id - b.chunk.id);
      const lexical = options.mode === "semantic" ? [] : lexicalSearch(index.lexical, terms, context.selectedText || query, allowed)
        .filter(([id]) => {
          const chunk = allowed.find(chunk => chunk.id === id);
          if (!chunk) return false;
          const tokens = new Set(words(chunk.text));
          const matches = terms.filter(term => tokens.has(term)).length;
          return (terms.length > 0 && matches >= Math.min(2, terms.length))
            || normalizeSearch(chunk.text).includes(normalizeSearch(context.selectedText || query));
        });
      const candidates = new Map<number, { chunk: PreparedChunk; score: number }>();
      const add = (chunk: PreparedChunk, contribution: number) => {
        const prior = candidates.get(chunk.id); candidates.set(chunk.id, { chunk, score: (prior?.score ?? 0) + contribution });
      };
      // Independent lists: a candidate does not need lexical overlap to survive.
      semantic.filter(item => item.score >= minSemanticScore && item.score >= (semantic[0]?.score ?? 1) - maxSemanticGap).slice(0, candidateLimit).forEach((item, rank) => add(item.chunk, 1 / (60 + rank + 1)));
      lexical.slice(0, candidateLimit).forEach(([id], rank) => add(allowed.find(chunk => chunk.id === id)!, 1 / (60 + rank + 1)));
      const history = await options.store?.previous(context.metadata.id, fingerprint) ?? [];
      for (const chunk of allowed) {
        const historic = history.some(passage => passage.parts?.some(part => chunk.parts.some(source => source.startOffset < part.endOffset && source.endOffset > part.startOffset)));
        // Previous results are candidates, never a relevance verdict for the new question.
        if (historic && cosine(chunk) >= minSemanticScore && cosine(chunk) >= (semantic[0]?.score ?? 1) - maxSemanticGap) add(chunk, 0.0001);
      }
      const ranked = [...candidates.values()].sort((a, b) => b.score - a.score || a.chunk.id - b.chunk.id).slice(0, candidateLimit);
      const pending: PreparedChunk[] = [];
      for (const { chunk } of ranked) {
        if (selected.length + pending.length >= maxResults) break;
        if (selected.some(passage => passage.passageId === chunk.id)) continue;
        if ([...selected.flatMap(passage => passage.parts ?? []), ...pending.flatMap(item => item.parts)]
          .some(part => chunk.parts.some(other => part.startOffset < other.endOffset && part.endOffset > other.startOffset))) continue;
        pending.push(chunk);
      }
      // Materialize, persist and expose each confirmed passage independently. The final
      // POST response is not the delivery channel for in-flight cards.
      for (const chunk of pending.sort((a, b) => a.parts[0].startOffset - b.parts[0].startOffset || a.id - b.id)) await publish(chunk);
      signal.throwIfAborted();
      selected.sort((a, b) => a.startOffset - b.startOffset || a.endOffset - b.endOffset);
      progress?.reviewed(0);
      return answer(selected);
    },
  };
}
