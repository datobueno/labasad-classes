import { createHash } from 'node:crypto';
import { z } from 'zod';

export const entityVersion = 'ner-v1:spacy-3.8.7:sm-3.8.0:lingua-2.1.1-windows-v2:blocks-16000-512';
export type EntityDocument = { id: string; extractedText: string; pages: { page: number; startOffset: number; text: string }[]; mimeType: string };
export const digest = (text: string) => createHash('sha256').update(text).digest('hex');
export const analysisKey = (doc: EntityDocument) => digest(JSON.stringify([entityVersion, doc.extractedText, doc.pages]));

export function entityBlocksFor(text: string) {
  const result = [];
  const boundary = (n: number) => n > 0 && n < text.length && /[\uDC00-\uDFFF]/.test(text[n]) ? n - 1 : n;
  for (let start = 0; start < text.length;) {
    let end = Math.min(start + 16000, text.length);
    const paragraph = text.lastIndexOf('\n\n', end);
    if (end < text.length && paragraph > start + 8000) end = paragraph + 2;
    end = boundary(end);
    result.push({ startOffset: start, endOffset: end, contextStart: boundary(Math.max(0, start - 512)), contextEnd: boundary(Math.min(text.length, end + 512)) });
    start = end;
  }
  return result;
}
const localMention = z.object({ text: z.string().min(1), label: z.string(), category: z.enum(['person', 'organization', 'place']),
  startOffset: z.number().int().nonnegative(), endOffset: z.number().int().positive() });
export const nerResult = z.object({ model: z.string(), modelVersion: z.string(), mentions: z.array(localMention).max(100000) });
export type NerResult = z.infer<typeof nerResult>;
export type EntityBlock = ReturnType<typeof entityBlocksFor>[number];

export function validateMentions(doc: EntityDocument, runId: string, block: EntityBlock, raw: NerResult) {
  const result = nerResult.parse(raw), seen = new Set<string>();
  const labels: Record<string, string> = { PER: 'person', PERSON: 'person', ORG: 'organization', LOC: 'place', GPE: 'place' };
  return result.mentions.flatMap(mention => {
    const startOffset = block.contextStart + mention.startOffset, endOffset = block.contextStart + mention.endOffset;
    if (mention.endOffset <= mention.startOffset || endOffset > block.contextEnd || labels[mention.label] !== mention.category
      || doc.extractedText.slice(startOffset, endOffset) !== mention.text) throw Error('INVALID_NER_RANGE');
    if (startOffset < block.startOffset || startOffset >= block.endOffset) return [];
    const pages = doc.pages.filter(p => p.startOffset < endOffset && p.startOffset + p.text.length > startOffset);
    if (!pages.length) throw Error('INVALID_NER_PAGE');
    const key = `${startOffset}:${endOffset}:${mention.label}`;
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ id: digest(`${runId}:${key}`), runId, entityId: digest(`${mention.category}:${mention.text.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim()}`),
      text: mention.text, label: mention.label, category: mention.category, startOffset, endOffset, page: pages[0].page, endPage: pages.at(-1)!.page }];
  });
}
