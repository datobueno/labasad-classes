// Frozen Nomic v1 pilot for explicit evaluation only; never imported by the application.
import { createHash } from "node:crypto";
import type { Usage } from "../db/schema.js";
import type { EmbeddingModel } from "../services/nomic.js";
import type { SearchDocument } from "../services/document-search.js";
import { isDocumentLookup } from "../services/document-search.js";
import { documentSentences, sentenceSegmentationVersion } from "../services/document-sentences.js";
import type { SourcePart } from "../services/document-reading.js";
import type { ResearchContext } from "../services/research-context.js";
import { currentResearch, withResearch, type DocumentPassage } from "../services/research-progress.js";
import { ModelQueue } from "../services/model-queue.js";
import { ApiError } from "../middleware/errors.js";

const chunkBytes = 1800, batchSize = 8, maxResults = 8;
// Pilot cutoffs, not probabilities: cross-language quality must be measured on the target corpus.
const minSemanticScore = 0.52, maxScoreGap = 0.06;
const maxCacheBytes = 24 * 1024 * 1024, maxCacheEntries = 8;
const retrievalVersion = 1;
type Chunk = { id: number; paragraph: number; lane: "body" | "note"; text: string; parts: SourcePart[] };
type Index = { chunks: Chunk[]; vectors: Float32Array[]; bytes: number };
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const normalize = (value: string) => value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const stopwords = new Set("a al algo algunas algunos ante como con cual cuando de del desde donde el ella ellas ellos en entre era es esa esas ese eso esos esta estan estar estas este esto estos encuentra encontrar encuentra extracto extractos fragmento fragmentos fue ha hay la las le les lo los me menciona mi muestra no nos o para pasaje pasajes por porque puedo que quien se si sin sobre son su sus te texto tiene todo un una unas uno unos y ya busca buscar dame extrae extraer cita citas documento this that these those the a an and are as at be been by can could do does explain find for from has have how i in into is it its me of on or our passage passages please quote quotes retrieve search show some text their them there they to was were what when where which who why with would you your".split(" "));

/** Remove the retrieval instruction, retaining the actual topic and any selected referent. */
export function semanticQuery(question: string, selectedText: string) {
  const topic = question.trim()
    .replace(/^(?:por favor[,\s]*)?(?:busca(?:r)?|encuentra|encontrar|extrae(?:r)?|muestra|mostrar|dame)\s+(?:(?:los?|las?|unos?|unas?)\s+)?(?:extractos?|citas?|pasajes?|fragmentos?|referencias?)\s*(?:(?:relacionad[oa]s?\s+con|acerca de|sobre|de)\s+)?/iu, "")
    .replace(/^(?:please\s+)?(?:find|retrieve|show|extract|search for)\s+(?:me\s+)?(?:the\s+)?(?:quotes?|excerpts?|passages?|extracts?)\s*(?:(?:about|on|regarding|related to)\s+)?/iu, "")
    .replace(/\s+(?:en (?:este|el) documento|in (?:this|the) document)[.?!]?$/iu, "").trim();
  return (topic || question.trim()) + (selectedText ? `\nContexto: ${selectedText}` : "");
}

/** Split only derived ranges. Stored UTF-16 offsets and literal source parts remain canonical. */
export function semanticChunks(document: SearchDocument): Chunk[] {
  const chunks: Chunk[] = [];
  for (const sentence of documentSentences(document.extractedText, document.pages)) {
    for (const part of sentence.parts) {
      let start = 0;
      while (start < part.text.length) {
        let end = start, bytes = 0;
        for (const char of part.text.slice(start)) {
          const size = Buffer.byteLength(char, "utf8");
          if (bytes + size > chunkBytes) break;
          bytes += size; end += char.length;
        }
        if (end < part.text.length) {
          const space = part.text.slice(start, end).search(/\s+\S*$/u);
          if (space > (end - start) / 2) end = start + space + 1;
        }
        const piece = { page: part.page, startOffset: part.startOffset + start, endOffset: part.startOffset + end,
          text: part.text.slice(start, end) };
        let chunk = chunks.at(-1);
        const previous = chunk?.parts.at(-1);
        const gap = previous && previous.page === piece.page ? document.extractedText.slice(previous.endOffset, piece.startOffset) : " ";
        const append = previous && /^\s*$/.test(gap) ? gap + piece.text : " " + piece.text;
        if (!chunk || chunk.paragraph !== sentence.paragraph || chunk.lane !== sentence.lane
          || Buffer.byteLength(chunk.text + append, "utf8") > chunkBytes) {
          chunk = { id: chunks.length + 1, paragraph: sentence.paragraph, lane: sentence.lane, text: "", parts: [] };
          chunks.push(chunk);
        }
        const prior = chunk.parts.at(-1);
        if (prior && prior.page === piece.page && /^\s*$/.test(document.extractedText.slice(prior.endOffset, piece.startOffset))) {
          prior.endOffset = piece.endOffset;
          prior.text = document.extractedText.slice(prior.startOffset, prior.endOffset);
        } else chunk.parts.push(piece);
        chunk.text = chunk.parts.map(item => item.text).join(" ");
        start = end;
      }
    }
  }
  return chunks;
}

