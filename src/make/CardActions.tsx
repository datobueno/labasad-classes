import React, { useEffect, useId, useRef, useState } from "react";
import { Button } from "./components/ui/button";
import { Checkbox } from "./components/ui/checkbox";

export type CardActionsProps = {
  guardandoPreguntas?: boolean;
  selectionKind?: "questions" | "folders";
  selectionError?: string;
  favoriteValue?: boolean;
  linkedQuestionIds?: string[];
  onFavoriteChange?: (value: boolean) => void;
  onQuestionsChange?: (ids: string[]) => void | boolean | Promise<void | boolean>;
  onDelete?: () => void;
  preguntas?: readonly { id: string; texto: string }[];
  defaultFavorite?: boolean;
  defaultLinkedQuestionIds?: string[];
};

export const preguntasDeEjemplo = [
  "¿Cómo recuperamos ideas entre distintas lecturas?",
  "¿Qué ayuda a reconocer una fuente?",
  "¿Cómo distinguimos una cita de una paráfrasis?",
  "¿Qué ideas comparten los autores?",
  "¿Qué argumentos aparecen en el texto?",
  "¿Cómo se relacionan los conceptos?",
  "¿Qué evidencias apoyan esta idea?",
  "¿Dónde discrepan los autores?",
  "¿Qué límites tiene esta interpretación?",
  "¿Qué preguntas deja abiertas la lectura?",
].map((texto, index) => ({ id: String(index + 1), texto }));

function normalizeSearch(text: string) {
  return text.toLocaleLowerCase("es").normalize("NFD").replace(/\p{Diacritic}/gu, "");
}

