import React from "react";
import { FolderSelector } from "./FolderSelector";
import type { HighlightExport } from "../highlight-export";
import { preguntasDeEjemplo } from "./CardActions";

export const estados = [
  "Con fuente",
  "highlight_example",
  "highlight_searchMore",
  "Añadido a una pregunta",
  "Favorito activo",
] as const;

export type Estado = (typeof estados)[number];

type SubrayadoProps = {
  exportSource?: HighlightExport;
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
  textoOriginal?: string;
  anchorHref?: string;
  active?: boolean;
  onNavigate?: () => void;
  preguntas?: readonly { id: string; texto: string }[];
};

export function Subrayado({
  exportSource,
  estado = "Con fuente",
  pagina = 24,
  guardandoPreguntas = false,
  favoriteValue,linkedQuestionIds,onFavoriteChange,onQuestionsChange,onDelete,noteValue,colorValue,contextSelected,onContextChange,
  textoOriginal = "«Recordar una idea no implica recordar las palabras con las que fue expresada.»",
  anchorHref, active = false, onNavigate,
  preguntas = preguntasDeEjemplo,
}: SubrayadoProps) {
  return (
    <article className="subrayado" data-estado={estado} data-active={active || undefined} aria-label="Subrayado"
      style={colorValue ? { "--quote-color": colorValue } as React.CSSProperties : undefined}>
      <header className="subrayado-header">
        <p className="page">p. {pagina}</p>
        <FolderSelector source={exportSource} favoriteValue={favoriteValue}
          onFavoriteChange={onFavoriteChange} onDelete={onDelete}
          defaultFavorite={estado === "Favorito activo"} />
      </header>
      <blockquote>{anchorHref ? <a href={anchorHref} className="subrayado-anchor" aria-current={active ? "location" : undefined}
        onClick={event => {
          if (onNavigate && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
            event.preventDefault();
            onNavigate();
          }
        }}>{textoOriginal}</a> : textoOriginal}</blockquote>
      {(noteValue || onContextChange) && <div className="annotation-edit">
        {noteValue && <p>{noteValue}</p>}
        {onContextChange && <label><input type="checkbox" checked={contextSelected ?? false}
          onChange={event => onContextChange(event.target.checked)} />Usar en Ask anything</label>}
      </div>}
    </article>
  );
}
