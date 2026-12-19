import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

const vite = await createServer({ server: { middlewareMode: true, hmr: false }, appType: "custom", cacheDir: ".validation/highlight-cache" });
const nativeFetch = globalThis.fetch;
try {
  const { CardActions } = await vite.ssrLoadModule("/src/make/CardActions.tsx");
  for (const [ids, label] of [[[], 'Añadir a carpeta'], [['a'], 'Añadido a 1 carpeta'], [['a', 'b'], 'Añadido a 2 carpetas']]) {
    const markup = renderToStaticMarkup(React.createElement(CardActions, { selectionKind: 'folders', linkedQuestionIds: ids, preguntas: [] }));
    assert.ok(markup.includes(label), 'Original selector must show the saved folder count');
  }
  const { highlightMarkdown, saveHighlightToFolder, savedHighlightFiles, applyHighlightFolders } = await vite.ssrLoadModule("/src/highlight-export.ts");
  const source = { text: 'Texto íntegro, «con citas».\nSegunda línea.\n\n# Original', page: 24, document: 'Documento real.pdf', author: 'Autora real' };
  const expected = `Documento: ${source.document}\nAutor: ${source.author}\nPágina: 24\n\nSubrayado\n---------\n\n${source.text}\n`;
  assert.equal(highlightMarkdown(source), expected);
  for (const patch of [{ text: '' }, { page: null }, { page: 0 }, { author: '' }, { document: '' }]) {
    assert.throws(() => highlightMarkdown({ ...source, ...patch }), /Faltan datos/);
  }
  globalThis.fetch = async () => new Response(JSON.stringify({ error: { message: 'Folder not found' } }), { status: 404 });
  await assert.rejects(saveHighlightToFolder(source, 'deleted-folder'), /Folder not found/);
  const records = [];
  const contents = new Map();
  let writes = 0;
  globalThis.fetch = async (url, options) => {
    const path = new URL(url).pathname.replace('/api', '');
    if (path === '/documents' && options.method === 'GET') return Response.json(records);
    if (path.endsWith('/content')) return Response.json({ text: contents.get(path.split('/')[2]) });
    if (options.method === 'POST') {
      writes++;
      const file = options.body.get('file');
      assert.equal(file.type, 'text/markdown');
      assert.match(file.name, /^subrayado-p24-.+\.md$/);
      assert.equal(await file.text(), highlightMarkdown(identified));
      const document = { id: String(records.length + 1), folderId: options.body.get('folderId'), title: file.name, mimeType: 'text/markdown' };
      records.push(document);
      contents.set(document.id, await file.text());
      return Response.json(document, { status: 201 });
    }
    if (options.method === 'PATCH') {
      writes++;
      const record = records.find(document => document.id === path.split('/')[2]);
      record.folderId = JSON.parse(options.body).folderId;
      return Response.json(record);
    }
    throw Error('Unexpected request: ' + path);
  };
  const identified = { ...source, sourceId: 'original', highlightId: 'highlight-1' };
  await applyHighlightFolders(identified, ['a', 'b']);
  assert.equal(writes, 2);
  assert.deepEqual((await savedHighlightFiles(identified)).map(document => document.folderId), ['a', 'b'], 'Reload restores saved checkboxes');
  await applyHighlightFolders(identified, ['a', 'b']);
  assert.equal(writes, 2, 'Applying unchanged selection must not duplicate exports');
  await Promise.all([
    saveHighlightToFolder(identified, 'a'),
    saveHighlightToFolder(identified, 'a'),
    applyHighlightFolders(identified, ['a', 'b']),
  ]);
  assert.equal(writes, 2, 'Direct and concurrent saves reuse the existing folder entry');
  await saveHighlightToFolder({ ...identified, document: 'Título actualizado.pdf', author: 'Autora actualizada' }, 'a');
  assert.equal(writes, 2, 'Changed source metadata must not duplicate the same highlight');
  await applyHighlightFolders(identified, ['b']);
  assert.equal(records[0].folderId, null, 'Unchecking detaches file from folder without deleting it');
  assert.equal(records[1].folderId, 'b');
  await Promise.all([
    saveHighlightToFolder(identified, 'a'),
    saveHighlightToFolder(identified, 'a'),
  ]);
  assert.equal(records.length, 2, 'Readding a detached highlight reuses its file');
  assert.equal(writes, 4, 'Concurrent readding moves the file only once');
  await Promise.all([
    saveHighlightToFolder(identified, 'c'),
    saveHighlightToFolder(identified, 'c'),
  ]);
  assert.equal(records.filter(document => document.folderId === 'c').length, 1, 'Concurrent first saves create only one file per folder');
  assert.deepEqual((await savedHighlightFiles({ ...identified, highlightId: 'other' })), [], 'Identical quotes with different highlight IDs remain distinct');
  for (const id of ['duplicate-1', 'duplicate-2']) {
    records.push({ ...records[0], id, folderId: 'a' });
    contents.set(id, highlightMarkdown(identified));
  }
  await applyHighlightFolders(identified, ['a', 'b', 'c']);
  assert.equal(records.filter(document => document.folderId === 'a').length, 1, 'Existing triplicates leave only one copy in the folder');
  assert.equal(records.filter(document => document.folderId === null).length, 2, 'Extra files are preserved outside the folder');
  console.log('PASS: selector count, membership reload, repeated and concurrent saves, removal and readding, stable highlight identity and exact Markdown exports.');

} finally {
  globalThis.fetch = nativeFetch;
  await vite.close();
}
