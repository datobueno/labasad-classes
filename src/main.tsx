import { api, apiBase, backendEnabled, type HighlightRecord, type QuestionRecord } from "./api";
import { AskAnything } from "./AskAnything";
import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Ellipsis, PanelLeft, PanelRight } from "lucide-react";
import { ListaSubrayados, type EntradaSubrayado } from "./make/ListaSubrayados";
import { LibrarySidebar } from "./LibrarySidebar";
import { exampleSource, type LibrarySource } from "./library-demo";
import "./make/styles.css";
import "./reader.css";
import "./research.css";

const demoHighlights: EntradaSubrayado[] = [
  ...Array.from({ length: 4 }, (_, index) => ({ id: `demo-${index}` })),
  { id: "demo-4", textoOriginal: "«Una cita conserva las palabras de la fuente y nos permite volver a su contexto.»" },
  { id: "demo-5", textoOriginal: "«Comparar dos pasajes puede revelar un desacuerdo que cada texto deja implícito.»" },
];

const narrowReader = "(max-width: 900px)";

function Reader() {
  const [sidebarOpen, setSidebarOpen] = useState(() => !window.matchMedia(narrowReader).matches);
  const [source, setSource] = useState<LibrarySource>(backendEnabled?{id:"empty",label:"Biblioteca",lang:"es",document:{title:"Selecciona un documento",authors:"",subtitle:"",sections:[]}}:exampleSource);
  const [highlightsOpen, setHighlightsOpen] = useState(true);
  const [highlightsBySource, setHighlightsBySource] = useState<Record<string, EntradaSubrayado[]>>({
    [exampleSource.id]: demoHighlights,
  });
  const [passage, setPassage] = useState("");
  const [remoteHighlights,setRemoteHighlights]=useState<HighlightRecord[]>([]);
  const [questions,setQuestions]=useState<QuestionRecord[]>([]);
  const [error,setError]=useState("");
  const [loading,setLoading]=useState(false);
  const [offsets,setOffsets]=useState<{startOffset:number;endOffset:number;page:number}|null>(null);
  const [newQuestion,setNewQuestion]=useState("");
  const activeSource=useRef(source.id);activeSource.current=source.id;
  async function loadAnnotations(id:string,signal?:AbortSignal){const [h,q]=await Promise.all([api<HighlightRecord[]>("/documents/"+id+"/highlights","GET",undefined,signal),api<QuestionRecord[]>("/documents/"+id+"/questions","GET",undefined,signal)]);if(activeSource.current===id&&!signal?.aborted){setRemoteHighlights(h);setQuestions(q);}}
  useEffect(()=>{setRemoteHighlights([]);setQuestions([]);setError("");if(!source.remote)return;const controller=new AbortController();setLoading(true);loadAnnotations(source.id,controller.signal).catch(e=>{if(!controller.signal.aborted)setError(String(e));}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});return()=>controller.abort();},[source.id]);
  async function mutateHighlight(id:string,patch?:unknown){const documentId=source.id;try{await api("/highlights/"+id,patch?"PATCH":"DELETE",patch);await loadAnnotations(documentId);}catch(e){if(activeSource.current===documentId)setError(String(e));}}
  function renderPage(page:import("./api").Page){const list=remoteHighlights.filter(h=>h.startOffset<page.startOffset+page.text.length&&h.endOffset>page.startOffset);const bounds=[...new Set([0,page.text.length,...list.flatMap(h=>[Math.max(0,h.startOffset-page.startOffset),Math.min(page.text.length,h.endOffset-page.startOffset)])])].sort((a,b)=>a-b);return bounds.slice(0,-1).map((start,i)=>{const end=bounds[i+1],text=page.text.slice(start,end),h=list.find(h=>h.startOffset<=start+page.startOffset&&h.endOffset>=end+page.startOffset);return h?<mark key={start} style={{background:h.color}}>{text}</mark>:<React.Fragment key={start}>{text}</React.Fragment>;});}
  const reader = useRef<HTMLElement>(null);
  const { document: reading } = source;
  const highlights = highlightsBySource[source.id] ?? [];

  useEffect(() => {
    function readSelection() {
      const selection = window.getSelection();
      if (
        selection?.anchorNode && selection.focusNode &&
        reader.current?.contains(selection.anchorNode) && reader.current.contains(selection.focusNode)
      ) {
        const range=selection.rangeCount?selection.getRangeAt(0):null;
        const node=range?.startContainer;
        const el=node?.nodeType===Node.ELEMENT_NODE?node as Element:node?.parentElement;
        const page=el?.closest<HTMLElement>("[data-page-offset]");
        if(page&&range&&page.contains(range.endContainer)){
          const before=range.cloneRange();before.selectNodeContents(page);before.setEnd(range.startContainer,range.startOffset);
          const text=range.toString();const start=Number(page.dataset.pageOffset)+before.toString().length;
          setPassage(text);setOffsets(text.trim()?{startOffset:start,endOffset:start+text.length,page:Number(page.dataset.page)}:null);
        }else{setOffsets(null);setPassage(selection.toString().trim());}
      } else {
        setPassage("");setOffsets(null);
      }
    }

    document.addEventListener("selectionchange", readSelection);
    return () => document.removeEventListener("selectionchange", readSelection);
  }, []);

  function selectSource(nextSource: LibrarySource) {
    setSource(nextSource);
    setPassage("");
    window.getSelection()?.removeAllRanges();
    if (reader.current) reader.current.scrollTop = 0;
    if (window.matchMedia(narrowReader).matches) {
      setSidebarOpen(false);
      reader.current?.focus({ preventScroll: true });
    }
  }

  async function addHighlight() {
    if (!passage) return;
    if(source.remote){if(!offsets)return;const id=source.id;try{await api("/documents/"+id+"/highlights","POST",{selectedText:passage,...offsets});await loadAnnotations(id);if(activeSource.current===id){setHighlightsOpen(true);window.getSelection()?.removeAllRanges();setPassage("");setOffsets(null);}}catch(e){if(activeSource.current===id)setError(String(e));}return;}
    const entry = { id: crypto.randomUUID(), pagina: source.id === exampleSource.id ? 24 : 1, textoOriginal: `«${passage}»` };
    setHighlightsBySource((current) => ({
      ...current,
      [source.id]: [...(current[source.id] ?? []), entry],
    }));
    setHighlightsOpen(true);
    window.getSelection()?.removeAllRanges();
    setPassage("");
    reader.current?.focus({ preventScroll: true });
  }

  return (
    <div className="reader-app">
      <header className="reader-toolbar">
        <button type="button" className="reader-icon" aria-label="Biblioteca"
          aria-expanded={sidebarOpen} aria-controls="reader-sidebar"
          onClick={() => setSidebarOpen((open) => !open)}>
          <PanelLeft size={22} />
        </button>
        <span className="reader-window-title">{reading.title} · Fuente</span>
        <div className="reader-tools">
          {passage && (!source.remote||offsets) && (
            <button type="button" className="action reader-add" onMouseDown={(event) => event.preventDefault()} onClick={addHighlight}>
              Añadir subrayado
            </button>
          )}
          {source.remote&&<details className="document-actions"><summary className="reader-icon" aria-label="Opciones de la fuente"><Ellipsis size={22}/></summary><a href={apiBase+"/documents/"+source.id+"/file"} target="_blank" rel="noopener">Abrir original</a></details>}
          {source.id === exampleSource.id && <details className="document-actions">
            <summary className="reader-icon" aria-label="Opciones de la fuente"><Ellipsis size={22} /></summary>
            <a href={`${import.meta.env.BASE_URL}assets/lector-ejemplo.pdf`} target="_blank" rel="noopener">
              Abrir PDF de ejemplo
            </a>
          </details>}
          <button type="button" className="reader-icon" aria-label="Panel de subrayados"
            aria-pressed={highlightsOpen} aria-controls="reader-highlights"
            onClick={() => setHighlightsOpen((open) => !open)}>
            <PanelRight size={22} />
          </button>
        </div>
      </header>

      <div className="reader-body" data-sidebar={sidebarOpen} data-highlights={highlightsOpen}>
        <LibrarySidebar expanded={sidebarOpen} onExpandedChange={setSidebarOpen}
          onSelectSource={selectSource} />

        <main className="reader-scroll" aria-label="Lector de documento" tabIndex={0} ref={reader}>
          <article className="document-page" lang={source.lang} aria-labelledby="document-title">
            <header className="document-heading">
              <p className="document-eyebrow">{reading.authors}</p>
              <h1 id="document-title">{reading.title}{reading.subtitle && <><br />{reading.subtitle}</>}</h1>
              <p className="document-byline">{reading.authors}</p>
            </header>
            {source.remote&&source.extractionStatus==="no_text"&&<p role="status">El archivo no contiene texto extraíble. Puedes abrir el original desde las opciones.</p>}
            {source.remote&&source.pages?.map(page=><section className="document-section" key={page.page}><h2>Página {page.page}</h2><p data-page-offset={page.startOffset} data-page={page.page} style={{whiteSpace:"pre-wrap"}}>{renderPage(page)}</p></section>)}
            {reading.sections.map((section) => (
              <section key={section.title} className="document-section">
                <h2>{section.title}</h2>
                {section.paragraphs.map((paragraph, index) => <p key={index}>{paragraph}</p>)}
              </section>
            ))}
          </article>
        </main>

        <aside id="reader-highlights" className="reader-highlights" aria-label="Listado de subrayados" hidden={!highlightsOpen}>
          {source.remote?<div className="reader-source-highlights">
            <ListaSubrayados subrayados={remoteHighlights.map(h=>({id:h.id,pagina:h.page??1,textoOriginal:"«"+h.selectedText+"»",favoriteValue:h.isFavorite,linkedQuestionIds:h.questionIds,preguntas:questions.map(q=>({id:q.id,texto:q.content})),onFavoriteChange:(value:boolean)=>mutateHighlight(h.id,{isFavorite:value}),onQuestionsChange:(ids:string[])=>mutateHighlight(h.id,{questionIds:ids}),onDelete:()=>mutateHighlight(h.id)}))} carga={loading?{etiqueta:"Cargando…",indicador:true}:undefined} error={error?{mensaje:error,reintentar:()=>{setError("");loadAnnotations(source.id).catch(e=>setError(String(e)));}}:undefined}/>
            <form className="ask-anything" onSubmit={async e=>{e.preventDefault();const id=source.id;try{await api("/documents/"+id+"/questions","POST",{content:newQuestion});await loadAnnotations(id);setNewQuestion("");}catch(e){setError(String(e));}}}><label>Pregunta de trabajo<input value={newQuestion} onChange={e=>setNewQuestion(e.target.value)} required maxLength={4000}/></label><button className="action" type="submit">Crear pregunta</button></form>
            <AskAnything key={source.id} documentId={source.id} selectedText={offsets?passage:""}/>
          </div>:Object.entries({ ...highlightsBySource, [source.id]: highlights }).map(([id, entries]) => (
            <div key={id} className="reader-source-highlights" hidden={id !== source.id}>
              <ListaSubrayados subrayados={entries} />
            </div>
          ))}
        </aside>
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Reader />);
