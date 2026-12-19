export const apiBase=(import.meta.env.VITE_API_BASE_URL||"http://localhost:8787").replace(/\/$/,"")+"/api";
export type DocumentRecord={id:string;folderId:string|null;title:string;authors:string;mimeType:string;extractionStatus:string;position?:number};
export type Page={page:number;startOffset:number;text:string};
export type FolderRecord={id:string;parentId:string|null;name:string};
export type HighlightRecord={id:string;selectedText:string;page:number|null;startOffset:number;endOffset:number;anchor:{prefix:string;suffix:string};color:string;note:string;isFavorite:boolean;questionIds:string[]};
export type QuestionRecord={id:string;content:string};
export type WebSourceRecord={id:string;title:string;url:string;excerpt:string;siteName?:string|null;explanation?:string|null;author?:string|null};
export type MessageRecord={id:string;role:"user"|"assistant";content:string;research?:{status:string;error?:string|null;websources:WebSourceRecord[]}|null};
export async function api<T>(path:string,method="GET",body?:unknown,signal?:AbortSignal):Promise<T>{
  const multipart=body instanceof FormData;
  let response:Response;
  try{
    response=await fetch(apiBase+path,{method,signal,headers:{"X-Local-Client":"labasad",...(!multipart&&body!==undefined?{"Content-Type":"application/json"}:{})},body:body===undefined?undefined:multipart?body:JSON.stringify(body)});
  }catch(error){
    if(signal?.aborted)throw error;
    if(error instanceof TypeError)throw Error("No se pudo conectar con la API en "+apiBase+". Comprueba que el backend esté arrancado y que FRONTEND_ORIGIN coincida con la dirección de esta página"+(typeof window!=="undefined"?" ("+window.location.origin+")":"")+". El borrador se conserva.");
    throw error;
  }
  if(!response.ok){const e=await response.json().catch(()=>null);throw Object.assign(Error(e?.error?.message||"Error HTTP "+response.status),{status:response.status});}
  return response.status===204?undefined as T:response.json();
}
export async function loadSource(d:DocumentRecord,signal?:AbortSignal){
  const c=await api<{text:string;pages:Page[];extractionStatus:string}>("/documents/"+d.id+"/content","GET",undefined,signal);
  return {id:d.id,label:d.title,lang:"es" as const,document:{title:d.title,authors:d.authors,subtitle:"",sections:[]},pages:c.pages,extractionStatus:c.extractionStatus,mimeType:d.mimeType,remote:true as const};
}
