import { z } from "zod";
import { maxSentencesPerBlock } from "./document-sentences.js";

// Every model selection declares completeness and grouping explicitly. The same
// strict validator is used for streamed objects and the full response.
export const sentenceSelectionSchema = z.object({
  startSentenceId: z.number().int().positive().safe(),
  endSentenceId: z.number().int().positive().safe(),
  groupId: z.number().int().positive().safe(),
  groupSize: z.number().int().min(1).max(maxSentencesPerBlock),
  relation: z.enum(["direct", "comparative"]),
  role: z.enum(["introduction", "explanation", "conclusion"]),
  needsBefore: z.boolean(),
  needsAfter: z.boolean(),
}).strict().refine(value => value.endSentenceId >= value.startSentenceId, "Reversed sentence range");
export type SentenceRange = z.infer<typeof sentenceSelectionSchema>;
export const extractionSchema = z.object({ extracts: z.array(sentenceSelectionSchema).max(maxSentencesPerBlock) }).strict();
export type PendingIdea = { id: string; blockId: string; ranges: SentenceRange[]; contextStart: number; contextEnd: number };
