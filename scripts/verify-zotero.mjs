import assert from 'node:assert/strict';
import { createServer } from 'vite';

const vite = await createServer({ server: { middlewareMode: true, hmr: false }, cacheDir: '.validation/zotero-cache', appType: 'custom' });
try {
  const { canonicalSelection, engineRange } = await vite.ssrLoadModule('/src/zotero-annotations.ts');
  const { isReaderMessage } = await vite.ssrLoadModule('/src/zotero-reader-bridge.ts');
  const annotation = { type: 'highlight', position: { pageIndex: 0, rects: [[1, 1, 2, 2]] } };
  const selection = (text, start, end) => ({ annotation, rect: [1, 1, 2, 2], segments: [{ pageIndex: 0, chars: [...text], start, end }] });
  const repeated = 'Same words. Same words.';
  const page = { page: 1, startOffset: 40, text: repeated };
  assert.deepEqual(canonicalSelection(selection(repeated, 12, 16), [page]), { selectedText: 'Same', startOffset: 52, endOffset: 56, page: 1 });
  assert.throws(() => canonicalSelection(selection('Different Same text.', 10, 14), [page]), /inequívoca/);
  const entityText = 'Introduction. Alice studies rivers. Bob studies forests. Alice studies mountains. Closing.';
  const entityPage = { page: 1, startOffset: 100, text: entityText };
  const pdfText = 'PDF header. ' + entityText + ' PDF footer.';
  for (const localStart of [entityText.indexOf('Alice'), entityText.lastIndexOf('Alice')]) {
    const recovered = engineRange(entityPage, [...pdfText], 100 + localStart, 105 + localStart);
    assert.equal(recovered.start, pdfText.indexOf(entityText) + localStart);
    assert.deepEqual(canonicalSelection({ annotation, rect: [], segments: [recovered] }, [entityPage]), {
      selectedText: 'Alice', startOffset: 100 + localStart, endOffset: 105 + localStart, page: 1,
    });
  }
  assert.throws(() => engineRange(page, [...'Different Same text. Same again.'], 40, 44), /inequívoca/);
  const punctuated = { page: 1, startOffset: 0, text: '-word- next' };
  assert.deepEqual(canonicalSelection(selection(punctuated.text, 0, 6), [punctuated]), { selectedText: '-word-', startOffset: 0, endOffset: 6, page: 1 });
  const recoveredPunctuation = engineRange(punctuated, [...punctuated.text], 0, 6);
  assert.deepEqual([recoveredPunctuation.start, recoveredPunctuation.end], [0, 6]);
  const canonical = { page: 1, startOffset: 0, text: 'Una oficina 😀. Otro\ntexto.' };
  const chars = [...'Una oﬁcina 😀. Otro texto.'];
  const range = engineRange(canonical, chars, 4, 13);
  assert.deepEqual(canonicalSelection({ annotation, rect: [], segments: [range] }, [canonical]), { selectedText: 'oficina 😀', startOffset: 4, endOffset: 14, page: 1 });
  const pages = [{ page: 1, startOffset: 0, text: 'Alpha end' }, { page: 2, startOffset: 11, text: 'Beta start' }];
  const multi = { annotation, rect: [], segments: [{ pageIndex: 0, chars: [...pages[0].text], start: 6, end: 9 }, { pageIndex: 1, chars: [...pages[1].text], start: 0, end: 4 }] };
  assert.deepEqual(canonicalSelection(multi, pages), { selectedText: 'end\n\nBeta', startOffset: 6, endOffset: 15, page: 1 });
  assert.throws(() => canonicalSelection({ ...multi, segments: [...multi.segments, multi.segments[0]] }, pages));
  const message = { channel: 'goodpoint-zotero', version: 1, documentId: 'doc', loadId: 'new', requestId: 'request', type: 'ready', payload: null };
  assert.equal(isReaderMessage(message, 'doc', 'new'), true);
  assert.equal(isReaderMessage(message, 'doc', 'old'), false);
  assert.equal(isReaderMessage(message, 'other', 'new'), false);
  assert.equal(isReaderMessage({ ...message, version: 2 }, 'doc', 'new'), false);
  console.log('PASS: page-scoped canonical mapping, repeated passages, ligatures, UTF-16, cross-page offsets and bridge generations.');
} finally { await vite.close(); }
