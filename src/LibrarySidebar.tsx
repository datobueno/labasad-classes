import React, { useEffect, useRef, useState } from "react";
import { Button } from "./make/components/ui/button";
import { demoLibrary, type LibraryEntry, type LibraryFolder, type LibrarySource } from "./library-demo";
import avatar from "./assets/sidebar/avatar.png";
import panelIcon from "./assets/sidebar/panel-left.svg";
import switchIcon from "./assets/sidebar/switch.svg";
import searchIcon from "./assets/sidebar/search.svg";
import compactSearchIcon from "./assets/sidebar/search-compact.svg";
import closeIcon from "./assets/sidebar/x.svg";
import uploadIcon from "./assets/sidebar/upload.svg";
import addFolderIcon from "./assets/sidebar/folder-add.svg";
import openFolderIcon from "./assets/sidebar/folder-open.svg";
import nestedOpenIcon from "./assets/sidebar/nested-open.svg";
import folderIcon from "./assets/sidebar/folder.svg";
import downIcon from "./assets/sidebar/chevron-down.svg";
import rightIcon from "./assets/sidebar/chevron-right.svg";
import "./library-sidebar.css";

type LibrarySidebarProps = {
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
  onSelectSource: (source: LibrarySource) => void;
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
  if (parentId === null) return [...entries, folder];

  return entries.map((entry) => {
    if (!("children" in entry)) return entry;
    const children = entry.id === parentId
      ? [...entry.children, folder]
      : insertFolder(entry.children, parentId, folder);
    return { ...entry, children };
  });
}

