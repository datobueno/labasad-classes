import React from "react";
import { CardActions, type CardActionsProps } from "./make/CardActions";
import { cn } from "./make/lib/utils";
import "./search-results.css";

export type SearchResultCardProps = Pick<CardActionsProps,
  "favoriteValue" | "linkedQuestionIds" | "onFavoriteChange" | "onQuestionsChange" | "preguntas" | "guardandoPreguntas"
> & {
  siteName?: string;
  excerpt: string;
  parts?: { text: string; location: string; onLocate?: () => void }[];
  relation?: "direct" | "comparative";
  related?: { label: string; href: string; onNavigate?: () => void };
  location?: string;
  author?: string;
  url?: string;
  className?: string;
  onLocate?: () => void;
};

/** A search source with the same question and favorite actions as highlights. */
export function SearchResultCard({ siteName, excerpt, location, author, url, className, onLocate, parts, relation, related, ...actions }: SearchResultCardProps) {
  const href = url && /^https?:\/\//i.test(url) ? url : undefined;

  return (
    <article className={cn("search-result-card", className)} aria-label={siteName ? `Resultado de búsqueda: ${siteName}` : "Resultado de búsqueda en el documento"}>
      <header className="subrayado-header">
        {siteName && <p className="search-result-site">{href ? <a href={href} target="_blank" rel="noopener noreferrer">{siteName}</a> : siteName}</p>}
        <CardActions {...actions} />
      </header>
      {relation === "comparative" && <p className="search-result-location">Contexto comparativo</p>}
      {related && <p className="search-result-location"><a href={related.href} onClick={related.onNavigate ? event => {
        event.preventDefault();
        related.onNavigate?.();
      } : undefined}>{related.label} · Ver cita relacionada</a></p>}
      {parts && parts.length > 1 ? parts.map((part, index) => <React.Fragment key={index}>
        {index > 0 && <p className="search-result-location">[…] · Continuación</p>}
        <p className="search-result-excerpt">{part.onLocate ? <button type="button" className="search-result-locate" onClick={part.onLocate}
          aria-label={`Ver parte del extracto: ${part.location}`}>{part.text}</button> : part.text}</p>
        <p className="search-result-location">{part.location}</p>
      </React.Fragment>) : <p className="search-result-excerpt">
        {onLocate ? <button type="button" className="search-result-locate" onClick={onLocate}
          aria-label={`Ver extracto en el documento: ${excerpt}`}>{excerpt}</button> : excerpt}
      </p>}
      {location && <p className="search-result-location">{location}</p>}
      {author && <p className="search-result-author">{author}</p>}
    </article>
  );
}
