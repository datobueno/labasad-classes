import { api, apiBase, type HighlightRecord, type QuestionRecord } from "./api";
import { AskAnything } from "./AskAnything";
import { ZoteroReaderHost, type ZoteroReaderHandle } from "./ZoteroReaderHost";
import { EntitiesPanel } from "./EntitiesPanel";
import { RemoteEntitiesPanel } from "./RemoteEntitiesPanel";
import { demoEntities } from "./entities-demo";
import { validMention, type EntityMention } from "./entities";
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Ellipsis, PanelLeft, PanelRight } from "lucide-react";
import { ListaSubrayados, type EntradaSubrayado } from "./make/ListaSubrayados";
import { Button } from "./make/components/ui/button";
import { LibrarySidebar } from "./LibrarySidebar";
import { exampleSource, walkthrough, type LibrarySource } from "./library-demo";
import { ensureResearchDocument, restoreResearchDocument, getReaderSections } from "./reader-source";
import { centerHighlight, highlightAnchorId, highlightCardId, highlightSegments, type HighlightRange } from "./highlights";
import messagesIcon from "./assets/reader/messages-square.svg";
import highlighterIcon from "./assets/reader/highlighter.svg";
import "./make/styles.css";
import "./reader.css";
import "./research.css";

type LocalHighlight = EntradaSubrayado & { startOffset: number; endOffset: number };

const demoHighlights: LocalHighlight[] = walkthrough.highlights.map(highlight => ({
  exportSource: { sourceId: exampleSource.id, highlightId: highlight.id, text: highlight.selectedText, page: highlight.page, document: exampleSource.document.title, author: exampleSource.document.authors },
  id: highlight.id,
  startOffset: highlight.startOffset,
  endOffset: highlight.endOffset,
  pagina: highlight.page,
  textoOriginal: `«${highlight.selectedText}»`,
  estado: highlight.isFavorite ? "Favorito activo" : highlight.questionIndexes.length ? "Añadido a una pregunta" : "Con fuente",
  noteValue: highlight.note,
  colorValue: highlight.color,
  preguntas: walkthrough.questions.map(question => ({ id: question.id, texto: question.content })),
}));

const narrowReader = "(max-width: 900px)";

