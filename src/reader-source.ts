import { api, type DocumentRecord } from "./api";
import type { LibrarySource } from "./library-demo";

export function getReaderSections(source: LibrarySource) {
  if (source.remote && source.pages) {
    return source.pages.map(page => {
      let offset = page.startOffset;
      return {
        title: source.pages!.length > 1 ? `Página ${page.page}` : "",
        titleStartOffset: null,
        paragraphs: page.text.split(/(\r?\n[\t ]*\r?\n)/).flatMap(text => {
          const startOffset = offset;
          offset += text.length;
          return text.trim() ? [{ text, startOffset, researchStartOffset: startOffset, page: page.page }] : [];
        }),
      };
    });
  }
  let offset = 0;
  let researchOffset = 0;
  return source.document.sections.map(section => {
    const titleStartOffset = section.title ? researchOffset : null;
    if (section.title) researchOffset += section.title.length + 2;
    return {
      title: section.title,
      titleStartOffset,
      paragraphs: section.paragraphs.map(text => {
        const startOffset = offset;
        const researchStartOffset = researchOffset;
        offset += text.length + 2;
        if (text) researchOffset += text.length + 2;
        return { text, startOffset, researchStartOffset, page: 1 };
      }),
    };
  });
}

// The visible reader stays unchanged; only its text is prepared for research.
// Reuse the saved document across reloads without replacing existing originals.
export async function restoreResearchDocument(source: LibrarySource, signal: AbortSignal): Promise<string | null> {
  if (source.remote) return source.id;
  const text = source.document.sections.flatMap(section => [section.title, ...section.paragraphs]).filter(Boolean).join("\n\n");
  const key = `goodpoint.research-document.${source.id}`;
  const savedId = localStorage.getItem(key);
  if (savedId) {
    try {
      const saved = await api<{ text: string }>(`/documents/${savedId}/content`, "GET", undefined, signal);
      if (saved.text === text) return savedId;
    } catch (error) {
      if (!(error instanceof Error && "status" in error && error.status === 404)) throw error;
    }
  }
  return null;
}

export async function ensureResearchDocument(source: LibrarySource, signal: AbortSignal) {
  const existingId = await restoreResearchDocument(source, signal);
  if (existingId) return existingId;
  const text = source.document.sections.flatMap(section => [section.title, ...section.paragraphs]).filter(Boolean).join("\n\n");
  const key = `goodpoint.research-document.${source.id}`;
  const form = new FormData();
  form.append("file", new File([text], "reading-context.txt", { type: "text/plain" }));
  form.append("title", source.document.title);
  form.append("authors", source.document.authors);
  const saved = await api<DocumentRecord>("/documents", "POST", form, signal);
  localStorage.setItem(key, saved.id);
  return saved.id;
}
