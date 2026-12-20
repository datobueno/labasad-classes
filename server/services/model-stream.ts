import { sentenceSelectionSchema } from "./document-selection.js";
import type { SentenceRange } from "./document-selection.js";
export type { SentenceRange } from "./document-selection.js";
import { ApiError } from "../middleware/errors.js";

export type ContentSink = (content: string) => Promise<void>;

/** Decode transport lines across arbitrary UTF-8/chunk boundaries. Backpressure includes persistence. */
export async function readModelLines(response: Response, signal: AbortSignal, consume: (line: string) => Promise<void>) {
  if (!response.body) throw new ApiError(502, "PROVIDER_RESPONSE", "Missing model response body");
  const reader = response.body.getReader(), decoder = new TextDecoder();
  let pending = "";
  const cancel = () => { void reader.cancel(signal.reason).catch(() => undefined); };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    for (;;) {
      signal.throwIfAborted();
      const { value, done } = await reader.read();
      signal.throwIfAborted();
      pending += decoder.decode(value, { stream: !done });
      if (pending.length > 2_000_000) throw new ApiError(502, "PROVIDER_RESPONSE", "Model frame exceeds limit");
      let newline: number;
      while ((newline = pending.indexOf("\n")) >= 0) {
        await consume(pending.slice(0, newline).replace(/\r$/, ""));
        pending = pending.slice(newline + 1);
      }
      if (done) break;
    }
    if (pending.trim()) await consume(pending);
  } finally {
    signal.removeEventListener("abort", cancel);
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

/** Accept complete, flat range objects in either property order; never emit partial bounds. */
export function sentenceRangeStream(emit: (range: SentenceRange) => Promise<void>): ContentSink {
  let buffer = "", cursor = 0, first = true;
  return async chunk => {
    buffer += chunk;
    if (buffer.length > 100_000) throw new ApiError(502, "INVALID_MODEL_OUTPUT", "Model output exceeds limit");
    if (!cursor) {
      const prefix = /^\s*\{\s*"extracts"\s*:\s*\[/.exec(buffer);
      if (!prefix) return;
      cursor = prefix[0].length;
    }
    for (;;) {
      const match = (first ? /^\s*(\{[^{}]*\})(?=\s*[,\]])/ : /^\s*,\s*(\{[^{}]*\})(?=\s*[,\]])/).exec(buffer.slice(cursor));
      if (!match) return;
      const parsed = sentenceSelectionSchema.safeParse(JSON.parse(match[1]));
      if (!parsed.success) throw new ApiError(502, "INVALID_DOCUMENT_QUOTE", "Invalid sentence range");
      const range = parsed.data;
      cursor += match[0].length;
      first = false;
      await emit(range);
    }
  };
}
