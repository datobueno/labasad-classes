import React, { useState } from "react";
import { Button } from "./components/ui/button";
import { CardActions, preguntasDeEjemplo } from "./CardActions";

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
  anchorHref?: string;
  active?: boolean;
  onNavigate?: () => void;
  preguntas?: readonly { id: string; texto: string }[];
};

export function Subrayado({
  estado = "Con fuente",
  pagina = 24,
  guardandoPreguntas = false,
  favoriteValue,linkedQuestionIds,onFavoriteChange,onQuestionsChange,onDelete,noteValue,colorValue,contextSelected,onContextChange,onEdit,
  textoOriginal = "«Recordar una idea no implica recordar las palabras con las que fue expresada.»",
  anchorHref, active = false, onNavigate,
  preguntas = preguntasDeEjemplo,
}: SubrayadoProps) {
  const [editing,setEditing]=useState(false);
  const [saving,setSaving]=useState(false);
  const [note,setNote]=useState(noteValue??"");
  const [color,setColor]=useState(colorValue??"#fff09b");
  return (
    <article className="subrayado" data-estado={estado} data-active={active || undefined} aria-label="Subrayado"
      style={colorValue ? { "--quote-color": colorValue } as React.CSSProperties : undefined}>
      <header className="subrayado-header">
        <p className="page">p. {pagina}</p>
        <CardActions guardandoPreguntas={guardandoPreguntas} favoriteValue={favoriteValue}
          linkedQuestionIds={linkedQuestionIds} onFavoriteChange={onFavoriteChange}
          onQuestionsChange={onQuestionsChange} onDelete={onDelete} preguntas={preguntas}
          defaultFavorite={estado === "Favorito activo"}
          defaultLinkedQuestionIds={estado === "Añadido a una pregunta" ? preguntas.slice(0, 2).map(({ id }) => id) : []} />
      </header>
      <blockquote>{anchorHref ? <a href={anchorHref} className="subrayado-anchor" aria-current={active ? "location" : undefined}
        onClick={event => {
          if (onNavigate && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
            event.preventDefault();
            onNavigate();
          }
        }}>{textoOriginal}</a> : textoOriginal}</blockquote>
      {onEdit&&<div className="annotation-edit">{noteValue&&<p>{noteValue}</p>}{editing?<form onSubmit={async e=>{e.preventDefault();if(saving)return;setSaving(true);try{if(await onEdit({note,color}))setEditing(false);}finally{setSaving(false);}}}><label>Nota<textarea value={note} maxLength={10000} onChange={e=>setNote(e.target.value)}/></label><label>Color <input type="color" value={color} onChange={e=>setColor(e.target.value)}/></label><Button disabled={saving} type="submit" className="action">{saving?"Guardando…":"Guardar"}</Button><Button disabled={saving} type="button" className="action" onClick={()=>setEditing(false)}>Cancelar</Button></form>:<Button type="button" variant="ghost" className="action" onClick={()=>{setNote(noteValue??"");setColor(colorValue??"#fff09b");setEditing(true);}}>Editar nota y color</Button>}{onContextChange&&<label><input type="checkbox" checked={contextSelected??false} onChange={e=>onContextChange(e.target.checked)}/> Usar en Ask anything</label>}</div>}
    </article>
  );
}
