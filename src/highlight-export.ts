import { api, type DocumentRecord } from "./api";

export type HighlightExport = { sourceId?: string; highlightId?: string; text: string; page: number | null; document: string; author: string };

function highlightIdentity(source: HighlightExport) {
  return source.sourceId && source.highlightId ? `<!-- goodpoint-highlight:${encodeURIComponent(source.sourceId)}:${encodeURIComponent(source.highlightId)} -->` : "";
}

const pendingSaves = new Map<string, Promise<DocumentRecord>>();
let librarySnapshot: Promise<DocumentRecord[]> | undefined;
let snapshotTime = 0;
const contents = new Map<string, Promise<{ text: string }>>();
function invalidateLibrarySnapshot() { librarySnapshot = undefined; }
if (typeof window !== "undefined") window.addEventListener("library-updated", invalidateLibrarySnapshot);

function libraryDocuments() {
  if (typeof window === "undefined") return api<DocumentRecord[]>("/documents");
  if (!librarySnapshot || Date.now() - snapshotTime > 2000) {
    snapshotTime = Date.now();
    librarySnapshot = api<DocumentRecord[]>("/documents").catch(error => {
      librarySnapshot = undefined;
      throw error;
    });
  }
  return librarySnapshot;
}

/** Preserve source text verbatim; refuse to invent missing source metadata. */
export function highlightMarkdown(source: HighlightExport) {
  if (!source.text || !source.document.trim() || !source.author.trim() || !Number.isInteger(source.page) || source.page! < 1) {
    throw Error("Faltan datos de origen: documento, autor, página o texto del subrayado.");
  }
  const identity = highlightIdentity(source) ? `\n${highlightIdentity(source)}\n` : "";
  return `Documento: ${source.document}\nAutor: ${source.author}\nPágina: ${source.page}\n\nSubrayado\n---------\n\n${source.text}\n${identity}`;
}

export async function saveHighlightToFolder(source: HighlightExport, folderId: string) {
  const markdown = highlightMarkdown(source);
  const key = highlightIdentity(source) || markdown;
  // Serialize saves for this highlight, including calls from different cards.
  const previous = pendingSaves.get(key);
  const pending = (async () => {
    await previous?.catch(() => {});
    const saved = await savedHighlightFiles(source);
    const existing = saved.find(document => document.folderId === folderId);
    if (existing) return existing;
    const detached = saved.find(document => document.folderId === null);
    if (detached) return api<DocumentRecord>(`/documents/${detached.id}`, "PATCH", { folderId });
    const filename = `subrayado-p${source.page}-${crypto.randomUUID()}.md`;
    const form = new FormData();
    form.append("file", new File([markdown], filename, { type: "text/markdown" }));
    form.append("folderId", folderId);
    return api<DocumentRecord>("/documents", "POST", form);
  })();
  pendingSaves.set(key, pending);
  try { return await pending; }
  finally {
    invalidateLibrarySnapshot();
    if (pendingSaves.get(key) === pending) pendingSaves.delete(key);
  }
}

/** Read actual saved files, so membership survives closing the card and reloading. */
export async function savedHighlightFiles(source: HighlightExport, signal?: AbortSignal) {
  const markdown = highlightMarkdown(source);
  const documents = await libraryDocuments();
  const candidates = documents.filter(document => document.mimeType === "text/markdown" && /^subrayado-p\d+-/.test(document.title));
  const matches = await Promise.all(candidates.map(async document => {
    // Share reads across cards; a card's cancellation must not cancel other readers.
    const key = JSON.stringify(document);
    let pending = typeof window !== "undefined" ? contents.get(key) : undefined;
    if (!pending) {
      pending = api<{ text: string }>(`/documents/${document.id}/content`).catch(error => {
        contents.delete(key);
        throw error;
      });
      if (typeof window !== "undefined") contents.set(key, pending);
    }
    const content = await pending;
    // Older exports have no identity comment; compare all original metadata and text.
    const identity = highlightIdentity(source);
    return (identity && content.text.endsWith(`\n${identity}\n`)) || content.text === markdown || content.text === highlightMarkdown({ ...source, highlightId: undefined, sourceId: undefined }) ? document : null;
  }));
  return matches.filter((document): document is DocumentRecord => document !== null);
}

/** Apply only differences. Removing a folder keeps the Markdown in the library root. */
export async function reconcileHighlightFolders(source: HighlightExport, signal?: AbortSignal) {
  const saved = await savedHighlightFiles(source, signal);
  const seen = new Set<string>();
  let changed = false;
  for (const document of saved) {
    if (!document.folderId) continue;
    if (seen.has(document.folderId)) {
      await api(`/documents/${document.id}`, "PATCH", { folderId: null }, signal);
      document.folderId = null;
      changed = true;
    } else seen.add(document.folderId);
  }
  if (changed) invalidateLibrarySnapshot();
  return saved;
}

export async function applyHighlightFolders(source: HighlightExport, folderIds: string[], signal?: AbortSignal) {
  const saved = await reconcileHighlightFolders(source, signal);
  const wanted = new Set(folderIds);
  for (const document of saved) {
    if (document.folderId && !wanted.has(document.folderId)) {
      await api(`/documents/${document.id}`, "PATCH", { folderId: null }, signal);
      invalidateLibrarySnapshot();
    }
  }
  for (const folderId of wanted) {
    if (!saved.some(document => document.folderId === folderId)) {
      await saveHighlightToFolder(source, folderId);
    }
  }
}
