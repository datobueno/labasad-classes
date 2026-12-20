import { describe, expect, it } from "vitest";
import { sentenceRangeStream, readModelLines } from "../services/model-stream.js";
import { sentenceSelection } from "./research-fixtures.js";

describe("model transport", () => {
  it("decodes split multibyte UTF-8 and a final line without a newline", async () => {
    const bytes = new TextEncoder().encode('á\r\nsegunda');
    const response = new Response(new ReadableStream({ start(controller) {
      for (const byte of bytes) controller.enqueue(new Uint8Array([byte]));
      controller.close();
    } }));
    const lines: string[] = [];
    await readModelLines(response, new AbortController().signal, async line => { lines.push(line); });
    expect(lines).toEqual(['á', 'segunda']);
  });
});

describe("incremental idea selections", () => {
  it("does not interpret model-written text or another array as a selection", async () => {
    const ranges: unknown[] = [];
    for (const text of ['{"quote":"startSentenceId:1"}', `{"other":[${JSON.stringify(sentenceSelection(1, 2))}]} `]) {
      await sentenceRangeStream(async range => { ranges.push(range); })(text);
    }
    expect(ranges).toEqual([]);
  });
  it("waits for complete bounds, metadata and a delimiter across chunks and property orders", async () => {
    const ranges: unknown[] = [];
    const sink = sentenceRangeStream(async range => { ranges.push(range); });
    const first = sentenceSelection(1, 12), second = sentenceSelection(3, 4), object = JSON.stringify(first);
    await sink('{"extracts":[' + object.slice(0, -2));
    expect(ranges).toEqual([]);
    await sink(object.slice(-2));
    expect(ranges).toEqual([]);
    const reversed = Object.fromEntries(Object.entries(second).reverse());
    await sink(',' + JSON.stringify(reversed) + ']}');
    expect(ranges).toEqual([first, second]);
  });
  it.each([
    { ...sentenceSelection(2), endSentenceId: 1 },
    { ...sentenceSelection(1, 2), quote: "invented" },
    { ...sentenceSelection(1), endSentenceId: 2.5 },
    { ...sentenceSelection(1), endSentenceId: 9007199254740992 },
    { ...sentenceSelection(1), role: "unknown" },
    { startSentenceId: 1, endSentenceId: 2 },
  ])("rejects invalid or incomplete objects before delivery: %j", async object => {
    const ranges: unknown[] = [];
    await expect(sentenceRangeStream(async range => { ranges.push(range); })(`{"extracts":[${JSON.stringify(object)}]}`)).rejects.toThrow();
    expect(ranges).toEqual([]);
  });
  it("awaits persistence before delivering the next selection", async () => {
    const ids: number[] = [];
    let release!: () => void;
    const pending = sentenceRangeStream(async range => {
      ids.push(range.startSentenceId);
      if (ids.length === 1) await new Promise<void>(resolve => { release = resolve; });
    })(`{"extracts":[${JSON.stringify(sentenceSelection(1, 2))},${JSON.stringify(sentenceSelection(3))}]}`);
    expect(ids).toEqual([1]);
    release();
    await pending;
    expect(ids).toEqual([1, 3]);
  });
});