function materialize(document: SearchDocument, chunks: Chunk[], key: string): DocumentPassage {
  const parts: (SourcePart & { location: string })[] = [];
  for (const part of chunks.flatMap(chunk => chunk.parts)) {
    const prior = parts.at(-1);
    if (prior && prior.page === part.page && /^\s*$/.test(document.extractedText.slice(prior.endOffset, part.startOffset))) {
      prior.endOffset = part.endOffset;
      prior.text = document.extractedText.slice(prior.startOffset, prior.endOffset);
      prior.location = `Página ${prior.page} · caracteres ${prior.startOffset + 1}–${prior.endOffset}`;
    } else parts.push({ ...part, location: `Página ${part.page} · caracteres ${part.startOffset + 1}–${part.endOffset}` });
  }
  const startOffset = parts[0].startOffset, endOffset = parts.at(-1)!.endOffset;
  const pages = [...new Set(parts.map(part => part.page))];
  return { id: `${key}:${startOffset}:${endOffset}`, passageId: chunks[0].id, startOffset, endOffset, parts,
    excerpt: parts.map(part => part.text).join("\n[…]\n"),
    location: `${pages.length > 1 ? "Páginas" : "Página"} ${pages.join(", ")}, párrafo ${chunks[0].paragraph} · caracteres ${startOffset + 1}–${endOffset}` };
}

