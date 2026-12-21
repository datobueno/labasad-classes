import { normalizeSearch, words } from "./nomic-preparation.js";
export type LexicalIndex = { postings: Record<string, [number, number][]>; lengths: Record<number, number>; averageLength: number };
export function buildLexicalIndex(chunks: { id: number; text: string }[]): LexicalIndex {
  const postings: LexicalIndex["postings"] = Object.create(null), lengths: Record<number, number> = {};
  for (const chunk of chunks) {
    const tokens = words(chunk.text), counts = new Map<string, number>(); lengths[chunk.id] = tokens.length;
    for (const token of tokens) counts.set(token, (counts.get(token) ?? 0) + 1);
    for (const [token, count] of counts) (postings[token] ??= []).push([chunk.id, count]);
  }
  return { postings, lengths, averageLength: Object.values(lengths).reduce((a, b) => a + b, 0) / Math.max(1, chunks.length) };
}
export function lexicalSearch(index: LexicalIndex, terms: string[], phrase: string, chunks: { id: number; text: string }[]) {
  const count = Object.keys(index.lengths).length, scores = new Map<number, number>();
  for (const term of new Set(terms)) {
    const matches = Object.hasOwn(index.postings, term) ? index.postings[term] : [];
    const idf = Math.log(1 + (count - matches.length + 0.5) / (matches.length + 0.5));
    for (const [id, frequency] of matches) {
      const score = idf * frequency * 2.2 / (frequency + 1.2 * (0.25 + 0.75 * index.lengths[id] / Math.max(1, index.averageLength)));
      scores.set(id, (scores.get(id) ?? 0) + score);
    }
  }
  const exact = normalizeSearch(phrase);
  if (exact) for (const chunk of chunks) if (normalizeSearch(chunk.text).includes(exact)) scores.set(chunk.id, (scores.get(chunk.id) ?? 0) + 2);
  return [...scores].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
}