/** Shared question selector and favorite actions for source cards. */
export function CardActions({
  selectionKind = "questions", selectionError,
  guardandoPreguntas = false, favoriteValue, linkedQuestionIds,
  onFavoriteChange, onQuestionsChange, onDelete,
  preguntas = preguntasDeEjemplo, defaultFavorite = false, defaultLinkedQuestionIds = [],
}: CardActionsProps) {
  const folders = selectionKind === "folders";
  const [applying, setApplying] = useState(false);
  const [localFavorite, setFavorito] = useState(defaultFavorite);
  const [localLinks, setVinculos] = useState(
    () => new Set(defaultLinkedQuestionIds),
  );
  const favorito=favoriteValue??localFavorite;
  const vinculos=linkedQuestionIds===undefined?localLinks:new Set(linkedQuestionIds);
  const [seleccion, setSeleccion] = useState(vinculos);
  const [abierto, setAbierto] = useState(false);
  const [busqueda, setBusqueda] = useState("");
  const selector = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const menuId = useId();
  const consulta = normalizeSearch(busqueda.trim());
  const resultados = preguntas.filter(({ texto }) => normalizeSearch(texto).includes(consulta));

  useEffect(() => {
    if (!abierto) return;

    function dismissOutside(event: PointerEvent) {
      if (event.target instanceof Node && !selector.current?.contains(event.target)) {
        setAbierto(false);
      }
    }

    function dismissOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        setAbierto(false);
        trigger.current?.focus();
      }
    }

    document.addEventListener("pointerdown", dismissOutside);
    document.addEventListener("keydown", dismissOnEscape);
    return () => {
      document.removeEventListener("pointerdown", dismissOutside);
      document.removeEventListener("keydown", dismissOnEscape);
    };
  }, [abierto]);

  function toggleSelector() {
    if (!abierto) {
      setSeleccion(vinculos);
      setBusqueda("");
    }
    setAbierto(!abierto);
  }

  function closeSelector() {
    setAbierto(false);
    trigger.current?.focus();
  }

  function toggleQuestion(id: string, checked: boolean) {
    setSeleccion((current) => {
      const next = new Set(current);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  return (
    <div className="header-actions">
      <div className="question-selector" ref={selector}>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="action action-trigger"
          ref={trigger}
          aria-expanded={abierto}
          aria-controls={abierto ? menuId : undefined}
          aria-haspopup="dialog"
          onClick={toggleSelector}
          disabled={guardandoPreguntas || applying}
        >
          {guardandoPreguntas
            ? "Añadiendo…"
            : vinculos.size === 0
            ? (folders ? "Añadir a carpeta" : "Añadir a pregunta")
            : vinculos.size === 1
              ? (folders ? "Añadido a 1 carpeta" : "Añadido a 1 pregunta")
              : `Añadido a ${vinculos.size} ${folders ? "carpetas" : "preguntas"}`}
          <span className="chevron-slot" aria-hidden="true">
            <img src={`${import.meta.env.BASE_URL}assets/chevron.svg`} alt="" className={abierto ? "chevron-open" : ""} />
          </span>
        </Button>

        {abierto && !guardandoPreguntas && (
          <section className="question-popover" id={menuId} role="dialog" aria-labelledby={`${menuId}-title`}>
            <div className="popover-heading">
              <h1 id={`${menuId}-title`}>{folders ? "Carpetas" : "Preguntas de trabajo"}</h1>
              <div className="search-field">
                <span className="icon-slot" aria-hidden="true">
                  <img src={`${import.meta.env.BASE_URL}assets/search.svg`} alt="" className="scale-icon" />
                </span>
                <input
                  ref={search}
                  aria-label={folders ? "Buscar carpetas" : "Buscar preguntas"}
                  placeholder={folders ? "Buscar carpetas…" : "Buscar preguntas…"}
                  value={busqueda}
                  onChange={(event) => setBusqueda(event.target.value)}
                />
                {busqueda && (
                  <Button type="button" variant="ghost" size="sm" className="action clear-search" onClick={() => {
                    setBusqueda("");
                    search.current?.focus();
                  }}>
                    Limpiar
                  </Button>
                )}
              </div>
            </div>

            {resultados.length > 0 ? (
              <div className="question-list" role="group" aria-labelledby={`${menuId}-title`}>
                {resultados.map(({ id, texto }) => (
                  <label key={id} className="question-row">
                    <span className="checkbox-slot">
                      <Checkbox
                        className="question-check"
                        disabled={applying}
                        checked={seleccion.has(id)}
                        onCheckedChange={(checked) => toggleQuestion(id, checked === true)}
                      />
                    </span>
                    <span>{texto}</span>
                  </label>
                ))}
              </div>
            ) : (
              <div className="empty-results" role="status">
                <strong>{preguntas.length ? "Sin resultados" : (folders ? "Sin carpetas guardadas" : "Sin preguntas de trabajo")}</strong>
                {preguntas.length > 0 && <p>Prueba con otra búsqueda.</p>}
              </div>
            )}

            {selectionError && <p className="lista-mensaje" role="alert">{selectionError}</p>}
            <footer className="popover-footer">
              <p aria-live="polite">
                {seleccion.size} {seleccion.size === 1 ? "seleccionada" : "seleccionadas"}
              </p>
              <Button type="button" variant="ghost" size="sm" className="action" disabled={applying} onClick={closeSelector}>
                Cancelar
              </Button>
              <Button type="button" size="sm" className="action action-primary" disabled={applying} onClick={async () => {
                setApplying(true);
                try {
                  if (onQuestionsChange) {
                    if (await onQuestionsChange([...seleccion]) === false) return;
                  } else setVinculos(new Set(seleccion));
                  closeSelector();
                } finally { setApplying(false); }
              }}>
                {applying ? "Guardando…" : "Aplicar"}
              </Button>
            </footer>
          </section>
        )}
      </div>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="action favorite"
        aria-label={favorito ? "Quitar de favoritos" : "Añadir a favoritos"}
        aria-pressed={favorito}
        onClick={() => onFavoriteChange?onFavoriteChange(!favorito):setFavorito((current) => !current)}
      >
        <span className="icon-slot" aria-hidden="true">
          <img src={favorito ? `${import.meta.env.BASE_URL}assets/favorite.svg` : `${import.meta.env.BASE_URL}assets/star.svg`} alt="" className={favorito ? undefined : "scale-icon"} />
        </span>
      </Button>
      {onDelete&&<Button type="button" variant="ghost" size="sm" className="action" onClick={onDelete}>Eliminar</Button>}
    </div>
  );
}
