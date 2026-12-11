import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Ellipsis, Folder, FolderOpen, PanelLeft, PanelRight } from "lucide-react";
import { ListaSubrayados, type EntradaSubrayado } from "./make/ListaSubrayados";
import sample from "./document.json";
import "./make/styles.css";
import "./reader.css";

const demoHighlights: EntradaSubrayado[] = [
  ...Array.from({ length: 4 }, (_, index) => ({ id: `demo-${index}` })),
  { id: "demo-4", textoOriginal: "«Una cita conserva las palabras de la fuente y nos permite volver a su contexto.»" },
  { id: "demo-5", textoOriginal: "«Comparar dos pasajes puede revelar un desacuerdo que cada texto deja implícito.»" },
];

function Reader() {
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [highlightsOpen, setHighlightsOpen] = useState(true);
  const [highlights, setHighlights] = useState(demoHighlights);
  const [passage, setPassage] = useState("");
  const reader = useRef<HTMLElement>(null);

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

  function addHighlight() {
    if (!passage) return;
    const entry = { id: crypto.randomUUID(), pagina: 24, textoOriginal: `«${passage}»` };
    setHighlights((current) => [...current, entry]);
    setHighlightsOpen(true);
    window.getSelection()?.removeAllRanges();
    setPassage("");
    reader.current?.focus({ preventScroll: true });
  }

  return (
    <div className="reader-app">
      <header className="reader-toolbar">
        <button type="button" className="reader-icon" aria-label="Barra lateral"
          aria-pressed={sidebarOpen} aria-controls="reader-sidebar"
          onClick={() => setSidebarOpen((open) => !open)}>
          <PanelLeft size={22} />
        </button>
        <span className="reader-window-title">{sample.title} · Fuente</span>
        <div className="reader-tools">
          {passage && (
            <button type="button" className="action reader-add" onMouseDown={(event) => event.preventDefault()} onClick={addHighlight}>
              Añadir subrayado
            </button>
          )}
          <details className="document-actions">
            <summary className="reader-icon" aria-label="Opciones de la fuente"><Ellipsis size={22} /></summary>
            <a href={`${import.meta.env.BASE_URL}assets/lector-ejemplo.pdf`} target="_blank" rel="noopener">
              Abrir PDF de ejemplo
            </a>
          </details>
          <button type="button" className="reader-icon" aria-label="Panel de subrayados"
            aria-pressed={highlightsOpen} aria-controls="reader-highlights"
            onClick={() => setHighlightsOpen((open) => !open)}>
            <PanelRight size={22} />
          </button>
        </div>
      </header>

      <div className="reader-body" data-sidebar={sidebarOpen} data-highlights={highlightsOpen}>
        <aside id="reader-sidebar" className="reader-sidebar" aria-label="Espacio de trabajo" hidden={!sidebarOpen}>
          <div className="workspace-initial" title="LABASAD classes">G</div>
          <div className="source-folders" aria-hidden="true">
            <span className="current-folder"><FolderOpen size={16} /></span>
            {[1, 2, 3, 4].map((folder) => <span key={folder}><Folder size={16} /></span>)}
          </div>
        </aside>

        <main className="reader-scroll" aria-label="Lector de documento" tabIndex={0} ref={reader}>
          <article className="document-page" lang="en" aria-labelledby="document-title">
            <header className="document-heading">
              <p className="document-eyebrow">{sample.authors}</p>
              <h1 id="document-title">{sample.title}<br />{sample.subtitle}</h1>
              <p className="document-byline">{sample.authors}</p>
            </header>
            {sample.sections.map((section) => (
              <section key={section.title} className="document-section">
                <h2>{section.title}</h2>
                {section.paragraphs.map((paragraph, index) => <p key={index}>{paragraph}</p>)}
              </section>
            ))}
          </article>
        </main>

        <aside id="reader-highlights" className="reader-highlights" aria-label="Listado de subrayados" hidden={!highlightsOpen}>
          <ListaSubrayados subrayados={highlights} />
        </aside>
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Reader />);
