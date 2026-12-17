import assert from "node:assert/strict";
import { createServer } from "vite";

// Run with the local backend in mock mode and its matching frontend origin.
process.env.VITE_USE_BACKEND = "true";
process.env.VITE_API_BASE_URL ||= "http://127.0.0.1:8787";
const vite = await createServer({ server: { middlewareMode: true, hmr: false }, appType: "custom" });
const base = process.env.VITE_API_BASE_URL + "/api";
const origin = process.env.FRONTEND_ORIGIN || "http://localhost:5174";
const nativeFetch = globalThis.fetch;
globalThis.fetch = (url, init = {}) => nativeFetch(url, { ...init, headers: { ...init.headers, Origin: origin } });
let rootFolder;
try {
  const { api } = await vite.ssrLoadModule("/src/api.ts");
  const { importRemoteFiles } = await vite.ssrLoadModule("/src/library-upload.ts");
  assert.equal((await api("/health")).mode, "mock", "Verification requires the mock backend");
  rootFolder = await api("/folders", "POST", { name: `FE verification ${Date.now()}`, parentId: null });
  const text = "Una cita de prueba.\n\nSegundo párrafo de prueba.";
  const file = (name, path) => {
    const result = new File([text], name, { type: "text/plain" });
    Object.defineProperty(result, "webkitRelativePath", { value: path });
    return result;
  };
  const imported = await importRemoteFiles([
    file("uno.txt", "Lecturas/uno.txt"), file("dos.md", "Lecturas/dos.md"), file("omitido.png", "Lecturas/omitido.png"),
  ], [rootFolder.id]);
  assert.equal(imported.errors.length, 1);
  assert.equal(new Set(imported.folderIds).size, 1, "Sibling uploads must reuse their parent folder");
  assert.equal(imported.firstSource.source.pages[0].text, text);
  const folderId = imported.firstSource.path.at(-1);
  const saved = (await api("/documents")).filter(item => item.folderId === folderId);
  assert.equal(saved.length, 2);
  const documentId = imported.firstSource.source.id;
  const highlight = await api(`/documents/${documentId}/highlights`, "POST", { selectedText: "Una cita", startOffset: 0, endOffset: 8, page: 1 });
  const question = await api(`/documents/${documentId}/questions`, "POST", { content: "¿Qué explica la cita?" });
  await api(`/highlights/${highlight.id}`, "PATCH", { isFavorite: true, note: "Nota persistente", questionIds: [question.id] });
  const recovered = (await api(`/documents/${documentId}/highlights`))[0];
  assert.equal(recovered.isFavorite, true);
  assert.equal(recovered.note, "Nota persistente");
  assert.deepEqual(recovered.questionIds, [question.id]);
  const research = await api("/research", "POST", { question: "¿Qué explica la cita?", documentId, selectedText: "Una cita", highlightIds: [highlight.id], allowExternal: false, allowWeb: false });
  assert.ok(research.conversationId);
  assert.equal((await api(`/conversations/${research.conversationId}/messages`)).length, 2);
  console.log("PASS: nested upload, partial import, extracted text, saved highlights, favorites, notes, linked questions and mock conversation recovery.");
} finally {
  // Only remove records created inside this verification's unique root folder.
  const headers = { "X-Local-Client": "labasad", Origin: origin };
  if (rootFolder) {
    const folders = await (await nativeFetch(base + "/folders", { headers })).json();
    const folderIds = new Set([rootFolder.id]);
    for (let changed = true; changed;) {
      changed = false;
      for (const folder of folders) if (folderIds.has(folder.parentId) && !folderIds.has(folder.id)) { folderIds.add(folder.id); changed = true; }
    }
    const records = await (await nativeFetch(base + "/documents", { headers })).json();
    for (const record of records.filter(item => folderIds.has(item.folderId))) {
      const response = await nativeFetch(base + "/documents/" + record.id, { method: "DELETE", headers });
      assert.equal(response.status, 204);
    }
    for (const id of [...folderIds].reverse()) {
      const response = await nativeFetch(base + "/folders/" + id, { method: "DELETE", headers });
      assert.equal(response.status, 204);
    }
  }
  globalThis.fetch = nativeFetch;
  await vite.close();
}