/** Per-provider bounded LRU; partial and cancelled indexes are never cached. No database changes. */
export function makeNomicV1Baseline(model: EmbeddingModel) {
  const cache = new Map<string, Index>();
  const indexing = new ModelQueue(1);
  let cacheBytes = 0;
  return {
    async locate(document: SearchDocument, context: ResearchContext, usage: Usage, signal: AbortSignal) {
      signal.throwIfAborted();
      const progress = currentResearch();
      if (progress?.resume) throw new ApiError(409, "REVIEW_CHANGED", "La revisión anterior usa otro motor; inicia una búsqueda nueva.");
      const partial = !isDocumentLookup(context.question) && !!context.selectedText && context.coverage.ranges.length > 0;
      const scope = partial ? "Búsqueda en el contexto seleccionado." : "Búsqueda en todo el texto extraído.";
      const answer = (passages: DocumentPassage[]) => ({ answer: [
        `${scope} Extractos literales relacionados con la pregunta. La búsqueda no garantiza todas las menciones pertinentes.`,
        ...(passages.length ? passages.map((item, index) => `${index + 1}. ${item.location}\n«${item.excerpt}»`)
          : ["No he encontrado extractos con suficiente similitud para esta pregunta."]),
      ].join("\n\n"), evidence: [] });
      if (!document.extractedText.trim()) return { answer: "El documento activo no contiene texto extraíble para buscar pasajes.", evidence: [] };
      // Bound the query before indexing. Never silently truncate a question or its selection.
      const query = semanticQuery(context.question, context.selectedText);
      if (Buffer.byteLength(`search_query: ${query}`, "utf8") > chunkBytes)
        throw new ApiError(422, "CONTEXT_LIMIT", "La pregunta y selección superan el contexto local de Nomic. Reduce su tamaño antes de reintentar.");
      const indexKey = hash({ documentId: context.metadata.id, text: document.extractedText, pages: document.pages,
        model: model.identity, segmentation: sentenceSegmentationVersion, icu: process.versions.icu, chunkBytes, retrievalVersion });
      const key = `nomic:${hash({ indexKey, question: context.question, selection: context.selectedText, partial, ranges: context.coverage.ranges })}`;
      await progress?.beginReview(key, false);
      const buildIndex = async () => {
        const cached = cache.get(indexKey);
        if (cached) { cache.delete(indexKey); cache.set(indexKey, cached); progress?.plan(1, 0); return cached; }
        const chunks = semanticChunks(document), vectors: Float32Array[] = [];
        progress?.plan(Math.ceil(chunks.length / batchSize) + 1, chunks.length);
        for (let offset = 0; offset < chunks.length; offset += batchSize) {
          signal.throwIfAborted();
          const batch = chunks.slice(offset, offset + batchSize);
          vectors.push(...await model.embed(batch.map(chunk => `search_document: ${chunk.text}`), usage, signal));
          progress?.reviewed(batch.length);
        }
        signal.throwIfAborted();
        const bytes = vectors.reduce((sum, vector) => sum + vector.byteLength, 0)
          + chunks.reduce((sum, chunk) => sum + chunk.text.length * 4 + chunk.parts.length * 128, 0);
        const built = { chunks, vectors, bytes };
        if (bytes <= maxCacheBytes) {
          while (cache.size && (cacheBytes + bytes > maxCacheBytes || cache.size >= maxCacheEntries)) {
            const oldest = cache.keys().next().value!;
            cacheBytes -= cache.get(oldest)!.bytes; cache.delete(oldest);
          }
          cache.set(indexKey, built); cacheBytes += bytes;
        }
        return built;
      };
      // Queue callbacks may start from another request's async context.
      const index = await indexing.run(0, signal, () => progress ? withResearch(progress, buildIndex) : buildIndex());
      signal.throwIfAborted();
      if (!index.chunks.length) return answer([]);
      progress?.phase("searching");
      const [queryVector] = await model.embed([`search_query: ${query}`], usage, signal);
      const terms = [...new Set((normalize(query).match(/[\p{L}\p{N}]+/gu) ?? []).filter(term => term.length > 2 && !stopwords.has(term)))];
      const allowed = index.chunks.filter(chunk => !partial || chunk.parts.some(part => context.coverage.ranges.some(range => part.startOffset < range.endOffset && part.endOffset > range.startOffset)));
      const ranked = allowed.map(chunk => {
        const vector = index.vectors[chunk.id - 1];
        const cosine = vector.reduce((sum, value, i) => sum + value * queryVector[i], 0);
        const words = new Set(normalize(chunk.text).match(/[\p{L}\p{N}]+/gu) ?? []);
        const hits = terms.filter(term => words.has(term)).length;
        return { chunk, cosine, hits, score: cosine + (terms.length ? 0.12 * hits / terms.length : 0) };
      });
      const best = ranked.reduce((score, item) => Math.max(score, item.cosine), -1);
      ranked.sort((a, b) => b.score - a.score || a.chunk.id - b.chunk.id);
      const selected: Chunk[][] = [], used = new Set<number>();
      for (const item of ranked) {
        const literal = terms.length > 0 && item.hits >= Math.min(2, terms.length);
        if (!literal && (item.cosine < minSemanticScore || item.cosine < best - maxScoreGap)) continue;
        if (used.has(item.chunk.id) || selected.length >= maxResults) continue;
        const group = [item.chunk];
        // Adjacent context stays within the same paragraph/lane and the requested scope.
        for (const id of [item.chunk.id - 1, item.chunk.id + 1]) {
          const adjacent = index.chunks[id - 1];
          if (adjacent && !used.has(id) && adjacent.paragraph === item.chunk.paragraph && adjacent.lane === item.chunk.lane
            && allowed.includes(adjacent) && Buffer.byteLength([...group, adjacent].map(chunk => chunk.text).join(" "), "utf8") <= chunkBytes * 2)
            group.push(adjacent);
        }
        group.sort((a, b) => a.id - b.id);
        group.forEach(chunk => used.add(chunk.id)); selected.push(group);
      }
      signal.throwIfAborted();
      const passages = selected.map(group => materialize(document, group, key));
      await progress?.passageGroup(passages);
      progress?.reviewed(0);
      return answer(passages);
    },
  };
}
