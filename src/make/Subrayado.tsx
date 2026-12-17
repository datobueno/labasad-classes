import React, { useEffect, useId, useRef, useState } from "react";
import { Button } from "./components/ui/button";
import { Checkbox } from "./components/ui/checkbox";

export const estados = [
  "Con fuente",
  "highlight_example",
  "highlight_searchMore",
  "Añadido a una pregunta",
  "Favorito activo",
] as const;

export type Estado = (typeof estados)[number];

type SubrayadoProps = {
  estado?: Estado;
  pagina?: number;
  guardandoPreguntas?: boolean;
  favoriteValue?: boolean;
  linkedQuestionIds?: string[];
  onFavoriteChange?: (value:boolean)=>void;
  onQuestionsChange?: (ids:string[])=>void;
  onDelete?: ()=>void;
  noteValue?: string;
  colorValue?: string;
  contextSelected?: boolean;
  onContextChange?: (value:boolean)=>void;
  onEdit?: (patch:{note:string;color:string})=>Promise<boolean>;
  textoOriginal?: string;
  preguntas?: readonly { id: string; texto: string }[];
};

const preguntasDeEjemplo = [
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

export function Subrayado({
  estado = "Con fuente",
  pagina = 24,
  guardandoPreguntas = false,
  favoriteValue,linkedQuestionIds,onFavoriteChange,onQuestionsChange,onDelete,noteValue,colorValue,contextSelected,onContextChange,onEdit,
  textoOriginal = "«Recordar una idea no implica recordar las palabras con las que fue expresada.»",
  preguntas = preguntasDeEjemplo,
}: SubrayadoProps) {
  const [localFavorite, setFavorito] = useState(estado === "Favorito activo");
  const [localLinks, setVinculos] = useState(
    () => new Set(estado === "Añadido a una pregunta" ? preguntas.slice(0, 2).map(({ id }) => id) : []),
  );
  const favorito=favoriteValue??localFavorite;
  const vinculos=linkedQuestionIds===undefined?localLinks:new Set(linkedQuestionIds);
  const [seleccion, setSeleccion] = useState(vinculos);
  const [abierto, setAbierto] = useState(false);
  const [editing,setEditing]=useState(false);
  const [saving,setSaving]=useState(false);
  const [note,setNote]=useState(noteValue??"");
  const [color,setColor]=useState(colorValue??"#fff09b");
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
    <article className="subrayado" data-estado={estado} aria-label="Subrayado">
      <header className="subrayado-header">
        <p className="page">p. {pagina}</p>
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
              disabled={guardandoPreguntas}
            >
              {guardandoPreguntas
                ? "Añadiendo…"
                : vinculos.size === 0
                ? "Añadir a pregunta"
                : vinculos.size === 1
                  ? "Añadido a 1 pregunta"
                  : `Añadido a ${vinculos.size} preguntas`}
              <span className="chevron-slot" aria-hidden="true">
                <img src={`${import.meta.env.BASE_URL}assets/chevron.svg`} alt="" className={abierto ? "chevron-open" : ""} />
              </span>
            </Button>

            {abierto && !guardandoPreguntas && (
              <section className="question-popover" id={menuId} role="dialog" aria-labelledby={`${menuId}-title`}>
                <div className="popover-heading">
                  <h1 id={`${menuId}-title`}>Preguntas de trabajo</h1>
                  <div className="search-field">
                    <span className="icon-slot" aria-hidden="true">
                      <img src={`${import.meta.env.BASE_URL}assets/search.svg`} alt="" className="scale-icon" />
                    </span>
                    <input
                      ref={search}
                      aria-label="Buscar preguntas"
                      placeholder="Buscar preguntas…"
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
                    <strong>{preguntas.length ? "Sin resultados" : "Sin preguntas de trabajo"}</strong>
                    {preguntas.length > 0 && <p>Prueba con otra búsqueda.</p>}
                  </div>
                )}

                <footer className="popover-footer">
                  <p aria-live="polite">
                    {seleccion.size} {seleccion.size === 1 ? "seleccionada" : "seleccionadas"}
                  </p>
                  <Button type="button" variant="ghost" size="sm" className="action" onClick={closeSelector}>
                    Cancelar
                  </Button>
                  <Button type="button" size="sm" className="action action-primary" onClick={() => {
                    if(onQuestionsChange)onQuestionsChange([...seleccion]);else setVinculos(seleccion);
                    closeSelector();
                  }}>
                    Aplicar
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
      </header>
      <blockquote>{textoOriginal}</blockquote>
      {onEdit&&<div className="annotation-edit">{noteValue&&<p>{noteValue}</p>}{editing?<form onSubmit={async e=>{e.preventDefault();if(saving)return;setSaving(true);try{if(await onEdit({note,color}))setEditing(false);}finally{setSaving(false);}}}><label>Nota<textarea value={note} maxLength={10000} onChange={e=>setNote(e.target.value)}/></label><label>Color <input type="color" value={color} onChange={e=>setColor(e.target.value)}/></label><Button disabled={saving} type="submit" className="action">{saving?"Guardando…":"Guardar"}</Button><Button disabled={saving} type="button" className="action" onClick={()=>setEditing(false)}>Cancelar</Button></form>:<Button type="button" variant="ghost" className="action" onClick={()=>{setNote(noteValue??"");setColor(colorValue??"#fff09b");setEditing(true);}}>Editar nota y color</Button>}{onContextChange&&<label><input type="checkbox" checked={contextSelected??false} onChange={e=>onContextChange(e.target.checked)}/> Usar en Ask anything</label>}</div>}
    </article>
  );
}
