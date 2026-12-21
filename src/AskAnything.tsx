import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api, type MessageRecord, type WebSourceRecord, type ResearchTrackingRecord, type DocumentPassageRecord } from "./api";
import { ReaderComposer } from "./ReaderComposer";
import { Button } from "./make/components/ui/button";
import { ConversationView } from "./ConversationView";
import { documentSearchResults, uniqueDocumentPassages, documentPassageKey } from "./document-search-results";

type AskAnythingProps = {
  documentId: string | null;
  restoreDocument?: (signal: AbortSignal) => Promise<string | null>;
  prepareDocument?: (signal: AbortSignal) => Promise<string>;
  value: string;
  onValueChange: (value: string) => void;
  selectedText: string;
  highlightIds: string[];
  clearSelection: () => void;
  composerContainer: HTMLElement | null;
  onOpenResults: () => void;
  onLocatePassage?: (passage: { startOffset: number; endOffset: number }) => void;
  preguntas?: readonly { id: string; texto: string }[];
};

export function AskAnything({ documentId, restoreDocument, prepareDocument, value, onValueChange, selectedText, highlightIds, clearSelection, composerContainer, onOpenResults, onLocatePassage, preguntas = [] }: AskAnythingProps) {
  const [allowExternal, setAllowExternal] = useState(false);
  const [allowWeb, setAllowWeb] = useState(false);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [conversations, setConversations] = useState<{ id: string }[]>([]);
  const [messages, setMessages] = useState<MessageRecord[]>([]);
  const [documentPassages, setDocumentPassages] = useState<Omit<DocumentPassageRecord, "passageId">[]>([]);
  const [reviews, setReviews] = useState<ResearchTrackingRecord[]>([]);
  const [trackingLoaded, setTrackingLoaded] = useState(false);
  const [trackingError, setTrackingError] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [mode, setMode] = useState("");
  const [localDocumentSearch, setLocalDocumentSearch] = useState(false);
  const [online, setOnline] = useState(navigator.onLine);
  const [historyLoading, setHistoryLoading] = useState(true);
  const active = useRef<AbortController | null>(null);
  const historyRequest = useRef<AbortController | null>(null);
  const resolvedDocumentId = useRef(documentId);

  async function loadConversation(signal: AbortSignal) {
    const activeDocumentId = resolvedDocumentId.current ?? await restoreDocument?.(signal) ?? null;
    signal.throwIfAborted();
    resolvedDocumentId.current = activeDocumentId;
    const [list, health] = await Promise.all([
      activeDocumentId ? api<{ id: string }[]>(`/documents/${activeDocumentId}/conversations`, "GET", undefined, signal) : Promise.resolve([]),
      api<{ mode: string; localDocumentSearch?: boolean }>("/health", "GET", undefined, signal),
    ]);
    const id = list[0]?.id ?? null;
    const history = id ? await api<MessageRecord[]>(`/conversations/${id}/messages`, "GET", undefined, signal) : [];
    signal.throwIfAborted();
    setConversations(list);
    setMode(health.mode);
    setLocalDocumentSearch(health.localDocumentSearch === true);
    setConversationId(id);
    setMessages(history);
    return { mode: health.mode, conversationId: id, localDocumentSearch: health.localDocumentSearch === true };
  }

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
      active.current?.abort();
      historyRequest.current?.abort();
    };
  }, []);

  useEffect(() => {
    active.current?.abort();
    historyRequest.current?.abort();
    active.current = null;
    resolvedDocumentId.current = documentId;
    setPending(false);
    setConversationId(null);
    setConversations([]);
    setMessages([]);
    setReviews([]);
    setTrackingLoaded(false);
    setDocumentPassages([]);
    setTrackingError("");
    setError("");
    setHistoryLoading(true);
    const controller = new AbortController();
    setMode("");
    setLocalDocumentSearch(false);
    loadConversation(controller.signal)
      .catch(error => { if (!controller.signal.aborted) setError(String(error)); })
      .finally(() => { if (!controller.signal.aborted) setHistoryLoading(false); });
    return () => controller.abort();
  }, [documentId]);

  async function changeConversation(id: string | null) {
    historyRequest.current?.abort();
    const controller = new AbortController();
    historyRequest.current = controller;
    setConversationId(id);
    setMessages([]);
    setReviews([]);
    setTrackingLoaded(false);
    setDocumentPassages([]);
    setTrackingError("");
    setError("");
    setHistoryLoading(Boolean(id));
    if (!id) return;
    try {
      const history = await api<MessageRecord[]>(`/conversations/${id}/messages`, "GET", undefined, controller.signal);
      if (!controller.signal.aborted) setMessages(history);
    } catch (error) { if (!controller.signal.aborted) setError(String(error)); }
    finally { if (!controller.signal.aborted) setHistoryLoading(false); }
  }

  useEffect(() => {
    if (!conversationId) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      let running = pending;
      try {
        const rows = await api<ResearchTrackingRecord[]>(`/conversations/${conversationId}/research`, "GET", undefined, controller.signal);
        if (controller.signal.aborted) return;
        setReviews(rows.slice().reverse());
        setTrackingLoaded(true);
        setTrackingError("");
        running ||= rows.some(row => row.status === "pending");
      } catch (error) {
        if (!controller.signal.aborted) setTrackingError(`No se pudo actualizar el progreso: ${String(error)}`);
        running = true;
      }
      if (!controller.signal.aborted && running) timer = setTimeout(poll, 500);
    };
    void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [conversationId, pending]);

  async function submit(question: string, resumeReview?: ResearchTrackingRecord) {
    onOpenResults();
    if (active.current || historyLoading) return;
    if (!online) { setError("Sin conexión. El borrador se conserva."); return; }
    historyRequest.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    setPending(true);
    setError("");
    try {
      const session = mode ? { mode, conversationId, localDocumentSearch } : await loadConversation(controller.signal);
      // The server decides the actual route; external calls still require explicit consent.
      if (session.mode === "live" && !allowExternal && !session.localDocumentSearch) {
        setError("Autoriza el uso del modelo y vuelve a enviar tu pregunta.");
        return;
      }
      const activeDocumentId = resolvedDocumentId.current ?? await prepareDocument?.(controller.signal);
      if (!activeDocumentId) throw Error("No hay un documento disponible para investigar.");
      resolvedDocumentId.current = activeDocumentId;
      const targetConversationId = session.conversationId ?? (await api<{ id: string }>(`/documents/${activeDocumentId}/conversations`, "POST", {}, controller.signal)).id;
      setConversationId(targetConversationId);
      const result = await api<{ conversationId: string; answer: string; websources: WebSourceRecord[] }>("/research", "POST", {
        question, documentId: activeDocumentId, conversationId: targetConversationId,
        selectedText: resumeReview?.progress?.documentReview?.request?.selectedText ?? selectedText,
        highlightIds: resumeReview ? [] : highlightIds, allowExternal, allowWeb: resumeReview ? false : allowWeb,
        ...(resumeReview ? { resumeResearchId: resumeReview.id } : {}),
      }, controller.signal);
      if (controller.signal.aborted) return;
      setConversationId(result.conversationId);
      const localMessageId = crypto.randomUUID();
      setMessages(previous => [...previous,
        { id: `${localMessageId}-question`, role: "user", content: question },
        { id: `${localMessageId}-answer`, role: "assistant", content: result.answer, research: { status: "completed", websources: result.websources } },
      ]);
      if (!resumeReview) onValueChange("");
      const [history, list] = await Promise.all([
        api<MessageRecord[]>(`/conversations/${result.conversationId}/messages`, "GET", undefined, controller.signal),
        api<{ id: string }[]>(`/documents/${activeDocumentId}/conversations`, "GET", undefined, controller.signal),
      ]);
      if (!controller.signal.aborted) { setMessages(history); setConversations(list); }
    } catch (error) {
      if (active.current === controller) setError(controller.signal.aborted ? "Investigación cancelada. El borrador se conserva." : String(error));
    }
    finally { if (active.current === controller) { active.current = null; setPending(false); } }
  }

  useEffect(() => {
    const candidates = [
      ...reviews.flatMap(review => review.progress?.documentReview?.passages ?? []),
      ...(trackingLoaded ? messages.flatMap(message => {
        if (message.role !== "assistant" || (message.research && !message.research.id)) return [];
        // New reviews render only their persisted, structured parts. A text-only
        // fallback must not briefly navigate across omitted notes or page furniture.
        if (reviews.some(review => review.id === message.research?.id && review.progress?.documentReview)) return [];
        return documentSearchResults(message.content)?.passages ?? [];
      }) : []),
    ].map(passage => ({ ...passage, id: passage.id.startsWith("nomic:") ? passage.id : `passage-${documentPassageKey(passage)}` }));
    // Append only: history refresh and the final POST response must not reorder cards already being read.
    setDocumentPassages(previous => {
      const next = uniqueDocumentPassages([...previous, ...candidates]);
      // Nomic cards follow the source, including across saved searches. GPT OSS retains arrival order.
      const orderedLocal = next.filter(passage => passage.id.startsWith("nomic:")).sort((a, b) => a.startOffset - b.startOffset || a.endOffset - b.endOffset);
      let localIndex = 0;
      const ordered = next.map(passage => passage.id.startsWith("nomic:") ? orderedLocal[localIndex++] : passage);
      const metadata = new Map(candidates.filter(passage => "parts" in passage).map(passage => [passage.id, passage]));
      return ordered.map(passage => metadata.has(passage.id) ? { ...passage, ...metadata.get(passage.id) } : passage);
    });
  }, [messages, reviews, trackingLoaded]);

  const displayedMessages = messages.map(message => ({
    ...message,
    documentResults: message.role === "assistant" ? documentSearchResults(message.content) : null,
  }));
  const groupIds = (passage: Omit<DocumentPassageRecord, "passageId">) => passage.groupIds ?? (passage.groupId ? [passage.groupId] : []);
  const groups = [...new Set(documentPassages.flatMap(groupIds))].filter(id => documentPassages.filter(passage => groupIds(passage).includes(id)).length > 1);
  const relatedCard = (passage: Omit<DocumentPassageRecord, "passageId">) => {
    const index = documentPassages.findIndex(item => item.id === passage.id);
    const following = [...documentPassages.slice(index + 1), ...documentPassages.slice(0, index)];
    const other = following.find(other => groupIds(other).some(id => groupIds(passage).includes(id)));
    if (!other) return undefined;
    const shared = groupIds(passage).find(id => groupIds(other).includes(id))!;
    return { label: `Explicación ${groups.indexOf(shared) + 1}`, href: `#result-${other.id}` };
  };
  const results = [
    ...documentPassages.map(passage => ({
      id: passage.id, excerpt: passage.excerpt, location: passage.location, preguntas,
      relation: passage.relation,
      parts: passage.parts?.map(part => ({ text: part.text, location: part.location,
        onLocate: onLocatePassage ? () => onLocatePassage(part) : undefined })),
      related: relatedCard(passage),
      onLocate: onLocatePassage ? () => onLocatePassage(passage) : undefined,
    })),
    ...displayedMessages.flatMap(message => message.role === "assistant" ? (message.research?.websources ?? []).map(websource => ({
    id: websource.id, siteName: websource.siteName || websourceSiteName(websource.url), excerpt: websource.explanation || websource.excerpt || websource.title,
    author: websource.author || undefined, url: websource.url, preguntas,
  })) : []),
  ];

  return <ConversationView results={results} pending={pending}>
      {reviews.some(review => review.progress?.documentReview?.key.startsWith("nomic:")) && <p className="search-result-location">Pasajes relacionados · citas literales sin validación adicional de respuesta</p>}
      <div className="ask-anything">
        <label className="ask-conversation-select">Conversación<select disabled={pending || historyLoading} value={conversationId ?? ""} onChange={event => void changeConversation(event.target.value || null)}>
          <option value="">Nueva conversación</option>
          {conversations.map((conversation, index) => <option key={conversation.id} value={conversation.id}>Conversación {conversations.length - index}</option>)}
        </select></label>
        {mode === "mock" && <p role="status">Modo de prueba: sin consultas externas.</p>}
        {reviews.slice(-1).filter(review => review.progress?.documentReview
          && (!localDocumentSearch || review.progress.documentReview.key.startsWith("nomic:"))).map(review => {
          const detail = review.progress!.documentReview!;
          const semantic = detail.key.startsWith("nomic:");
          const latest = [...reviews].reverse().find(other => other.progress?.documentReview?.key === detail.key)?.id === review.id;
          const resumable = latest && review.status === "failed" && detail.version === 4 && detail.request && detail.blocks?.some(block => block.state !== "completed")
            && review.error !== "INCOMPLETE_DOCUMENT_IDEA" && review.error !== "REVIEW_CHANGED";
          return <div key={review.id}>
            <p role="status">{review.status === "pending" ? `${semantic ? "Buscando extractos" : "Revisando documento"}${review.progress!.totalBatches ? ` · ${review.progress!.completedBatches}/${review.progress!.totalBatches} bloques` : ""}`
              : review.status === "completed" ? (semantic ? "Búsqueda completada" : "Revisión completa")
                : semantic ? "Búsqueda interrumpida · Resultados parciales" : "Revisión incompleta · Resultados parciales"}</p>
            {!semantic && detail.pageCoverage && <p className="search-result-location">{(["completed", "partial", "pending"] as const).map(state => {
              const pages = detail.pageCoverage!.filter(page => page.state === state).map(page => page.page);
              return pages.length ? `${state === "completed" ? "Páginas revisadas" : state === "partial" ? "Páginas parcialmente revisadas" : "Páginas pendientes"}: ${pages.join(", ")}` : "";
            }).filter(Boolean).join(" · ")}</p>}
            {review.error === "INCOMPLETE_DOCUMENT_IDEA" && <p role="status">Falta contexto para completar una explicación. Las tarjetas confirmadas se conservan.</p>}
            {resumable && !localDocumentSearch && <Button type="button" variant="ghost" disabled={pending || historyLoading || !online || (mode === "live" && !allowExternal)}
              onClick={() => void submit(detail.request!.question, review)}>Continuar revisión</Button>}
          </div>;
        })}
        {trackingError && <p role="status">{trackingError}</p>}
        {historyLoading && <p role="status">Cargando conversaciones…</p>}
        <div className="ask-messages" aria-live="polite">{displayedMessages.map(message => <div key={message.id} className="ask-message" data-role={message.role}>
          <strong>{message.role === "user" ? "Tú" : "Respuesta"}</strong>
          <p style={{ whiteSpace: "pre-wrap" }}>{message.documentResults?.summary ?? message.content}</p>
          {message.research?.status === "failed" && <p>{message.research.error === "RESEARCH_CANCELLED" ? "Investigación cancelada." : "Investigación no completada."}</p>}
        </div>)}</div>
        {selectedText && <div className="ask-context">Selección: {selectedText.slice(0, 150)} <Button type="button" variant="ghost" onClick={clearSelection}>Quitar</Button></div>}
        {highlightIds.length > 0 && <p>{highlightIds.length} subrayados como contexto.</p>}
        <div className="ask-permissions">
          {mode === "live" && (!localDocumentSearch || allowWeb) && <label><input type="checkbox" disabled={pending} checked={allowExternal} onChange={event => { setAllowExternal(event.target.checked); if (!event.target.checked) setAllowWeb(false); }} /><span>Autorizar el uso del modelo configurado: procesamiento local con Ollama o envío de la pregunta y los pasajes del documento a GroqCloud.</span></label>}
          <label><input type="checkbox" checked={allowWeb} disabled={pending || (mode !== "mock" && !allowExternal && !localDocumentSearch)} onChange={event => setAllowWeb(event.target.checked)} /><span>Permitir búsquedas públicas generadas en Firecrawl.</span></label>
        </div>
        {pending && <Button type="button" variant="ghost" onClick={() => active.current?.abort()}>Cancelar</Button>}
        {!online && <p role="status">Sin conexión. El borrador se conserva.</p>}
        {error && <p role="alert">{error}</p>}
      </div>
    {composerContainer && createPortal(<ReaderComposer value={value} onValueChange={onValueChange} onSubmit={submit}
      readOnly={pending} />, composerContainer)}
  </ConversationView>;
}

function websourceSiteName(url: string) {
  try { return new URL(url).hostname.replace(/^www\./, ""); }
  catch { return "Fuente original"; }
}
