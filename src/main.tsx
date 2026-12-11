import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Ellipsis, PanelLeft, PanelRight } from "lucide-react";
import { ListaSubrayados, type EntradaSubrayado } from "./make/ListaSubrayados";
import { LibrarySidebar } from "./LibrarySidebar";
import { exampleSource, type LibrarySource } from "./library-demo";
import "./make/styles.css";
import "./reader.css";

const demoHighlights: EntradaSubrayado[] = [
  ...Array.from({ length: 4 }, (_, index) => ({ id: `demo-${index}` })),
  { id: "demo-4", textoOriginal: "«Una cita conserva las palabras de la fuente y nos permite volver a su contexto.»" },
  { id: "demo-5", textoOriginal: "«Comparar dos pasajes puede revelar un desacuerdo que cada texto deja implícito.»" },
];

const narrowReader = "(max-width: 900px)";

function Reader() {
  const [sidebarOpen, setSidebarOpen] = useState(() => !window.matchMedia(narrowReader).matches);
  const [source, setSource] = useState(exampleSource);
  const [highlightsOpen, setHighlightsOpen] = useState(true);
  const [highlightsBySource, setHighlightsBySource] = useState<Record<string, EntradaSubrayado[]>>({
    [exampleSource.id]: demoHighlights,
  });
  const [passage, setPassage] = useState("");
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
        setPassage(selection.toString().trim());
      } else {
        setPassage("");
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

  function addHighlight() {
    if (!passage) return;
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
          {passage && (
            <button type="button" className="action reader-add" onMouseDown={(event) => event.preventDefault()} onClick={addHighlight}>
              Añadir subrayado
            </button>
          )}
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
            {reading.sections.map((section) => (
              <section key={section.title} className="document-section">
                <h2>{section.title}</h2>
                {section.paragraphs.map((paragraph, index) => <p key={index}>{paragraph}</p>)}
              </section>
            ))}
          </article>
        </main>

        <aside id="reader-highlights" className="reader-highlights" aria-label="Listado de subrayados" hidden={!highlightsOpen}>
          {Object.entries({ ...highlightsBySource, [source.id]: highlights }).map(([id, entries]) => (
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
