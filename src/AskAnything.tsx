import React,{useEffect,useRef,useState} from "react";
import {api,type MessageRecord,type SourceRecord} from "./api";
import {Button} from "./make/components/ui/button";
import {ArrowUp,LoaderCircle,Check} from "lucide-react";
export function AskAnything({documentId,selectedText,highlightIds,clearSelection}:{documentId:string;selectedText:string;highlightIds:string[];clearSelection:()=>void}){
  const [question,setQuestion]=useState("");
  const [allowExternal,setAllowExternal]=useState(false);
  const [allowWeb,setAllowWeb]=useState(false);
  const [conversationId,setConversationId]=useState<string|null>(null);
  const [conversations,setConversations]=useState<{id:string}[]>([]);
  const [messages,setMessages]=useState<MessageRecord[]>([]);
  const [pending,setPending]=useState(false);
  const [error,setError]=useState("");
  const [mode,setMode]=useState("");
  const [online,setOnline]=useState(navigator.onLine);
  const [success,setSuccess]=useState(false);
  const active=useRef<AbortController|null>(null);
  const draft=useRef<HTMLTextAreaElement>(null);
  useEffect(()=>{const update=()=>setOnline(navigator.onLine);window.addEventListener("online",update);window.addEventListener("offline",update);return()=>{window.removeEventListener("online",update);window.removeEventListener("offline",update);active.current?.abort();};},[]);
  useEffect(()=>{if(draft.current){draft.current.style.height="20px";draft.current.style.height=Math.min(100,draft.current.scrollHeight)+"px";}},[question]);
  useEffect(()=>{const c=new AbortController();Promise.all([api<{id:string}[]>("/documents/"+documentId+"/conversations","GET",undefined,c.signal),api<{mode:string}>("/health","GET",undefined,c.signal)]).then(async([list,health])=>{if(c.signal.aborted)return;setConversations(list);setMode(health.mode);if(list[0]){const history=await api<MessageRecord[]>("/conversations/"+list[0].id+"/messages","GET",undefined,c.signal);if(!c.signal.aborted){setConversationId(list[0].id);setMessages(history);}}}).catch(e=>{if(!c.signal.aborted)setError(String(e));});return()=>c.abort();},[documentId]);
  async function submit(e:React.FormEvent){e.preventDefault();if(!question.trim()||pending||active.current||!online||!mode||(mode==="live"&&!allowExternal))return;const c=new AbortController();active.current=c;setPending(true);setSuccess(false);setError("");try{
    const r=await api<{conversationId:string;answer:string;sources:SourceRecord[]}>("/research","POST",{question,documentId,conversationId,selectedText,highlightIds,allowExternal,allowWeb},c.signal);
    setConversationId(r.conversationId);setQuestion("");setSuccess(true);
    setMessages(await api<MessageRecord[]>("/conversations/"+r.conversationId+"/messages"));setConversations(await api("/documents/"+documentId+"/conversations"));
  }catch(e){setError(c.signal.aborted?"Investigación cancelada.":String(e));}finally{active.current=null;setPending(false);}}
  return <section className="ask-anything" aria-label="Ask anything">
    <h2>Ask anything</h2>
    <label>Conversación <select disabled={pending} value={conversationId??""} onChange={async e=>{const id=e.target.value||null;setConversationId(id);setMessages([]);if(id)try{setMessages(await api("/conversations/"+id+"/messages"));}catch(e){setError(String(e));}}}><option value="">Nueva conversación</option>{conversations.map((c,i)=><option key={c.id} value={c.id}>Conversación {conversations.length-i}</option>)}</select></label>
    {mode==="mock"&&<p role="status">Modo de prueba: sin consultas externas.</p>}
    <div aria-live="polite">{messages.map(m=><div key={m.id} className="ask-message"><strong>{m.role==="user"?"Tú":"Respuesta"}</strong><p style={{whiteSpace:"pre-wrap"}}>{m.content}</p>{m.research?.status==="failed"&&<p>Investigación no completada.</p>}{m.role==="assistant"&&m.research?.sources.map((s,i)=><p key={s.id}><a href={s.url} target="_blank" rel="noopener noreferrer">[{i+1}] {s.title}</a></p>)}</div>)}</div>
    <form onSubmit={submit} aria-busy={pending}>
      {selectedText&&<div className="ask-context"><strong>Selección:</strong> {selectedText.slice(0,150)} <button type="button" className="action" onClick={clearSelection}>Quitar</button></div>}{highlightIds.length>0&&<p>{highlightIds.length} subrayados como contexto.</p>}
      {mode!=="mock"&&<label><input type="checkbox" checked={allowExternal} onChange={e=>{setAllowExternal(e.target.checked);if(!e.target.checked)setAllowWeb(false);}}/> Permitir enviar la pregunta, hasta 32.000 caracteres del documento, selección, subrayados e historial reciente a GroqCloud.</label>}
      <label><input type="checkbox" checked={allowWeb} disabled={mode!=="mock"&&!allowExternal} onChange={e=>setAllowWeb(e.target.checked)}/> Permitir búsquedas públicas generadas en Firecrawl.</label>
      <div className="ask-field" data-error={!!error}><textarea ref={draft} aria-label="Ask anything" aria-describedby="ask-status" placeholder="Ask anything" value={question} onChange={e=>{setQuestion(e.target.value);setSuccess(false);setError("");}} maxLength={4000} rows={1} required readOnly={pending} onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();e.currentTarget.form?.requestSubmit();}}}/><button type="submit" className="ask-send" aria-label="Enviar pregunta" disabled={pending||!question.trim()||!online||!mode||(mode==="live"&&!allowExternal)}><span>{pending?<LoaderCircle className="ask-spinner" size={20}/>:success?<Check size={20}/>:<ArrowUp size={20}/>}</span></button></div>
      <div id="ask-status" role="status">{pending?"Investigando…":!online?"Sin conexión. El borrador se conserva.":success?"Respuesta guardada.":""}</div>{pending&&<Button type="button" className="action" onClick={()=>active.current?.abort()}>Cancelar</Button>}
      {error&&<p role="alert">{error}</p>}
    </form>
  </section>;
}
