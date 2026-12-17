export const backendEnabled=import.meta.env.VITE_USE_BACKEND==="true";
export const apiBase=(import.meta.env.VITE_API_BASE_URL||"http://localhost:8787").replace(/\/$/,"")+"/api";
export type DocumentRecord={id:string;folderId:string|null;title:string;authors:string;mimeType:string;extractionStatus:string};
export type Page={page:number;startOffset:number;text:string};
export type FolderRecord={id:string;parentId:string|null;name:string};
export type HighlightRecord={id:string;selectedText:string;page:number|null;startOffset:number;endOffset:number;anchor:{prefix:string;suffix:string};color:string;note:string;isFavorite:boolean;questionIds:string[]};
export type QuestionRecord={id:string;content:string};
export type SourceRecord={id:string;title:string;url:string;excerpt:string};
export type MessageRecord={id:string;role:"user"|"assistant";content:string;research?:{status:string;sources:SourceRecord[]}|null};
export async function api<T>(path:string,method="GET",body?:unknown,signal?:AbortSignal):Promise<T>{
  const multipart=body instanceof FormData;
  const response=await fetch(apiBase+path,{method,signal,headers:{"X-Local-Client":"labasad",...(!multipart&&body!==undefined?{"Content-Type":"application/json"}:{})},body:body===undefined?undefined:multipart?body:JSON.stringify(body)});
  if(!response.ok){const e=await response.json().catch(()=>null);throw Error(e?.error?.message||"Error HTTP "+response.status);}
  return response.status===204?undefined as T:response.json();
}
export async function loadSource(d:DocumentRecord,signal?:AbortSignal){
  const c=await api<{text:string;pages:Page[];extractionStatus:string}>("/documents/"+d.id+"/content","GET",undefined,signal);
  return {id:d.id,label:d.title,lang:"es" as const,document:{title:d.title,authors:d.authors,subtitle:"",sections:[]},pages:c.pages,extractionStatus:c.extractionStatus,mimeType:d.mimeType,remote:true as const};
}
