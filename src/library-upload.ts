import type { LibraryEntry, LibraryFolder, LibrarySource } from "./library-demo";
import { api, loadSource, type DocumentRecord, type FolderRecord } from "./api";

export async function importRemoteFiles(files: File[], parentPath: string[]) {
  const folders = await api<FolderRecord[]>("/folders");
  const folderIds: string[] = [];
  const errors: string[] = [];
  let firstSource: { source: LibrarySource; path: string[] } | undefined;

  for (const file of files) {
    if (!/\.(pdf|txt|md)$/i.test(file.name)) {
      errors.push(`${file.name}: formato no admitido.`);
      continue;
    }
    try {
      const path = [...parentPath];
      for (const name of (file.webkitRelativePath || "").split("/").slice(0, -1)) {
        const parentId = path.at(-1) ?? null;
        let folder = folders.find(item => item.parentId === parentId && item.name.toLocaleLowerCase() === name.toLocaleLowerCase());
        if (!folder) {
          folder = await api<FolderRecord>("/folders", "POST", { name, parentId });
          folders.push(folder);
        }
        path.push(folder.id);
        folderIds.push(folder.id);
      }
      const form = new FormData();
      form.append("file", file);
      if (path.length) form.append("folderId", path.at(-1)!);
      const record = await api<DocumentRecord>("/documents", "POST", form);
      if (!firstSource) firstSource = { source: await loadSource(record), path };
    } catch (error) {
      errors.push(`${file.name}: ${error instanceof Error ? error.message : "No se pudo importar."}`);
    }
  }
  return { firstSource, folderIds, errors };
}

export async function importLibraryFiles(files: File[]) {
  const entries: LibraryEntry[] = [];
  const folderIds: string[] = [];
  let firstSource: { source: LibrarySource; path: string[] } | undefined;
  let skippedFiles = 0;
  let failedFiles = 0;

  for (const file of files) {
    const directories = file.webkitRelativePath.split("/").slice(0, -1);
    const path: string[] = [];
    let siblings = entries;

    for (const name of directories) {
      let folder = siblings.find((entry): entry is LibraryFolder => "children" in entry && entry.name === name);
      if (!folder) {
        folder = { id: crypto.randomUUID(), name, children: [] };
        siblings.push(folder);
        folderIds.push(folder.id);
      }
      path.push(folder.id);
      siblings = folder.children;
    }

    // Directory pickers do not filter their contents with the input's accept attribute.
    if (!/\.(txt|md)$/i.test(file.name)) {
      skippedFiles++;
      continue;
    }

    try {
      const content = await file.text();
      const source: LibrarySource = {
        id: crypto.randomUUID(),
        label: file.name,
        lang: "es",
        document: {
          title: file.name,
          subtitle: "",
          authors: "Archivo local",
          sections: [{ title: "Contenido", paragraphs: content.split(/\r?\n\s*\r?\n/).filter(Boolean) }],
        },
      };
      siblings.push(source);
      firstSource ??= { source, path };
    } catch {
      failedFiles++;
    }
  }

  return { entries, folderIds, firstSource, skippedFiles, failedFiles };
}
