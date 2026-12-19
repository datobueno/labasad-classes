import React, { useId, type ReactNode } from "react";
import { SearchResultCard, type SearchResultCardProps } from "./SearchResultCard";

type ConversationViewProps = {
  results: readonly (SearchResultCardProps & { id: string })[];
  children?: ReactNode;
  pending?: boolean;
};

/** The conversation's result list, populated only with retrieved web sources. */
export function ConversationView({ results, children, pending = false }: ConversationViewProps) {
  const titleId = useId();

  return (
    <section className="reader-chat-panel conversation-view" aria-labelledby={titleId}>
      <header className="reader-chat-header">
        <h2 id={titleId}>{results.length} {results.length === 1 ? "resultado" : "resultados"}</h2>
        {pending && <p role="status">Investigando…</p>}
      </header>
      {children}
      {results.length > 0 && <ul className="search-results-list" aria-label="Resultados de búsqueda">
        {results.map(({ id, ...result }) => <li key={id}><SearchResultCard {...result} /></li>)}
      </ul>}
      {results.length === 0 && <p className="reader-chat-empty" role="status">Los resultados aparecerán aquí cuando realices una búsqueda.</p>}
    </section>
  );
}
