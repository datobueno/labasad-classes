import React,{useEffect,useState} from "react";
import {api,type MessageRecord,type SourceRecord} from "./api";
import {Button} from "./make/components/ui/button";
export function AskAnything({documentId,selectedText}:{documentId:string;selectedText:string}){
  const [question,setQuestion]=useState("");
  const [allowExternal,setAllowExternal]=useState(false);
  const [allowWeb,setAllowWeb]=useState(false);
  const [conversationId,setConversationId]=useState<string|null>(null);
  const [conversations,setConversations]=useState<{id:string}[]>([]);
  const [messages,setMessages]=useState<MessageRecord[]>([]);
  const [pending,setPending]=useState(false);
  const [error,setError]=useState("");
  const [mode,setMode]=useState("");
  useEffect(()=>{const c=new AbortController();Promise.all([api<{id:string}[]>("/documents/"+documentId+"/conversations","GET",undefined,c.signal),api<{mode:string}>("/health","GET",undefined,c.signal)]).then(async([list,health])=>{if(c.signal.aborted)return;setConversations(list);setMode(health.mode);if(list[0]){const history=await api<MessageRecord[]>("/conversations/"+list[0].id+"/messages","GET",undefined,c.signal);if(!c.signal.aborted){setConversationId(list[0].id);setMessages(history);}}}).catch(e=>{if(!c.signal.aborted)setError(String(e));});return()=>c.abort();},[documentId]);
  async function submit(e:React.FormEvent){e.preventDefault();if(!question.trim()||pending)return;setPending(true);setError("");try{
    const r=await api<{conversationId:string;answer:string;sources:SourceRecord[]}>("/research","POST",{question,documentId,conversationId,selectedText,highlightIds:[],allowExternal,allowWeb});
    setConversationId(r.conversationId);setQuestion("");
    setMessages(await api<MessageRecord[]>("/conversations/"+r.conversationId+"/messages"));setConversations(await api("/documents/"+documentId+"/conversations"));
  }catch(e){setError(String(e));}finally{setPending(false);}}
  return <section className="ask-anything" aria-label="Ask anything">
    <h2>Ask anything</h2>
    <label>Conversación <select disabled={pending} value={conversationId??""} onChange={async e=>{const id=e.target.value||null;setConversationId(id);setMessages([]);if(id)try{setMessages(await api("/conversations/"+id+"/messages"));}catch(e){setError(String(e));}}}><option value="">Nueva conversación</option>{conversations.map((c,i)=><option key={c.id} value={c.id}>Conversación {conversations.length-i}</option>)}</select></label>
    {mode==="mock"&&<p role="status">Modo de prueba: sin consultas externas.</p>}
    <div aria-live="polite">{messages.map(m=><div key={m.id} className="ask-message"><strong>{m.role==="user"?"Tú":"Respuesta"}</strong><p style={{whiteSpace:"pre-wrap"}}>{m.content}</p>{m.research?.status==="failed"&&<p>Investigación no completada.</p>}{m.role==="assistant"&&m.research?.sources.map((s,i)=><p key={s.id}><a href={s.url} target="_blank" rel="noopener noreferrer">[{i+1}] {s.title}</a></p>)}</div>)}</div>
    <form onSubmit={submit}>
      <textarea aria-label="Ask anything" placeholder="Pregunta sobre este documento…" value={question} onChange={e=>setQuestion(e.target.value)} maxLength={4000} required disabled={pending}/>
      {mode!=="mock"&&<label><input type="checkbox" checked={allowExternal} onChange={e=>{setAllowExternal(e.target.checked);if(!e.target.checked)setAllowWeb(false);}}/> Permitir enviar la pregunta, hasta 32.000 caracteres del documento, selección, subrayados e historial reciente a GroqCloud.</label>}
      <label><input type="checkbox" checked={allowWeb} disabled={mode!=="mock"&&!allowExternal} onChange={e=>setAllowWeb(e.target.checked)}/> Permitir búsquedas públicas generadas en Firecrawl.</label>
      <Button type="submit" className="action action-primary" disabled={pending||!question.trim()||!mode||(mode==="live"&&!allowExternal)}>{pending?"Investigando…":"Preguntar"}</Button>
      {error&&<p role="alert">{error}</p>}
    </form>
  </section>;
}
