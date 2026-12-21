import React, { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "./make/components/ui/button";
import { demoLibrary, type LibraryEntry, type LibraryFolder, type LibrarySource } from "./library-demo";
import { api, loadSource, type FolderRecord, type DocumentRecord } from "./api";
import { importRemoteFiles, resolveUploadPath, type UploadPosition } from "./library-upload";
import { useEntityStatuses, entityStateLabels } from './use-entity-statuses';
import avatar from "./assets/sidebar/avatar.png";
import starIcon from "./assets/sidebar/star.svg";
import switchIcon from "./assets/sidebar/switch.svg";
import searchIcon from "./assets/sidebar/search.svg";
import compactSearchIcon from "./assets/sidebar/search-compact.svg";
import loaderIcon from "./assets/sidebar/loader-circle.svg";
import closeIcon from "./assets/sidebar/x.svg";
import uploadIcon from "./assets/sidebar/upload.svg";
import addFolderIcon from "./assets/sidebar/folder-add.svg";
import openFolderIcon from "./assets/sidebar/folder-open.svg";
import nestedOpenIcon from "./assets/sidebar/nested-open.svg";
import folderIcon from "./assets/sidebar/folder.svg";
import downIcon from "./assets/sidebar/chevron-down.svg";
import rightIcon from "./assets/sidebar/chevron-right.svg";
import "./library-sidebar.css";

type FolderSubmission = "idle" | "saving" | "duplicate" | "error";



type LibrarySidebarProps = {
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
  onSelectSource: (source: LibrarySource) => void;
  onOpenEntities?: () => void;
  favoritesOpen?: boolean;
  onFavoritesChange: () => void;
};

function matchesQuery(entry: LibraryEntry, query: string): boolean {
  if ("children" in entry) {
    return entry.name.toLocaleLowerCase().includes(query) ||
      entry.children.some((child) => matchesQuery(child, query));
  }
  return entry.label.toLocaleLowerCase().includes(query) ||
    entry.document.title.toLocaleLowerCase().includes(query);
}

function insertFolder(entries: LibraryEntry[], parentId: string | null, folder: LibraryFolder): LibraryEntry[] {
  if (parentId === null) return [folder, ...entries];

  return entries.map((entry) => {
    if (!("children" in entry)) return entry;
    const children = entry.id === parentId
      ? [folder, ...entry.children]
      : insertFolder(entry.children, parentId, folder);
    return { ...entry, children };
  });
}

function folderNameExists(entries: LibraryEntry[], name: string) {
  return entries.some((entry) => "children" in entry && entry.name.toLocaleLowerCase() === name.toLocaleLowerCase());
}

function nextFolderName(entries: LibraryEntry[]) {
  const base = "Sin título";
  let name = base;
  for (let suffix = 2; folderNameExists(entries, name); suffix++) {
    name = `${base} ${suffix}`;
  }
  return name;
}

function mergeLibraryEntries(remote: LibraryEntry[], local: LibraryEntry[], folderIds = new Map<string, string>()): LibraryEntry[] {
  return [
    ...remote.map(entry => {
      if (!("children" in entry)) return entry;
      const demo = local.find((item): item is LibraryFolder => "children" in item && item.name === entry.name);
      if (!demo) return entry;
      folderIds.set(demo.id, entry.id);
      return { ...entry, children: mergeLibraryEntries(entry.children, demo.children, folderIds) };
    }),
    ...local.filter(entry => !remote.some(item => item.id === entry.id || item.id === entry.persistentId ||
      ("children" in entry && "children" in item && entry.name === item.name))),
  ];
}

export function LibrarySidebar({ expanded, onExpandedChange, onSelectSource, onOpenEntities, favoritesOpen, onFavoritesChange }: LibrarySidebarProps) {
  const [entries, setEntries] = useState<LibraryEntry[]>(demoLibrary);
  useEffect(() => {
    const controller = new AbortController();
    let generation = 0;
    async function refresh() {
      const current = ++generation;
      try {
        const [folders, documents] = await Promise.all([
          api<FolderRecord[]>("/folders", "GET", undefined, controller.signal),
          api<DocumentRecord[]>("/documents", "GET", undefined, controller.signal),
        ]);
        const sources = await Promise.all(documents.map(document => loadSource(document, controller.signal)));
        if (controller.signal.aborted || current !== generation) return;
        const tree = new Map(folders.map(folder => [folder.id, { id: folder.id, name: folder.name, children: [] } as LibraryFolder]));
        const roots: LibraryEntry[] = [];
        folders.forEach(folder => (tree.get(folder.parentId ?? "")?.children ?? roots).push(tree.get(folder.id)!));
        documents.forEach((document, index) => (tree.get(document.folderId ?? "")?.children ?? roots).push(sources[index]));
        const folderIds = new Map<string, string>();
        setEntries(mergeLibraryEntries(roots, demoLibrary, folderIds));
        const persistedId = (id: string) => folderIds.get(id) ?? id;
        setOpenFolders(current => new Set([...current].map(persistedId)));
        setClosedSearchFolders(current => new Set([...current].map(persistedId)));
        setSelection(current => ({ ...current, id: persistedId(current.id), path: current.path.map(persistedId) }));
      } catch (error) {
        if (!controller.signal.aborted) setUploadError(error instanceof Error ? error.message : "No se pudo cargar la biblioteca.");
      }
    }
    void refresh();
    window.addEventListener("library-updated", refresh);
    return () => { controller.abort(); window.removeEventListener("library-updated", refresh); };
  }, []);
  const [selection, setSelection] = useState({ id: "research", path: ["research"], folder: true });
  const [openFolders, setOpenFolders] = useState(new Set(["research", "fieldwork"]));
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchFromCompact, setSearchFromCompact] = useState(false);
  const [query, setQuery] = useState("");
  const [closedSearchFolders, setClosedSearchFolders] = useState(new Set<string>());
  const [folderName, setFolderName] = useState("");
  const [creation, setCreation] = useState<{ parentId: string | null; path: string[] } | null>(null);
  const [folderSubmission, setFolderSubmission] = useState<FolderSubmission>("idle");
  const [uploadError, setUploadError] = useState("");
  const [uploading, setUploading] = useState(false);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [dropInsertion, setDropInsertion] = useState<{ id: string; edge: "before" | "after" } | null>(null);
  const [uploadStatus, setUploadStatus] = useState("");
  const uploadInProgress = useRef(false);
  useEffect(() => {
    function clearDrop() { setDropTarget(null); setDropInsertion(null); }
    function cancelDrop(event: KeyboardEvent) { if (event.key === "Escape") clearDrop(); }
    window.addEventListener("dragend", clearDrop);
    window.addEventListener("drop", clearDrop);
    window.addEventListener("keydown", cancelDrop);
    return () => {
      window.removeEventListener("dragend", clearDrop);
      window.removeEventListener("drop", clearDrop);
      window.removeEventListener("keydown", cancelDrop);
    };
  }, []);
  const search = useRef<HTMLInputElement>(null);
  const searchTrigger = useRef<HTMLButtonElement>(null);
  const createTrigger = useRef<HTMLButtonElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const folderSaveTimer = useRef<number>();
  const fileInput = useRef<HTMLInputElement>(null);
  const directoryInput = useRef<HTMLInputElement>(null);
  const uploadMenu = useRef<HTMLDetailsElement>(null);
  const restoreFocus = useRef<"search" | "create" | null>(null);
  const searching = expanded && searchOpen;
  const filter = searching ? query.trim().toLocaleLowerCase() : "";
  const visibleEntityDocuments: string[] = [];
  function collectEntityDocuments(items: LibraryEntry[], parentMatches = false) {
    if (!expanded) return;
    for (const entry of items) {
      if (!(parentMatches || matchesQuery(entry, filter))) continue;
      if ('children' in entry) {
        if (filter ? !closedSearchFolders.has(entry.id) : openFolders.has(entry.id)) collectEntityDocuments(entry.children, parentMatches || entry.name.toLocaleLowerCase().includes(filter));
      } else if (entry.remote && entry.mimeType === 'application/pdf') visibleEntityDocuments.push(entry.id);
    }
  }
  collectEntityDocuments(entries);
  const entityStatuses = useEntityStatuses(visibleEntityDocuments);
  const savingFolder = folderSubmission === "saving";
  const duplicateFolder = folderSubmission === "duplicate";
  const folderSaveFailed = folderSubmission === "error";
  const selectFolderName = useCallback((input: HTMLInputElement | null) => {
    folderInput.current = input;
    input?.focus();
    input?.select();
  }, []);

  const finishFolder = useCallback(() => {
    window.clearTimeout(folderSaveTimer.current);
    setCreation(null);
    setFolderName("");
    setFolderSubmission("idle");
    restoreFocus.current = "create";
  }, []);

  useEffect(() => {
    if (!expanded || !creation || searching) return;

    function cancelOnEscape(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      event.preventDefault();
      finishFolder();
    }

    document.addEventListener("keydown", cancelOnEscape);
    return () => document.removeEventListener("keydown", cancelOnEscape);
  }, [creation, expanded, finishFolder, searching]);

  useEffect(() => () => window.clearTimeout(folderSaveTimer.current), []);

  useEffect(() => {
    function closeUploadMenu(event: PointerEvent | KeyboardEvent) {
      const menu = uploadMenu.current;
      if (!menu?.open) return;
      if (event instanceof KeyboardEvent) {
        if (event.key !== "Escape") return;
        event.preventDefault();
        menu.querySelector("summary")?.focus();
      } else if (menu.contains(event.target as Node)) return;
      menu.open = false;
    }

    document.addEventListener("pointerdown", closeUploadMenu);
    document.addEventListener("keydown", closeUploadMenu);
    return () => {
      document.removeEventListener("pointerdown", closeUploadMenu);
      document.removeEventListener("keydown", closeUploadMenu);
    };
  }, []);

  useEffect(() => {
    if (searching) {
      search.current?.focus();
    } else if (restoreFocus.current) {
      const controls = { search: searchTrigger, create: createTrigger };
      controls[restoreFocus.current].current?.focus();
      restoreFocus.current = null;
    }
  }, [expanded, searching, creation]);

  function updateQuery(value: string) {
    setQuery(value);
    setClosedSearchFolders(new Set());
  }

  function startSearch() {
    setSearchFromCompact(!expanded);
    setSearchOpen(true);
    onExpandedChange(true);
  }

  function closeSearch() {
    setSearchOpen(false);
    updateQuery("");
    if (searchFromCompact) onExpandedChange(false);
    restoreFocus.current = "search";
  }

  function toggleFolder(id: string) {
    const setFolderState = filter ? setClosedSearchFolders : setOpenFolders;
    setFolderState((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function startFolder() {
    const path = creation?.path ?? (expanded ? (selection.folder ? selection.path : selection.path.slice(0, -1)) : []);
    if (!creation) {
      const siblings = path.reduce((items, id) => {
        const folder = items.find((item): item is LibraryFolder => item.id === id && "children" in item);
        return folder?.children ?? [];
      }, entries);
      setFolderName(nextFolderName(siblings));
      setCreation({ parentId: path.at(-1) ?? null, path });
    } else {
      folderInput.current?.focus();
    }
    setOpenFolders((current) => new Set([...current, ...path]));
    setSearchOpen(false);
    updateQuery("");
    onExpandedChange(true);
  }

  async function createFolder(event: React.FormEvent, siblings: LibraryEntry[]) {
    event.preventDefault();
    const name = folderName.trim();
    if (!name || !creation || savingFolder || duplicateFolder) return;
    if (folderNameExists(siblings, name)) {
      setFolderSubmission("duplicate");
      folderInput.current?.focus();
      return;
    }

    folderInput.current?.focus();
    setFolderSubmission("saving");
    try {
      // Demo folders have no persisted identity; new folders there start at the library root.
      const parentId = creation.parentId && /^[0-9a-f-]{36}$/i.test(creation.parentId) ? creation.parentId : null;
      const folder = await api<FolderRecord>("/folders", "POST", { name, parentId });
      window.dispatchEvent(new Event("library-updated"));
      setSelection({ id: folder.id, path: parentId ? [...creation.path, folder.id] : [folder.id], folder: true });
      finishFolder();
    } catch {
      setFolderSubmission("error");
    }
  }

  async function selectSource(source: LibrarySource, path: string[]) {
    setSelection({ id: source.id, path: [...path, source.id], folder: false });
    if (searching) setOpenFolders((current) => new Set([...current, ...path]));
    setSearchOpen(false);
    updateQuery("");
    if (searching && searchFromCompact) onExpandedChange(false);
    onSelectSource(source);
  }

  function chooseUpload(input: HTMLInputElement | null) {
    if (uploadMenu.current) uploadMenu.current.open = false;
    input?.click();
  }

  async function uploadFiles(files: File[], path: string[], reveal = false,
    insertion?: { source: LibrarySource; edge: "before" | "after" }) {
    if (!files.length || uploadInProgress.current) return;
    uploadInProgress.current = true;
    setUploadError("");
    setUploading(true);
    setUploadStatus("Importando archivos…");

    try {
      const supported = files.filter(file => /\.(pdf|txt|md)$/i.test(file.name));
      const destination = supported.length ? await resolveUploadPath(entries, path) : [];
      let position: UploadPosition | undefined;
      if (insertion && supported.length) {
        // Resolve demo aliases against their persisted sibling before requesting an exact gap.
        const documents = await api<DocumentRecord[]>("/documents");
        const anchor = documents.find(document => document.folderId === (destination.at(-1) ?? null) &&
          (document.id === insertion.source.id || document.id === insertion.source.persistentId ||
            (!insertion.source.remote && document.title === insertion.source.document.title)));
        if (!anchor) throw new Error("El documento de referencia ya no está disponible en esta carpeta. Actualiza la biblioteca e inténtalo de nuevo.");
        position = insertion.edge === "before" ? { beforeId: anchor.id } : { afterId: anchor.id };
      }
      const imported = await importRemoteFiles(files, destination, position);
      window.dispatchEvent(new Event("library-updated"));
      // Selecting the imported source must not open the target folder on a drop.
      if (imported.firstSource) {
        const { source, path: sourcePath } = imported.firstSource;
        setSelection({ id: source.id, path: [...sourcePath, source.id], folder: false });
        onSelectSource(source);
      }
      if (reveal) {
        setOpenFolders(current => new Set([...current, ...destination, ...imported.folderIds]));
        setSearchOpen(false);
        updateQuery("");
        onExpandedChange(true);
      }
      setUploadError(imported.errors.join(" "));
      if (imported.errors.length) onExpandedChange(true);
      setUploadStatus(imported.firstSource ? "Archivos importados." : "");
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : "No se pudieron importar los archivos. Inténtalo de nuevo.");
      setUploadStatus("");
      onExpandedChange(true);
    } finally {
      uploadInProgress.current = false;
      setUploading(false);
    }
  }

  function chooseFiles(event: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    void uploadFiles(files, selection.folder ? selection.path : selection.path.slice(0, -1), true);
  }

  function isFileDrag(event: React.DragEvent) {
    return Array.from(event.dataTransfer.types).includes("Files");
  }

  function treeDropEvents(items: LibraryEntry[], path: string[]) {
    function nearestGap(event: React.DragEvent<HTMLUListElement>) {
      if (filter || event.target !== event.currentTarget) return null;
      const candidates = Array.from(event.currentTarget.children).flatMap(element => {
        const source = items.find((item): item is LibrarySource => !("children" in item) && item.id === (element as HTMLElement).dataset.sourceId);
        if (!source) return [];
        const bounds = element.getBoundingClientRect();
        const edge = event.clientY < bounds.top + bounds.height / 2 ? "before" as const : "after" as const;
        return [{ source, edge, distance: Math.abs(event.clientY - (edge === "before" ? bounds.top : bounds.bottom)) }];
      });
      return candidates.sort((a, b) => a.distance - b.distance)[0] ?? null;
    }
    return {
      onDragOver(event: React.DragEvent<HTMLUListElement>) {
        if (!isFileDrag(event) || uploadInProgress.current) return;
        const gap = nearestGap(event);
        if (!gap) return;
        event.preventDefault();
        event.stopPropagation();
        event.dataTransfer.dropEffect = "copy";
        setDropTarget(null);
        setDropInsertion({ id: gap.source.id, edge: gap.edge });
      },
      onDrop(event: React.DragEvent<HTMLUListElement>) {
        if (!isFileDrag(event)) return;
        const gap = nearestGap(event);
        if (!gap) return;
        event.preventDefault();
        event.stopPropagation();
        setDropInsertion(null);
        setDropTarget(null);
        void uploadFiles(Array.from(event.dataTransfer.files), path, false, gap);
      },
    };
  }

  function renderFolderForm(siblings: LibraryEntry[]) {
    return (
      <form className="library-new-folder" onSubmit={(event) => createFolder(event, siblings)}
        data-submission={folderSubmission}>
        <div className="library-folder-field" data-active="true">
          <img src={folderIcon} alt="" />
          <input ref={selectFolderName} aria-label="Nombre de la carpeta"
            required readOnly={savingFolder} value={folderName} aria-invalid={duplicateFolder || undefined}
            aria-describedby={duplicateFolder || folderSaveFailed ? "library-folder-error" : undefined}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }}
            onChange={(event) => { setFolderName(event.target.value); setFolderSubmission("idle"); }} />
          {savingFolder
            ? <img className="library-folder-pending" src={loaderIcon} alt="Creando…" role="status" />
            : <img src={rightIcon} alt="" />}
        </div>
        {(duplicateFolder || folderSaveFailed) && (
          <p id="library-folder-error" role="alert">
            {duplicateFolder ? "Ya existe una carpeta con ese nombre aquí."
              : "No se pudo crear la carpeta. Pulsa Intro para reintentar."}
          </p>
        )}
      </form>
    );
  }

  function renderEntries(items: LibraryEntry[], path: string[] = [], parentMatches = false): React.ReactNode[] {
    const visibleItems = items.filter((entry) => expanded
      ? parentMatches || matchesQuery(entry, filter)
      : "children" in entry);

    return visibleItems.map((entry) => {
      const selected = entry.id === selection.id;
      if (!("children" in entry)) {
        return (
          <li key={entry.id} className="library-source-item" data-source-id={entry.id} data-insert={dropInsertion?.id === entry.id ? dropInsertion.edge : undefined}
            onDragOver={event => {
              if (!isFileDrag(event) || uploadInProgress.current || filter) return;
              event.preventDefault();
              event.stopPropagation();
              event.dataTransfer.dropEffect = "copy";
              const bounds = event.currentTarget.getBoundingClientRect();
              setDropTarget(null);
              setDropInsertion({ id: entry.id, edge: event.clientY < bounds.top + bounds.height / 2 ? "before" : "after" });
            }}
            onDrop={event => {
              if (!isFileDrag(event) || filter) return;
              event.preventDefault();
              event.stopPropagation();
              const bounds = event.currentTarget.getBoundingClientRect();
              const edge = event.clientY < bounds.top + bounds.height / 2 ? "before" : "after";
              setDropInsertion(null);
              setDropTarget(null);
              void uploadFiles(Array.from(event.dataTransfer.files), path, false, { source: entry, edge });
            }}>
            <div className="library-source-row"><Button type="button" variant="ghost" className="library-row"
              aria-current={selected || undefined} title={entry.label}
              onClick={() => selectSource(entry, path)}>
              <span>{entry.label}</span>
            </Button>
              {expanded && entityStatuses[entry.id] && <button type="button" className="library-entity-status"
                aria-label={`${entityStateLabels[entityStatuses[entry.id].state]}: ${entry.label}`}
                onClick={() => { void selectSource(entry, path); onOpenEntities?.(); }}>
                {entityStateLabels[entityStatuses[entry.id].state]}{entityStatuses[entry.id].mock ? ' · demo' : ''}
              </button>}
            </div>
          </li>
        );
      }

      const folderPath = [...path, entry.id];
      const open = filter ? !closedSearchFolders.has(entry.id) : openFolders.has(entry.id);
      const active = selected || (!expanded && entry.id === selection.path[0]);
      const nameMatches = entry.name.toLocaleLowerCase().includes(filter);
      return (
        <li key={entry.id}>
          <div className="library-folder-row" data-active={active} data-drop-target={dropTarget === entry.id || undefined}
            onDragEnter={event => {
              if (!isFileDrag(event) || uploadInProgress.current) return;
              event.preventDefault();
              setDropInsertion(null);
              setDropTarget(entry.id);
            }}
            onDragOver={event => {
              if (!isFileDrag(event) || uploadInProgress.current) return;
              event.preventDefault();
              event.stopPropagation();
              event.dataTransfer.dropEffect = "copy";
              setDropInsertion(null);
              setDropTarget(entry.id);
            }}
            onDragLeave={event => {
              if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
              setDropTarget(current => current === entry.id ? null : current);
            }}
            onDrop={event => {
              if (!isFileDrag(event)) return;
              event.preventDefault();
              event.stopPropagation();
              setDropTarget(null);
              setDropInsertion(null);
              void uploadFiles(Array.from(event.dataTransfer.files), folderPath);
            }}>
            <Button type="button" variant="ghost" className="library-row library-folder"
              aria-current={active || undefined} aria-label={entry.name} title={entry.name}
              onClick={() => setSelection({ id: entry.id, path: folderPath, folder: true })}>
              <img src={open ? (path.length ? nestedOpenIcon : openFolderIcon) : folderIcon} alt="" />
              {expanded && <span>{entry.name}</span>}
            </Button>

            {expanded && (
              <Button type="button" variant="ghost" className="library-icon library-disclosure"
                aria-expanded={open} aria-label={`${open ? "Contraer" : "Desplegar"} ${entry.name}`}
                onClick={() => toggleFolder(entry.id)}>
                <img className={open ? "library-chevron is-open" : "library-chevron"}
                  src={open ? downIcon : rightIcon} alt="" />
              </Button>
            )}
          </div>
          {expanded && open && (
            <ul className="library-tree" data-nested={path.length > 0} {...treeDropEvents(entry.children, folderPath)}>
              {creation?.parentId === entry.id && <li>{renderFolderForm(entry.children)}</li>}
              {entry.children.length > 0
                ? renderEntries(entry.children, folderPath, parentMatches || nameMatches)
                : creation?.parentId !== entry.id && <li className="library-empty">Carpeta vacía</li>}
            </ul>
          )}
        </li>
      );
    });
  }

  const rows = renderEntries(entries);
  return (
    <aside id="reader-sidebar" className="library-sidebar" data-expanded={expanded} aria-label="Biblioteca"
      onPointerEnter={event => {
        if (event.pointerType === "mouse") onExpandedChange(true);
      }}
      onPointerLeave={event => {
        if (event.pointerType === "mouse") onExpandedChange(false);
      }}
      onDragLeave={event => {
        if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
        setDropTarget(null);
        setDropInsertion(null);
      }}
      onDragOver={event => {
        if (!isFileDrag(event)) return;
        event.preventDefault();
        if (!(event.target as Element).closest(".library-folder-row, .library-source-item")) {
          event.dataTransfer.dropEffect = "none";
          setDropTarget(null);
          setDropInsertion(null);
        }
      }}
      onDrop={event => {
        if (!isFileDrag(event)) return;
        event.preventDefault();
        setDropTarget(null);
        setDropInsertion(null);
      }}>
      <div className="library-header" role="group" aria-label="Acciones de biblioteca">
        {!expanded && <Button ref={searchTrigger} type="button" variant="ghost" className="library-icon"
          aria-label="Buscar archivos" title="Buscar archivos" onClick={startSearch}>
          <img src={compactSearchIcon} alt="" />
        </Button>}
        <details ref={uploadMenu} className="library-menu library-upload" aria-busy={uploading}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) event.currentTarget.open = false;
          }}>
          <summary className="library-icon" aria-label="Subir archivos o carpetas" title="Subir archivos o carpetas">
            <img src={uploading ? loaderIcon : uploadIcon} alt="" />
          </summary>
          <div className="library-popover library-upload-options">
            <Button type="button" variant="ghost" className="library-row" disabled={uploading}
              onClick={() => chooseUpload(fileInput.current)}>Subir archivos (.pdf, .txt, .md)</Button>
            <Button type="button" variant="ghost" className="library-row" disabled={uploading}
              onClick={() => chooseUpload(directoryInput.current)}>Subir carpeta</Button>
          </div>
        </details>
        <Button ref={createTrigger} type="button" variant="ghost" className="library-icon" aria-label="Crear carpeta"
          title="Crear carpeta" onClick={startFolder}>
          <img src={addFolderIcon} alt="" />
        </Button>
        <input ref={fileInput} type="file" accept=".pdf,.txt,.md,application/pdf,text/plain,text/markdown" multiple hidden onChange={chooseFiles} />
        <input ref={directoryInput} type="file" {...{ webkitdirectory: "" }} multiple hidden onChange={chooseFiles} />
        {expanded && <>
          <Button type="button" variant="ghost" className="library-icon" aria-label="Favoritos del documento"
            title="Favoritos del documento" aria-pressed={favoritesOpen} onClick={onFavoritesChange}>
            <img src={starIcon} alt="" />
          </Button>
          <Button ref={searchTrigger} type="button" variant="ghost" className="library-icon"
            aria-label="Buscar archivos" title="Buscar archivos" onClick={startSearch}>
            <img src={compactSearchIcon} alt="" />
          </Button>
        </>}
      </div>
      {searching && (
        <div className="library-search-area">
          <div className="library-search" data-searching
            onKeyDown={(event) => {
              if (event.key === "Escape") { event.preventDefault(); closeSearch(); }
            }}>
            <img src={searchIcon} alt="" />
            <input ref={search} type="search" aria-label="Buscar archivos" placeholder="Buscar archivos…"
              value={query} onChange={(event) => updateQuery(event.target.value)} />
            <Button type="button" variant="ghost" className="library-icon" aria-label="Cerrar búsqueda"
              title="Cerrar búsqueda" onClick={closeSearch}><img src={closeIcon} alt="" /></Button>
          </div>
        </div>
      )}
      <div className="library-content">
        {expanded && <div className="library-actions">
          <Button type="button" variant="ghost" className="library-section"
            aria-current={selection.id === "library" || undefined}
            onClick={() => setSelection({ id: "library", path: [], folder: true })}>Biblioteca</Button>
          {searching && <>
            <Button type="button" variant="ghost" className="library-icon" aria-label="Subir archivos"
              title="Subir archivos" disabled={uploading} onClick={() => chooseUpload(fileInput.current)}>
              <img src={uploading ? loaderIcon : uploadIcon} alt="" />
            </Button>
            <Button type="button" variant="ghost" className="library-icon" aria-label="Crear carpeta"
              title="Crear carpeta" onClick={startFolder}><img src={addFolderIcon} alt="" /></Button>
          </>}
        </div>}
        <span className="library-status" role="status">{uploadStatus}</span>
        {expanded && uploadError && <p className="library-empty" role="alert">{uploadError}</p>}
        <nav className="library-scroll" aria-label="Archivos y carpetas">
          {rows.length || (expanded && creation?.parentId === null) ? (
            <ul className="library-tree" {...treeDropEvents(entries, [])}>
              {expanded && creation?.parentId === null && <li>{renderFolderForm(entries)}</li>}
              {rows}
            </ul>
          )
            : <p className="library-empty" role="status">No se encontraron archivos.</p>}
        </nav>
      </div>
      <footer className="library-account">
        <details className="library-menu">
          <summary aria-label="Mi espacio" title="Mi espacio">
            <img className="library-avatar" src={avatar} alt="" width={32} height={32} />
            {expanded && <><span>Mi espacio</span><img src={switchIcon} alt="" /></>}
          </summary>
          <div className="library-popover">Lucía Vega · Estudiante</div>
        </details>
      </footer>
    </aside>
  );
}
