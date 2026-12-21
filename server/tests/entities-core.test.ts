import { describe, expect, it } from 'vitest';
import { entityBlocksFor, validateMentions, analysisKey, type EntityDocument } from '../services/entities-core.js';
import { newEntityJob } from '../services/entities-queue.js';

const document = (text: string): EntityDocument => ({ id: 'fixture', extractedText: text, pages: [{ page: 1, startOffset: 0, text }], mimeType: 'application/pdf' });
describe('entity canonical offsets and block ownership', () => {
  it('covers unchanged text exactly once without splitting surrogate pairs', () => {
    const text = ('Texto 😀 sin normalizar.\n\n').repeat(2000), blocks = entityBlocksFor(text);
    expect(blocks.map(b => text.slice(b.startOffset, b.endOffset)).join('')).toBe(text);
    for (const block of blocks) {
      expect(block.contextEnd - block.contextStart).toBeLessThanOrEqual(17024);
      for (const offset of [block.startOffset, block.endOffset, block.contextStart, block.contextEnd]) expect(/[\uDC00-\uDFFF]/.test(text[offset] ?? '')).toBe(false);
    }
  });
  it('assigns a crossing mention to its starting block and deduplicates overlap', () => {
    const text = 'a'.repeat(15998) + 'Madrid' + 'x'.repeat(2000), doc = document(text), blocks = entityBlocksFor(text);
    const result = (b: typeof blocks[number]) => ({ model: 'test', modelVersion: '1', mentions: [{ text: 'Madrid', label: 'LOC', category: 'place' as const,
      startOffset: 15998 - b.contextStart, endOffset: 16004 - b.contextStart }] });
    const first = validateMentions(doc, 'run', blocks[0], result(blocks[0]));
    expect(first).toHaveLength(1);
    expect(validateMentions(doc, 'run', blocks[1], result(blocks[1]))).toEqual([]);
    expect(first[0].startOffset).toBe(15998);
  });
  it('rejects invalid text and category instead of publishing shifted mentions', () => {
    const doc = document('😀 Madrid'), block = entityBlocksFor(doc.extractedText)[0];
    const mention = { text: 'Madrid', label: 'LOC', category: 'place' as const, startOffset: 3, endOffset: 9 };
    expect(validateMentions(doc, 'run', block, { model: 'test', modelVersion: '1', mentions: [mention] })).toHaveLength(1);
    for (const patch of [{ startOffset: 2 }, { label: 'ORG' }, { endOffset: 10 }]) expect(() => validateMentions(doc, 'run', block, { model: 'test', modelVersion: '1', mentions: [{ ...mention, ...patch }] })).toThrow();
  });
  it('schedules PDF only, marks no text skipped and fingerprints page changes', () => {
    expect(newEntityJob({ ...document('text'), mimeType: 'text/plain' }, false)).toBeNull();
    expect(newEntityJob(document(''), false)?.run).toMatchObject({ state: 'skipped', reason: 'no_text' });
    const doc = document('Madrid');
    expect(analysisKey(doc)).not.toBe(analysisKey({ ...doc, pages: [{ ...doc.pages[0], page: 2 }] }));
  });
});
