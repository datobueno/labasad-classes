import { api, backendEnabled, loadSource, type DocumentRecord, type FolderRecord } from "./api";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "./make/components/ui/button";
import { demoLibrary, type LibraryEntry, type LibraryFolder, type LibrarySource } from "./library-demo";
import avatar from "./assets/sidebar/avatar.png";
import panelIcon from "./assets/sidebar/panel-left.svg";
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

const folderSaveDelayMs = 650;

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
  const [entries, setEntries] = useState<LibraryEntry[]>(backendEnabled ? [] : demoLibrary);
  const [libraryLoading,setLibraryLoading]=useState(backendEnabled);
  const [uploading,setUploading]=useState(false);
  async function refreshLibrary(){
    const [folders,docs]=await Promise.all([api<FolderRecord[]>("/folders"),api<DocumentRecord[]>("/documents")]);
    function tree(parent:string|null):LibraryEntry[]{return [...folders.filter(f=>f.parentId===parent).map(f=>({id:f.id,name:f.name,children:tree(f.id)})),...docs.filter(d=>d.folderId===parent).map(d=>({id:d.id,label:d.title,lang:"es" as const,remote:true,document:{title:d.title,authors:d.authors,subtitle:"",sections:[]}}))];}
    const result=tree(null);setEntries(result);return result;
  }
  useEffect(()=>{if(backendEnabled)refreshLibrary().then(async items=>{
    const last=localStorage.getItem("labasad.lastDocument");if(!last)return;
    const find=(nodes:LibraryEntry[],path:string[]=[]):{source:LibrarySource;path:string[]}|null=>{for(const entry of nodes){if("children" in entry){const result=find(entry.children,[...path,entry.id]);if(result)return result;}else if(entry.id===last)return {source:entry,path};}return null;};
    const result=find(items);if(result){setOpenFolders(current=>new Set([...current,...result.path]));await selectSource(result.source,result.path);}else localStorage.removeItem("labasad.lastDocument");
  }).catch(e=>setUploadError(e.message)).finally(()=>setLibraryLoading(false));},[]);
  const [selection, setSelection] = useState(backendEnabled ? {id:"library",path:[] as string[],folder:true} : { id: "research", path: ["research"], folder: true });
  const [openFolders, setOpenFolders] = useState(new Set(["research", "fieldwork"]));
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchFromCompact, setSearchFromCompact] = useState(false);
  const [query, setQuery] = useState("");
  const [closedSearchFolders, setClosedSearchFolders] = useState(new Set<string>());
  const [folderName, setFolderName] = useState("");
  const [creation, setCreation] = useState<{ parentId: string | null } | null>(null);
  const [folderSubmission, setFolderSubmission] = useState<FolderSubmission>("idle");
  const [uploadError, setUploadError] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const searchTrigger = useRef<HTMLButtonElement>(null);
  const createTrigger = useRef<HTMLButtonElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const folderSaveTimer = useRef<number>();
  const sidebarToggle = useRef<HTMLButtonElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const restoreFocus = useRef<"search" | "create" | "toggle" | null>(null);
  const searching = expanded && searchOpen;
  const filter = searching ? query.trim().toLocaleLowerCase() : "";
  const savingFolder = folderSubmission === "saving";
  const duplicateFolder = folderSubmission === "duplicate";
  const folderSaveFailed = folderSubmission === "error";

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

  async function createFolder(event: React.FormEvent, siblings: LibraryEntry[]) {
    event.preventDefault();
    const name = folderName.trim();
    if (!name || !creation || savingFolder || duplicateFolder) return;
    if (siblings.some((entry) => "children" in entry && entry.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
      setFolderSubmission("duplicate");
      folderInput.current?.focus();
      return;
    }

    folderInput.current?.focus();
    setFolderSubmission("saving");
    if(backendEnabled){try{await api("/folders","POST",{name,parentId:creation.parentId});await refreshLibrary();finishFolder();}catch{setFolderSubmission("error");}return;}
    folderSaveTimer.current = window.setTimeout(() => {
      try {
        const folder = { id: crypto.randomUUID(), name, children: [] };
        setEntries((current) => insertFolder(current, creation.parentId, folder));
        finishFolder();
      } catch {
        setFolderSubmission("error");
      }
    }, folderSaveDelayMs);
  }

  const sourceRequest=useRef(0);
  async function selectSource(source: LibrarySource, path: string[]) {
    const requestId=++sourceRequest.current;
    if(source.remote&&!source.pages){try{const d=await api<DocumentRecord>("/documents/"+source.id);source=await loadSource(d);if(requestId!==sourceRequest.current)return;}catch(e){if(requestId===sourceRequest.current)setUploadError(String(e));return;}}
    setSelection({ id: source.id, path: [...path, source.id], folder: false });
    if (searching) setOpenFolders((current) => new Set([...current, ...path]));
    setSearchOpen(false);
    updateQuery("");
    if (searching && searchFromCompact) onExpandedChange(false);
    if(backendEnabled)localStorage.setItem("labasad.lastDocument",source.id);
    onSelectSource(source);
  }

  async function uploadFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    setUploadError("");

    setUploading(true);
    try {
      if(backendEnabled){const form=new FormData();form.append("file",file);const path=selection.folder?selection.path:selection.path.slice(0,-1);if(path.length)form.append("folderId",path.at(-1)!);const d=await api<DocumentRecord>("/documents","POST",form);await refreshLibrary();setOpenFolders(current=>new Set([...current,...path]));await selectSource(await loadSource(d),path);return;}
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
    } finally {setUploading(false);}
  }

  async function removeEntry(entry:LibraryEntry){if(!window.confirm("¿Eliminar "+("children" in entry?entry.name:entry.label)+"?"))return;try{await api(("/"+("children" in entry?"folders":"documents")+"/"+entry.id),"DELETE");await refreshLibrary();if(localStorage.getItem("labasad.lastDocument")===entry.id){localStorage.removeItem("labasad.lastDocument");onSelectSource({id:"empty",label:"Biblioteca",lang:"es",document:{title:"Selecciona un documento",authors:"",subtitle:"",sections:[]}});}if(selection.path.includes(entry.id)){setSelection({id:"library",path:[],folder:true});onSelectSource({id:"empty",label:"Biblioteca",lang:"es",document:{title:"Selecciona un documento",authors:"",subtitle:"",sections:[]}});}}catch(e){setUploadError(String(e));}}
  const [editingEntry,setEditingEntry]=useState<{entry:LibraryEntry;name:string;parentId:string;authors:string}|null>(null);
  const [editingBusy,setEditingBusy]=useState(false);
  function allFolders(nodes:LibraryEntry[],prefix=""): {id:string;name:string}[]{return nodes.flatMap(entry=>"children" in entry?[{id:entry.id,name:prefix+entry.name},...allFolders(entry.children,prefix+entry.name+" / ")]:[]);}
  function editEntry(entry:LibraryEntry,parentId:string|null){setEditingEntry({entry,name:"children" in entry?entry.name:entry.label,parentId:parentId??"",authors:"children" in entry?"":entry.document.authors});}
  async function saveEntry(event:React.FormEvent){event.preventDefault();if(!editingEntry||editingBusy)return;setEditingBusy(true);setUploadError("");const {entry,name,parentId,authors}=editingEntry,folder="children" in entry;try{
    await api("/"+(folder?"folders":"documents")+"/"+entry.id,"PATCH",folder?{name,parentId:parentId||null}:{title:name,folderId:parentId||null,authors});
    const result=await refreshLibrary();
    const find=(nodes:LibraryEntry[],id:string,path:string[]=[]):{entry:LibraryEntry;path:string[]}|null=>{for(const node of nodes){if(node.id===id)return {entry:node,path};if("children" in node){const hit=find(node.children,id,[...path,node.id]);if(hit)return hit;}}return null;};
    const active=localStorage.getItem("labasad.lastDocument");const hit=active?find(result,active):null;
    if(hit&&! ("children" in hit.entry)){setOpenFolders(current=>new Set([...current,...hit.path]));await selectSource(hit.entry,hit.path);}
    else setSelection({id:"library",path:[],folder:true});
    setEditingEntry(null);
  }catch(e){setUploadError(String(e));}finally{setEditingBusy(false);}}
  function renderFolderForm(siblings: LibraryEntry[]) {
    return (
      <form className="library-new-folder" onSubmit={(event) => createFolder(event, siblings)}
        data-submission={folderSubmission}>
        <div className="library-folder-field">
          <input ref={folderInput} autoFocus aria-label="Nombre de la carpeta" placeholder="Nombre nuevo"
            required readOnly={savingFolder} value={folderName} aria-invalid={duplicateFolder || undefined}
            aria-describedby={duplicateFolder || folderSaveFailed ? "library-folder-error" : undefined}
            onChange={(event) => { setFolderName(event.target.value); setFolderSubmission("idle"); }} />
          {(duplicateFolder || folderSaveFailed) && (
            <p id="library-folder-error" role="alert">
              {duplicateFolder ? "Ya existe una carpeta con ese nombre aquí."
                : "No se pudo crear la carpeta. Inténtalo de nuevo."}
            </p>
          )}
        </div>
        <Button type="submit" className="library-folder-submit"
          disabled={!folderName.trim() || savingFolder || duplicateFolder}>
          {savingFolder ? (
            <span className="library-folder-pending" role="status">
              <img src={loaderIcon} alt="" />Creando…
            </span>
          ) : folderSaveFailed ? "Reintentar" : "Crear"}
        </Button>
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
            </Button>{backendEnabled&&expanded&&<button type="button" className="action" onClick={()=>removeEntry(entry)} aria-label={"Eliminar "+entry.label}>Eliminar</button>}{backendEnabled&&expanded&&<button type="button" className="action" onClick={()=>editEntry(entry,path.at(-1)??null)}>Editar</button>}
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
            {backendEnabled&&expanded&&<button type="button" className="action" onClick={()=>removeEntry(entry)} aria-label={"Eliminar "+entry.name}>Eliminar</button>}{backendEnabled&&expanded&&<button type="button" className="action" onClick={()=>editEntry(entry,path.at(-1)??null)}>Editar</button>}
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
              {creation?.parentId === entry.id && <li>{renderFolderForm(entry.children)}</li>}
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
          <Button type="button" variant="ghost" className="library-icon" aria-label="Subir archivo"
            title={backendEnabled?"Subir archivo (.pdf, .txt, .md)":"Subir archivo (.txt, .md)"} disabled={uploading} onClick={() => fileInput.current?.click()}>
            <img src={uploadIcon} alt="" />
          </Button>
          <Button ref={createTrigger} type="button" variant="ghost" className="library-icon" aria-label="Crear carpeta"
            title="Crear carpeta" onClick={startFolder}>
            <img src={addFolderIcon} alt="" />
          </Button>
          <input ref={fileInput} type="file" accept={backendEnabled?".pdf,.txt,.md,application/pdf,text/plain,text/markdown":".txt,.md,text/plain,text/markdown"} hidden onChange={uploadFile} />
        </div>
        {expanded && uploadError && <p className="library-empty" role="alert">{uploadError} {backendEnabled&&<button onClick={()=>{setUploadError("");refreshLibrary().catch(e=>setUploadError(e.message));}}>Reintentar</button>}</p>}
        {expanded&&editingEntry&&<form className="ask-anything" onSubmit={saveEntry}><label>Nombre<input required maxLength={250} value={editingEntry.name} onChange={e=>setEditingEntry({...editingEntry,name:e.target.value})}/></label>{!("children" in editingEntry.entry)&&<label>Autores<input maxLength={500} value={editingEntry.authors} onChange={e=>setEditingEntry({...editingEntry,authors:e.target.value})}/></label>}<label>Mover a<select value={editingEntry.parentId} onChange={e=>setEditingEntry({...editingEntry,parentId:e.target.value})}><option value="">Biblioteca</option>{allFolders(entries).filter(x=>x.id!==editingEntry.entry.id&&(!("children" in editingEntry.entry)||!allFolders(editingEntry.entry.children).some(f=>f.id===x.id))).map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label><Button type="submit" disabled={editingBusy||!editingEntry.name.trim()}>Guardar</Button><Button type="button" variant="ghost" disabled={editingBusy} onClick={()=>setEditingEntry(null)}>Cancelar</Button></form>}
        <nav className="library-scroll" aria-label="Archivos y carpetas">
          {expanded && creation?.parentId === null && renderFolderForm(entries)}
          {libraryLoading||uploading ? <p role="status" className="library-empty">{uploading?"Procesando archivo…":"Cargando biblioteca…"}</p> : rows.length ? <ul className="library-tree">{rows}</ul>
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