function Reader() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [source, setSource] = useState<LibrarySource>(exampleSource);
  const [textSourceId, setTextSourceId] = useState<string | null>(null);
  const pdfMode = source.remote && source.mimeType === 'application/pdf' && textSourceId !== source.id;
  const pdfReader = useRef<ZoteroReaderHandle>(null);
  const [pdfRect, setPdfRect] = useState<number[] | null>(null);
  const [activePanel, setActivePanel] = useState<"chat" | "highlights" | "entities" | null>("highlights");
  const [entityLocation, setEntityLocation] = useState<{ documentId: string; mention: EntityMention } | null>(null);
  const activeEntityMention = activePanel === 'entities' && entityLocation?.documentId === source.id ? entityLocation.mention : null;
  const highlightsOpen = activePanel === "highlights";
  const chatOpen = activePanel === "chat";
  const [highlightsBySource, setHighlightsBySource] = useState<Record<string, LocalHighlight[]>>({
    [exampleSource.id]: demoHighlights,
  });
  const [draftsBySource, setDraftsBySource] = useState<Record<string, string>>({});
  const [passage, setPassage] = useState("");
  const [remoteHighlights,setRemoteHighlights]=useState<HighlightRecord[]>([]);
  const [questions,setQuestions]=useState<QuestionRecord[]>([]);
  const [error,setError]=useState("");
  const [loading,setLoading]=useState(false);
  const [offsets,setOffsets]=useState<{startOffset:number;endOffset:number;page:number}|null>(null);
  const [contextIds,setContextIds]=useState<string[]>([]);
  const [researchSelection,setResearchSelection]=useState("");
  const [mutating,setMutating]=useState(false);
  const [activeHighlightId, setActiveHighlightId] = useState<string | null>(null);
  const [locatedPassage, setLocatedPassage] = useState<{ startOffset: number; endOffset: number } | null>(null);
  const [navigation, setNavigation] = useState<{ id: string; from: "text" | "list" } | null>(null);
  const activeSource=useRef(source.id);activeSource.current=source.id;
  async function loadAnnotations(id:string,signal?:AbortSignal){const [h,q]=await Promise.all([api<HighlightRecord[]>("/documents/"+id+"/highlights","GET",undefined,signal),api<QuestionRecord[]>("/documents/"+id+"/questions","GET",undefined,signal)]);if(activeSource.current===id&&!signal?.aborted){setRemoteHighlights(h);setQuestions(q);}}
  useEffect(()=>{setRemoteHighlights([]);setQuestions([]);setError("");setContextIds([]);setResearchSelection("");setLoading(false);if(!source.remote)return;const controller=new AbortController();setLoading(true);loadAnnotations(source.id,controller.signal).catch(e=>{if(!controller.signal.aborted)setError(String(e));}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});return()=>controller.abort();},[source.id]);
  async function mutateHighlight(id:string,patch?:unknown){const documentId=source.id;setMutating(true);try{await api("/highlights/"+id,patch?"PATCH":"DELETE",patch);await loadAnnotations(documentId);if(!patch&&activeSource.current===documentId)setContextIds(ids=>ids.filter(x=>x!==id));return true;}catch(e){if(activeSource.current===documentId)setError(String(e));return false;}finally{setMutating(false);}}
  const reader = useRef<HTMLElement>(null);
  const highlightsPanel = useRef<HTMLDivElement>(null);
  const composerDock = useRef<HTMLDivElement>(null);
  const [composerContainer, setComposerContainer] = useState<HTMLDivElement | null>(null);
  const [selectedRange, setSelectedRange] = useState<Range | null>(null);
  const [composerPosition, setComposerPosition] = useState<{ left: number; top: number } | null>(null);
  const { document: reading } = source;
  const byPosition = (a: Pick<HighlightRange, "startOffset" | "endOffset">, b: Pick<HighlightRange, "startOffset" | "endOffset">) => a.startOffset - b.startOffset || a.endOffset - b.endOffset;
  const highlights = [...(highlightsBySource[source.id] ?? [])].sort(byPosition);
  const orderedRemoteHighlights = [...remoteHighlights].sort(byPosition);
  const ranges: HighlightRange[] = source.remote ? orderedRemoteHighlights : highlights.map(highlight => ({
    id: highlight.id, startOffset: highlight.startOffset, endOffset: highlight.endOffset, color: highlight.colorValue ?? "#fff09b",
  }));
  const sections = getReaderSections(source);
  const canonicalEntityText = source.remote ? source.pages?.map(page => page.text).join('\n\n') ?? ''
    : source.document.sections.flatMap(section => [section.title, ...section.paragraphs]).filter(Boolean).join('\n\n');
  const entitySnapshot = source.id === exampleSource.id ? demoEntities(source.id, canonicalEntityText) : null;
  const prepareEntityLocation = React.useCallback(async (mention: EntityMention) => {
    if (!validMention(mention, canonicalEntityText)) throw Error('La entidad no coincide con el texto del documento.');
    if (pdfMode) {
      if (!pdfReader.current) throw Error('El lector PDF no está disponible.');
      await pdfReader.current.prepareLocation(mention);
    }
  }, [canonicalEntityText, pdfMode]);
  function locateEntity(mention: EntityMention) {
    if (!validMention(mention, canonicalEntityText)) { setError('La entidad no coincide con el texto del documento.'); return; }
    setActiveHighlightId(null); setNavigation(null); setLocatedPassage(null);
    setEntityLocation({ documentId: source.id, mention });
  }
  useEffect(() => {
    if (activePanel !== 'entities') setEntityLocation(null);
  }, [activePanel, source.id]);
  useLayoutEffect(() => {
    if (pdfMode) {
      pdfReader.current?.locate(activeEntityMention);
      return;
    }
    if (activeEntityMention) {
      const target = reader.current?.querySelector<HTMLElement>('[data-entity-passage]');
      if (target && reader.current) centerHighlight(target, reader.current);
    }
  }, [activeEntityMention, pdfMode]);
  const questionOptions = source.remote ? questions.map(question => ({ id: question.id, texto: question.content }))
    : walkthrough.questions.map(question => ({ id: question.id, texto: question.content }));
  const highlightEntries: EntradaSubrayado[] = source.remote ? orderedRemoteHighlights.map(highlight => ({
    exportSource: { sourceId: source.id, highlightId: highlight.id, text: highlight.selectedText, page: highlight.page, document: reading.title, author: reading.authors },
    id: highlight.id, pagina: highlight.page ?? 1, textoOriginal: `«${highlight.selectedText}»`,
    favoriteValue: highlight.isFavorite, linkedQuestionIds: highlight.questionIds,
    noteValue: highlight.note, colorValue: highlight.color, preguntas: questionOptions,
    guardandoPreguntas: mutating,
    onFavoriteChange: value => void mutateHighlight(highlight.id, { isFavorite: value }),
    onQuestionsChange: questionIds => void mutateHighlight(highlight.id, { questionIds }),
    onDelete: () => void mutateHighlight(highlight.id),
  })) : highlights.map(({ startOffset, endOffset, ...entry }) => entry);

  function navigateHighlight(id: string, from: "text" | "list") {
    if (pdfMode && from === 'list') pdfReader.current?.navigate({ highlightId: id });
    setLocatedPassage(null);
    setActiveHighlightId(id);
    setNavigation({ id, from });
    setActivePanel("highlights");
  }

  useLayoutEffect(() => {
    if (!locatedPassage || !reader.current) return;
    if (pdfMode) { pdfReader.current?.navigate(locatedPassage); return; }
    const target = reader.current.querySelector<HTMLElement>("[data-search-passage]");
    if (target) {
      centerHighlight(target, reader.current);
      target.focus({ preventScroll: true });
    }
  }, [locatedPassage, pdfMode]);

  useLayoutEffect(() => {
    if (!navigation || !highlightsOpen || !reader.current || !highlightsPanel.current) return;
    const text = Array.from(reader.current.querySelectorAll<HTMLAnchorElement>("[data-highlight-id]"))
      .find(element => element.dataset.highlightId === navigation.id);
    const card = document.getElementById(highlightCardId(source.id, navigation.id));
    if (text) centerHighlight(text, reader.current);
    if (card) centerHighlight(card, highlightsPanel.current);
    const target = navigation.from === "list" ? text : card?.querySelector<HTMLAnchorElement>(".subrayado-anchor");
    target?.focus({ preventScroll: true });
  }, [navigation, highlightsOpen, source.id]);

  useEffect(() => {
    if (pdfMode) return;
    function readSelection() {
      const selection = window.getSelection();
      if (
        selection?.anchorNode && selection.focusNode && !selection.isCollapsed && selection.toString().trim() &&
        reader.current?.contains(selection.anchorNode) && reader.current.contains(selection.focusNode)
      ) {
        const range=selection.rangeCount?selection.getRangeAt(0):null;
        setSelectedRange(range?.cloneRange() ?? null);
        function position(node:Node,offset:number){
          const el=node.nodeType===Node.ELEMENT_NODE?node as Element:node.parentElement;
          const page=el?.closest<HTMLElement>("[data-page-offset]");
          if(!page)return null;
          const before=document.createRange();before.selectNodeContents(page);before.setEnd(node,offset);
          return {offset:Number(page.dataset.pageOffset)+before.toString().length,page:Number(page.dataset.page)};
        }
        const start=range&&position(range.startContainer,range.startOffset),end=range&&position(range.endContainer,range.endOffset);
        if(start&&end&&end.offset>start.offset){
          const text=(source.pages?.map(p=>p.text) ?? source.document.sections.flatMap(section=>section.paragraphs)).join("\n\n").slice(start.offset,end.offset);
          setPassage(text);setOffsets(text.trim()?{startOffset:start.offset,endOffset:end.offset,page:start.page}:null);
          setResearchSelection(text.slice(0,12000));
        }else{setOffsets(null);setPassage(selection.toString().trim());}
      } else {
        if (composerDock.current?.contains(document.activeElement)) return;
        setSelectedRange(null);
        setComposerPosition(null);
        setPassage("");setOffsets(null);
      }
    }

    document.addEventListener("selectionchange", readSelection);
    return () => document.removeEventListener("selectionchange", readSelection);
  }, [source, pdfMode]);

  useEffect(() => {
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      setSelectedRange(null); setPdfRect(null); setComposerPosition(null); setPassage(''); setOffsets(null);
      if (pdfMode) pdfReader.current?.clearSelection(); else { window.getSelection()?.removeAllRanges(); reader.current?.focus(); }
    }
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [pdfMode]);

  useLayoutEffect(() => {
    const scroll = reader.current;
    const dock = composerDock.current;
    const stage = scroll?.parentElement;
    if (!scroll || !dock || !stage) return;

    function positionComposer() {
      const range = selectedRange;
      if (pdfMode && pdfRect) {
        const bounds = stage.getBoundingClientRect();
        const frame = scroll.querySelector<HTMLIFrameElement>('.zotero-host > iframe')?.getBoundingClientRect();
        if (!frame) { setComposerPosition(null); return; }
        const left = frame.left - bounds.left;
        const top = frame.top - bounds.top;
        if (top + pdfRect[3] <= 0 || top + pdfRect[1] >= bounds.height) { setComposerPosition(null); return; }
        const halfWidth = Math.min(453, bounds.width - 32) / 2;
        setComposerPosition({ left: Math.max(16 + halfWidth, Math.min(bounds.width - 16 - halfWidth, left + (pdfRect[0] + pdfRect[2]) / 2)),
          top: Math.min(bounds.height - 8, Math.max(64, top + pdfRect[1] - 12)) });
        return;
      }
      if (!range || !passage || !scroll.contains(range.commonAncestorContainer)) {
        setComposerPosition(null);
        return;
      }
      const selection = range.getBoundingClientRect();
      const bounds = stage.getBoundingClientRect();
      if (selection.bottom <= bounds.top || selection.top >= bounds.bottom) {
        setComposerPosition(null);
        return;
      }
      const halfWidth = Math.min(453, bounds.width - 32) / 2;
      setComposerPosition({
        left: Math.max(16 + halfWidth, Math.min(bounds.width - 16 - halfWidth, selection.left + selection.width / 2 - bounds.left)),
        top: selection.top - bounds.top - 12,
      });
    }

    positionComposer();
    scroll.addEventListener("scroll", positionComposer, { passive: true });
    window.addEventListener("resize", positionComposer);
    const observer = new ResizeObserver(positionComposer);
    observer.observe(stage);
    return () => {
      scroll.removeEventListener("scroll", positionComposer);
      window.removeEventListener("resize", positionComposer);
      observer.disconnect();
    };
  }, [passage, source, selectedRange, pdfMode, pdfRect]);

  function selectSource(nextSource: LibrarySource) {
    setTextSourceId(null); setPdfRect(null);
    if (nextSource.remote && nextSource.mimeType === 'application/pdf') { setSidebarOpen(false); setActivePanel(null); }
    setLocatedPassage(null);
    setActiveHighlightId(null);
    setNavigation(null);
    setSelectedRange(null);
    setComposerPosition(null);
    setSource(nextSource);
    setOffsets(null);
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
    if (pdfMode) { pdfReader.current?.addHighlight(); return; }
    if(source.remote){if(!offsets)return;const id=source.id;try{await api("/documents/"+id+"/highlights","POST",{selectedText:passage,...offsets});await loadAnnotations(id);if(activeSource.current===id){setActivePanel("highlights");window.getSelection()?.removeAllRanges();setPassage("");setOffsets(null);}}catch(e){if(activeSource.current===id)setError(String(e));}return;}
    if (!offsets) return;
    const highlightId = crypto.randomUUID();
    const entry: LocalHighlight = { exportSource: { sourceId: source.id, highlightId, text: passage, page: offsets.page, document: reading.title, author: reading.authors }, id: highlightId, pagina: offsets.page, textoOriginal: `«${passage}»`,
      startOffset: offsets.startOffset, endOffset: offsets.endOffset, colorValue: "#fff09b" };
    setHighlightsBySource((current) => ({
      ...current,
      [source.id]: [...(current[source.id] ?? []), entry],
    }));
    setActivePanel("highlights");
    window.getSelection()?.removeAllRanges();
    setPassage("");
    reader.current?.focus({ preventScroll: true });
  }

  function renderLocatedText(text: string, researchStartOffset: number | null) {
    const location = activeEntityMention ?? locatedPassage;
    if (!location || researchStartOffset === null) return text;
    const start = Math.max(0, location.startOffset - researchStartOffset);
    const end = Math.min(text.length, location.endOffset - researchStartOffset);
    if (start >= end) return text;
    return <>{text.slice(0, start)}<mark className="document-search-passage" data-search-passage={activeEntityMention ? undefined : ''} data-entity-passage={activeEntityMention ? '' : undefined} tabIndex={-1}>
      {text.slice(start, end)}</mark>{text.slice(end)}</>;
  }

  function renderHighlightedText(text: string, startOffset: number, researchStartOffset: number) {
    return highlightSegments(text, startOffset, ranges, activeHighlightId).map(segment => {
      const highlight = segment.highlight;
      const content = renderLocatedText(segment.text, researchStartOffset + segment.start - startOffset);
      if (!highlight) return <React.Fragment key={segment.start}>{content}</React.Fragment>;
      const anchorId = highlightAnchorId(source.id, highlight.id);
      return <a key={segment.start} id={segment.start === highlight.startOffset ? anchorId : `${anchorId}-${segment.start}`}
        className="document-highlight" data-highlight-id={highlight.id} data-active={activeHighlightId === highlight.id || undefined}
        href={`#${highlightCardId(source.id, highlight.id)}`} style={{ background: highlight.color }}
        aria-label={`Ver subrayado: ${segment.text}`} aria-current={activeHighlightId === highlight.id ? "location" : undefined}
        onClick={event => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          // Dragging across an existing highlight must still allow text selection.
          if (!window.getSelection()?.isCollapsed) return;
          navigateHighlight(highlight.id, "text");
        }}>{content}</a>;
    });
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
          {source.remote&&<details className="document-actions"><summary className="reader-icon" aria-label="Opciones de la fuente"><Ellipsis size={22}/></summary>
            <div className="document-actions-menu">
              <a href={apiBase+"/documents/"+source.id+"/file"} target="_blank" rel="noopener">Abrir original</a>
              {source.mimeType === 'application/pdf' && <>
                <button type="button" onClick={() => { setTextSourceId(pdfMode ? source.id : null); setPdfRect(null); setPassage(''); setOffsets(null); setComposerPosition(null); }}>{pdfMode ? 'Vista de texto' : 'Ver PDF original'}</button>
                {pdfMode && <>{[['previous','Página anterior'],['next','Página siguiente'],['zoomIn','Ampliar'],['zoomOut','Reducir'],['fit','Ajustar página'],['find','Buscar en el PDF']].map(([command,label]) => <button key={command} type="button" disabled={command === 'find' && source.extractionStatus === 'no_text'} onClick={() => pdfReader.current?.command(command)}>{label}</button>)}</>}
              </>}
            </div>
          </details>}
          {source.id === exampleSource.id && <details className="document-actions">
            <summary className="reader-icon" aria-label="Opciones de la fuente"><Ellipsis size={22} /></summary>
            <a href={`${import.meta.env.BASE_URL}assets/lector-ejemplo.pdf`} target="_blank" rel="noopener">
              Abrir PDF de ejemplo
            </a>
          </details>}
          <button type="button" className="reader-icon" aria-label="Panel lateral"
            aria-expanded={activePanel !== null} aria-controls="reader-side-panel"
            onClick={() => setActivePanel(panel => panel ? null : "highlights")}>
            <PanelRight size={22} />
          </button>
        </div>
      </header>

      <div className="reader-body" data-sidebar={sidebarOpen} data-panel-open={activePanel !== null}>
        <LibrarySidebar expanded={sidebarOpen} onExpandedChange={setSidebarOpen}
          favoritesOpen={favoritesOnly && highlightsOpen}
          onFavoritesChange={() => { setFavoritesOnly(value => !(value && highlightsOpen)); setActivePanel("highlights"); }}
          onSelectSource={selectSource} onOpenEntities={() => setActivePanel('entities')} />

        <div className="reader-stage">
        <main className="reader-scroll" data-pdf={pdfMode || undefined} data-anchored={activeHighlightId ? true : undefined} aria-label="Lector de documento" tabIndex={0} ref={reader}>
          {pdfMode ? <ZoteroReaderHost key={source.id} ref={pdfReader} documentId={source.id} title={reading.title} pages={source.pages ?? []} highlights={remoteHighlights} hasText={source.extractionStatus !== 'no_text'}
            onSelection={selection => {
              setPdfRect(selection?.rect ?? null); setPassage(selection?.selectedText ?? '');
              setOffsets(selection ? { startOffset: selection.startOffset, endOffset: selection.endOffset, page: selection.page } : null);
              if (selection) setResearchSelection(selection.selectedText.slice(0,12000));
            }}
            onAnnotationSelected={id => navigateHighlight(id, 'text')}
            onSaved={() => { loadAnnotations(source.id).catch(e => setError(String(e))); }}
            onFallback={() => { setTextSourceId(source.id); setPdfRect(null); setPassage(''); setOffsets(null); setComposerPosition(null); }} /> : <article className="document-page" lang={source.lang} aria-labelledby="document-title">
            <header className="document-heading">
              <p className="document-eyebrow">{reading.authors}</p>
              <h1 id="document-title">{reading.title}{reading.subtitle && <><br />{reading.subtitle}</>}</h1>
              <p className="document-byline">{reading.authors}</p>
            </header>
            {source.remote&&source.extractionStatus==="no_text"&&<p role="status">El archivo no contiene texto extraíble. Puedes abrir el original desde las opciones.</p>}
            {sections.map((section, index) => (
              <section key={index} className="document-section">
                {section.title && <h2>{renderLocatedText(section.title, section.titleStartOffset)}</h2>}
                {section.paragraphs.map(paragraph => <p key={paragraph.startOffset} data-page-offset={paragraph.startOffset} data-page={paragraph.page}>{renderHighlightedText(paragraph.text, paragraph.startOffset, paragraph.researchStartOffset)}</p>)}
              </section>
            ))}
          </article>}
        </main>
        <div className="reader-composer-dock" ref={composerDock} hidden={!composerPosition}
          style={composerPosition ? { left: composerPosition.left, top: composerPosition.top } : undefined}>
          <div ref={setComposerContainer} />
        </div>
        </div>

        <aside id="reader-side-panel" className="reader-side-panel" aria-label="Panel del documento" hidden={activePanel === null}>
          <div className="reader-panel-tools" role="group" aria-label="Paneles del documento">
            <Button type="button" variant="ghost" size="icon" className="reader-panel-toggle"
              aria-label="Panel de subrayados" title="Subrayados"
              aria-pressed={highlightsOpen} aria-controls="reader-highlights"
              onClick={() => { setFavoritesOnly(false); setActivePanel("highlights"); }}>
              <img src={highlighterIcon} alt="" width={24} height={24} />
              <span>Subrayados</span>
            </Button>
            <Button type="button" variant="ghost" size="icon" className="reader-panel-toggle"
              aria-label="Resultados del chat" title="Conversación"
              aria-pressed={chatOpen} aria-controls="reader-chat-results"
              onClick={() => setActivePanel("chat")}>
              <img src={messagesIcon} alt="" width={24} height={24} />
              <span>Conversación</span>
            </Button>
            <Button type="button" variant="ghost" className="reader-panel-toggle"
              aria-label="Entidades del documento" aria-pressed={activePanel === 'entities'} aria-controls="reader-entities"
              onClick={() => setActivePanel('entities')}>Entidades</Button>
          </div>

        {activePanel === 'entities' && <div id="reader-entities" className="reader-results" role="region" aria-label="Entidades del documento">
          {source.remote ? <RemoteEntitiesPanel prepareLocation={prepareEntityLocation} key={source.id} documentId={source.id} onLocate={locateEntity} onClear={() => setEntityLocation(null)} />
            : <EntitiesPanel prepareLocation={prepareEntityLocation} key={source.id} snapshot={entitySnapshot} onLocate={locateEntity} />}
        </div>}

        <div id="reader-chat-results" className="reader-results" role="region" aria-label="Resultados del chat" hidden={!chatOpen}>
          {source.id!=="empty" && <AskAnything key={source.id} documentId={source.remote ? source.id : null}
            restoreDocument={signal => restoreResearchDocument(source, signal)}
            onLocatePassage={passage => { setActiveHighlightId(null); setNavigation(null); setLocatedPassage({ ...passage }); }}
            prepareDocument={signal => ensureResearchDocument(source, signal)}
            value={draftsBySource[source.id] ?? ""}
            onValueChange={value => setDraftsBySource(current => ({ ...current, [source.id]: value }))}
            selectedText={researchSelection} highlightIds={contextIds.filter(id => remoteHighlights.some(h => h.id === id))}
            preguntas={questionOptions}
            clearSelection={() => setResearchSelection("")}
            composerContainer={composerContainer} onOpenResults={() => setActivePanel("chat")} />}
        </div>

        <div id="reader-highlights" className="reader-highlights" role="region" aria-label="Listado de subrayados" hidden={!highlightsOpen} ref={highlightsPanel}>
          <div className="reader-source-highlights">
            <ListaSubrayados sourceId={source.id} activeId={activeHighlightId}
              onNavigate={id => navigateHighlight(id, "list")}
              subrayados={favoritesOnly ? highlightEntries.filter(entry => entry.favoriteValue ?? entry.estado === "Favorito activo") : highlightEntries}
              titulo={favoritesOnly ? "Favoritos" : undefined}
              mensajeVacio={favoritesOnly ? "Todavía no hay subrayados favoritos en este documento." : undefined}
              carga={loading ? { etiqueta: "Cargando…", indicador: true } : undefined}
              error={error ? { mensaje: error, reintentar: () => { setError(""); loadAnnotations(source.id).catch(error => setError(String(error))); } } : undefined} />
          </div>
        </div>
        </aside>
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Reader />);
