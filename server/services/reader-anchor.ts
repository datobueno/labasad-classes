import { z } from 'zod';

const coordinate = z.number().finite().min(-100000).max(100000);
const rect = z.tuple([coordinate, coordinate, coordinate, coordinate]).refine(r => r[2] > r[0] && r[3] > r[1], 'Empty PDF rectangle');
export const readerPosition = z.object({
  pageIndex: z.number().int().min(0).max(499),
  rects: z.array(rect).min(1).max(500),
  nextPageRects: z.array(rect).min(1).max(500).optional(),
}).strict();
export type ReaderPosition = z.infer<typeof readerPosition>;
export const readerWrite = z.object({
  version: z.literal(1), fileDigest: z.string().regex(/^[a-f0-9]{64}$/),
  highlightId: z.string().uuid().optional(),
  selectedText: z.string().min(1).max(20000), startOffset: z.number().int().nonnegative(), endOffset: z.number().int().positive(),
  page: z.number().int().positive(), position: readerPosition,
  sortIndex: z.string().min(1).max(100),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(), note: z.string().max(10000).optional(),
}).strict();
