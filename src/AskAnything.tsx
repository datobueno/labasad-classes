import React, { useEffect, useRef, useState } from "react";
import { api, type MessageRecord, type SourceRecord } from "./api";
import { ReaderComposer } from "./ReaderComposer";
import { Button } from "./make/components/ui/button";

type AskAnythingProps = {
  documentId: string;
  value: string;
  onValueChange: (value: string) => void;
  selectedText: string;
  highlightIds: string[];
  clearSelection: () => void;
};

export function AskAnything({ documentId, value, onValueChange, selectedText, highlightIds, clearSelection }: AskAnythingProps) {
  const [allowExternal, setAllowExternal] = useState(false);
  const [allowWeb, setAllowWeb] = useState(false);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [conversations, setConversations] = useState<{ id: string }[]>([]);
  const [messages, setMessages] = useState<MessageRecord[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [mode, setMode] = useState("");
  const [online, setOnline] = useState(navigator.onLine);
  const [panelOpen, setPanelOpen] = useState(false);
  const active = useRef<AbortController | null>(null);
  const historyRequest = useRef<AbortController | null>(null);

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
    const controller = new AbortController();
    Promise.all([
      api<{ id: string }[]>(`/documents/${documentId}/conversations`, "GET", undefined, controller.signal),
      api<{ mode: string }>("/health", "GET", undefined, controller.signal),
    ]).then(async ([list, health]) => {
      if (controller.signal.aborted) return;
      setConversations(list);
      setMode(health.mode);
      if (list[0]) {
        const history = await api<MessageRecord[]>(`/conversations/${list[0].id}/messages`, "GET", undefined, controller.signal);
        if (!controller.signal.aborted) { setConversationId(list[0].id); setMessages(history); }
      }
    }).catch(error => { if (!controller.signal.aborted) setError(String(error)); });
    return () => controller.abort();
  }, [documentId]);

  async function changeConversation(id: string | null) {
    historyRequest.current?.abort();
    const controller = new AbortController();
    historyRequest.current = controller;
    setConversationId(id);
    setMessages([]);
    if (!id) return;
    try {
      const history = await api<MessageRecord[]>(`/conversations/${id}/messages`, "GET", undefined, controller.signal);
      if (!controller.signal.aborted) setMessages(history);
    } catch (error) { if (!controller.signal.aborted) setError(String(error)); }
  }

  async function submit(question: string) {
    if (active.current || !online || !mode || (mode === "live" && !allowExternal)) { setPanelOpen(true); return; }
    historyRequest.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    setPending(true);
    setPanelOpen(true);
    setError("");
    try {
      const result = await api<{ conversationId: string; answer: string; sources: SourceRecord[] }>("/research", "POST", {
        question, documentId, conversationId, selectedText, highlightIds, allowExternal, allowWeb,
      }, controller.signal);
      setConversationId(result.conversationId);
      onValueChange("");
      const [history, list] = await Promise.all([
        api<MessageRecord[]>(`/conversations/${result.conversationId}/messages`, "GET", undefined, controller.signal),
        api<{ id: string }[]>(`/documents/${documentId}/conversations`, "GET", undefined, controller.signal),
      ]);
      if (!controller.signal.aborted) { setMessages(history); setConversations(list); }
    } catch (error) { setError(controller.signal.aborted ? "Investigación cancelada. El borrador se conserva." : String(error)); }
    finally { active.current = null; setPending(false); }
  }

  return <section className="reader-research" aria-label="Preguntas sobre el documento">
    <details className="reader-research-panel" open={panelOpen} onToggle={event => setPanelOpen(event.currentTarget.open)}>
      <summary>Conversación{pending ? " · Investigando…" : ""}</summary>
      <div className="ask-anything">
        <label>Conversación<select disabled={pending} value={conversationId ?? ""} onChange={event => void changeConversation(event.target.value || null)}>
          <option value="">Nueva conversación</option>
          {conversations.map((conversation, index) => <option key={conversation.id} value={conversation.id}>Conversación {conversations.length - index}</option>)}
        </select></label>
        {mode === "mock" && <p role="status">Modo de prueba: sin consultas externas.</p>}
        <div aria-live="polite">{messages.map(message => <div key={message.id} className="ask-message">
          <strong>{message.role === "user" ? "Tú" : "Respuesta"}</strong>
          <p style={{ whiteSpace: "pre-wrap" }}>{message.content}</p>
          {message.research?.status === "failed" && <p>Investigación no completada.</p>}
          {message.role === "assistant" && message.research?.sources.map((source, index) => <p key={source.id}><a href={source.url} target="_blank" rel="noopener noreferrer">[{index + 1}] {source.title}</a></p>)}
        </div>)}</div>
        {selectedText && <div className="ask-context">Selección: {selectedText.slice(0, 150)} <Button type="button" variant="ghost" onClick={clearSelection}>Quitar</Button></div>}
        {highlightIds.length > 0 && <p>{highlightIds.length} subrayados como contexto.</p>}
        {mode === "live" && <label><input type="checkbox" checked={allowExternal} onChange={event => { setAllowExternal(event.target.checked); if (!event.target.checked) setAllowWeb(false); }} />Permitir enviar pregunta, hasta 32.000 caracteres del documento, selección, subrayados e historial reciente a GroqCloud.</label>}
        <label><input type="checkbox" checked={allowWeb} disabled={mode !== "mock" && !allowExternal} onChange={event => setAllowWeb(event.target.checked)} />Permitir búsquedas públicas generadas en Firecrawl.</label>
        {pending && <Button type="button" variant="ghost" onClick={() => active.current?.abort()}>Cancelar</Button>}
        {!online && <p role="status">Sin conexión. El borrador se conserva.</p>}
        {error && <p role="alert">{error}</p>}
      </div>
    </details>
    <ReaderComposer value={value} onValueChange={onValueChange} onSubmit={submit}
      readOnly={pending} submitDisabled={!online || !mode} />
  </section>;
}
