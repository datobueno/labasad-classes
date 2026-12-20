import React, { useId, useRef, type ReactNode } from "react";
import { SearchResultCard, type SearchResultCardProps } from "./SearchResultCard";

type ConversationViewProps = {
  results: readonly (SearchResultCardProps & { id: string })[];
  children?: ReactNode;
  pending?: boolean;
};

/** The conversation's result list, populated with literal document passages and retrieved web sources. */
export function ConversationView({ results, children, pending = false }: ConversationViewProps) {
  const titleId = useId();
  const resultsList = useRef<HTMLUListElement>(null);

  function navigateRelated(href: string) {
    const list = resultsList.current;
    const target = list?.ownerDocument.getElementById(href.slice(1));
    if (!target || !list?.contains(target)) return;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth", block: "center", inline: "nearest" });
  }

  return (
    <section className="reader-chat-panel conversation-view" aria-labelledby={titleId}>
      <header className="reader-chat-header">
        <h2 id={titleId}>{results.length} {results.length === 1 ? "resultado" : "resultados"}</h2>
        {pending && <p role="status">Investigando…</p>}
      </header>
      {children}
      {results.length > 0 && <ul ref={resultsList} className="search-results-list" aria-label="Resultados de búsqueda">
        {results.map(({ id, ...result }) => <li key={id} id={`result-${id}`} tabIndex={-1}><SearchResultCard {...result}
          related={result.related ? { ...result.related, onNavigate: () => navigateRelated(result.related!.href) } : undefined} /></li>)}
      </ul>}
      {results.length === 0 && <p className="reader-chat-empty" role="status">Los resultados aparecerán aquí cuando realices una búsqueda.</p>}
    </section>
  );
}