export function LibrarySidebar({ expanded, onExpandedChange, onSelectSource }: LibrarySidebarProps) {
  const [entries, setEntries] = useState<LibraryEntry[]>(demoLibrary);
  const [selection, setSelection] = useState({ id: "research", path: ["research"], folder: true });
  const [openFolders, setOpenFolders] = useState(new Set(["research", "fieldwork"]));
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchFromCompact, setSearchFromCompact] = useState(false);
  const [query, setQuery] = useState("");
  const [closedSearchFolders, setClosedSearchFolders] = useState(new Set<string>());
  const [folderName, setFolderName] = useState("");
  const [creation, setCreation] = useState<{ parentId: string | null } | null>(null);
  const [folderError, setFolderError] = useState("");
  const [uploadError, setUploadError] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const searchTrigger = useRef<HTMLButtonElement>(null);
  const createTrigger = useRef<HTMLButtonElement>(null);
  const sidebarToggle = useRef<HTMLButtonElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const restoreFocus = useRef<"search" | "create" | "toggle" | null>(null);
  const searching = expanded && searchOpen;
  const filter = searching ? query.trim().toLocaleLowerCase() : "";

  useEffect(() => {
    if (searching) {
      search.current?.focus();
    } else if (restoreFocus.current) {
      const controls = { search: searchTrigger, create: createTrigger, toggle: sidebarToggle };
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

  function toggleSidebar() {
    setSearchOpen(false);
    updateQuery("");
    restoreFocus.current = "toggle";
    onExpandedChange(!expanded);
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
    if (creation) return;
    const path = expanded ? (selection.folder ? selection.path : selection.path.slice(0, -1)) : [];
    setCreation({ parentId: path.at(-1) ?? null });
    setOpenFolders((current) => new Set([...current, ...path]));
    setSearchOpen(false);
    updateQuery("");
    onExpandedChange(true);
  }

  function finishFolder() {
    setCreation(null);
    setFolderName("");
    setFolderError("");
    restoreFocus.current = "create";
  }

  function createFolder(event: React.FormEvent, siblings: LibraryEntry[]) {
    event.preventDefault();
    const name = folderName.trim();
    if (!name || !creation) return;
    if (siblings.some((entry) => "children" in entry && entry.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
      setFolderError(`«${name}» ya existe en esta carpeta.`);
      return;
    }

    const folder = { id: crypto.randomUUID(), name, children: [] };
    setEntries((current) => insertFolder(current, creation.parentId, folder));
    finishFolder();
  }

  function selectSource(source: LibrarySource, path: string[]) {
    setSelection({ id: source.id, path: [...path, source.id], folder: false });
    if (searching) setOpenFolders((current) => new Set([...current, ...path]));
    setSearchOpen(false);
    updateQuery("");
    if (searching && searchFromCompact) onExpandedChange(false);
    onSelectSource(source);
  }

  async function uploadFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    setUploadError("");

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
      setEntries((current) => [...current, source]);
      selectSource(source, []);
    } catch {
      setUploadError("No se pudo leer el archivo.");
      onExpandedChange(true);
    }
  }

  function renderFolderForm(siblings: LibraryEntry[], location: string) {
    return (
      <form className="library-new-folder" onSubmit={(event) => createFolder(event, siblings)}
        onKeyDown={(event) => {
          if (event.key === "Escape") finishFolder();
        }}>
        <p>En {location}</p>
        <label>
          Nombre de la carpeta
          <input autoFocus placeholder="Nombre nuevo" required value={folderName}
            aria-invalid={Boolean(folderError)}
            onChange={(event) => { setFolderName(event.target.value); setFolderError(""); }} />
        </label>
        {folderError && <p role="alert">{folderError}</p>}
        <div className="library-form-actions">
          <Button type="button" variant="outline" onClick={finishFolder}>Cancelar</Button>
          <Button type="submit" disabled={!folderName.trim()}>Crear</Button>
        </div>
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
          <li key={entry.id}>
            <Button type="button" variant="ghost" className="library-row"
              aria-current={selected || undefined} title={entry.label}
              onClick={() => selectSource(entry, path)}>
              <span>{entry.label}</span>
            </Button>
          </li>
        );
      }

      const folderPath = [...path, entry.id];
      const open = filter ? !closedSearchFolders.has(entry.id) : openFolders.has(entry.id);
      const active = selected || (!expanded && entry.id === selection.path[0]);
      const nameMatches = entry.name.toLocaleLowerCase().includes(filter);
      return (
        <li key={entry.id}>
          <div className="library-folder-row" data-active={active}>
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
            <ul className="library-tree" data-nested={path.length > 0}>
              {entry.children.length > 0
                ? renderEntries(entry.children, folderPath, parentMatches || nameMatches)
                : creation?.parentId !== entry.id && <li className="library-empty">Carpeta vacía</li>}
              {creation?.parentId === entry.id && <li>{renderFolderForm(entry.children, entry.name)}</li>}
            </ul>
          )}
        </li>
      );
    });
  }

  const rows = renderEntries(entries);
  const sidebarLabel = expanded ? "Contraer barra lateral" : "Expandir barra lateral";
  const toggle = (
    <Button ref={sidebarToggle} type="button" variant="ghost" className="library-icon library-toggle"
      aria-label={sidebarLabel} aria-expanded={expanded} title={sidebarLabel} onClick={toggleSidebar}>
      <img src={panelIcon} alt="" />
    </Button>
  );

  return (
    <aside id="reader-sidebar" className="library-sidebar" data-expanded={expanded} aria-label="Biblioteca">
      <div className="library-header">
        {expanded ? <><span className="library-brand">Goodpoint</span>{toggle}</>
          : <span className="library-initial" title="Goodpoint">G</span>}
      </div>
      {!expanded && toggle}
      {expanded && (
        <div className="library-search-area">
          {searching ? (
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
          ) : (
            <Button ref={searchTrigger} type="button" variant="ghost" className="library-search"
              onClick={startSearch}>
              <img src={searchIcon} alt="" /><span>Buscar archivos…</span>
            </Button>
          )}
        </div>
      )}
      <div className="library-content">
        <div className="library-actions">
          {expanded ? (
            <Button type="button" variant="ghost" className="library-section"
              aria-current={selection.id === "library" || undefined}
              onClick={() => setSelection({ id: "library", path: [], folder: true })}>Biblioteca</Button>
          ) : (
            <Button ref={searchTrigger} type="button" variant="ghost" className="library-icon" aria-label="Buscar archivos"
              title="Buscar archivos" onClick={startSearch}>
              <img src={compactSearchIcon} alt="" />
            </Button>
          )}
          <Button type="button" variant="ghost" className="library-icon" aria-label="Subir archivo de texto"
            title="Subir archivo (.txt, .md)" onClick={() => fileInput.current?.click()}>
            <img src={uploadIcon} alt="" />
          </Button>
          <Button ref={createTrigger} type="button" variant="ghost" className="library-icon" aria-label="Crear carpeta"
            title="Crear carpeta" onClick={startFolder}>
            <img src={addFolderIcon} alt="" />
          </Button>
          <input ref={fileInput} type="file" accept=".txt,.md,text/plain,text/markdown" hidden onChange={uploadFile} />
        </div>
        {expanded && uploadError && <p className="library-empty" role="alert">{uploadError}</p>}
        <nav className="library-scroll" aria-label="Archivos y carpetas">
          {expanded && creation?.parentId === null && renderFolderForm(entries, "Biblioteca")}
          {rows.length ? <ul className="library-tree">{rows}</ul>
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
