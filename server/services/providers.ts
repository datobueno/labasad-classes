import { z } from "zod";
import { ApiError } from "../middleware/errors.js";
import type { Usage } from "../db/schema.js";
export type Hit={url:string;title:string;description:string};
export type Evidence=Hit&{excerpt:string};
export type Provider={
  mock:boolean;
  json(system:string,data:unknown,usage:Usage,signal:AbortSignal):Promise<unknown>;
  search(query:string,usage:Usage,signal:AbortSignal):Promise<Hit[]>;
  scrape(hit:Hit,usage:Usage,signal:AbortSignal):Promise<Evidence|null>;
};
async function post(url:string,key:string,body:unknown,signal:AbortSignal){
  if(!key)throw new ApiError(503,"PROVIDER_NOT_CONFIGURED","Missing provider API key");
  let response:Response;
  try{response=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+key},body:JSON.stringify(body),signal:AbortSignal.any([signal,AbortSignal.timeout(25000)])});}
  catch{throw new ApiError(504,"PROVIDER_TIMEOUT","Provider unavailable or timed out");}
  if(response.status===429||response.status===402)throw new ApiError(429,"PROVIDER_QUOTA","Provider quota exhausted");
  if(!response.ok)throw new ApiError(502,"PROVIDER_ERROR","Provider rejected the request");
  try{return await response.json();}catch{throw new ApiError(502,"PROVIDER_RESPONSE","Invalid provider response");}
}
function publicUrl(value:string){
  try{const u=new URL(value);if(!["http:","https:"].includes(u.protocol)||u.username||u.password||u.port||!u.hostname.includes(".")||/^(localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(u.hostname)||/\.(local|internal|localhost)$/i.test(u.hostname))return null;u.hash="";return u.href;}catch{return null;}
}
export function makeProvider(config:{mode:"mock"|"live";groqKey?:string;firecrawlKey?:string}):Provider{
  if(config.mode==="mock")return {mock:true,async json(){throw Error("Mock model is handled by the agent");},async search(){return [];},async scrape(){return null;}};
  return {
    mock:false,
    async json(system,data,usage,signal){
      const response=await post("https://api.groq.com/openai/v1/chat/completions",config.groqKey??"",{model:"openai/gpt-oss-20b",messages:[{role:"system",content:system},{role:"user",content:JSON.stringify(data)}],response_format:{type:"json_object"},max_completion_tokens:4096,reasoning_effort:"low",temperature:0.2},signal);
      usage.inputTokens+=response.usage?.prompt_tokens??0;usage.outputTokens+=response.usage?.completion_tokens??0;
      try{return JSON.parse(response.choices[0].message.content);}catch{throw new ApiError(502,"INVALID_MODEL_OUTPUT","Model did not return valid JSON");}
    },
    async search(query,usage,signal){
      usage.searchCalls++;
      const response=await post("https://api.firecrawl.dev/v2/search",config.firecrawlKey??"",{query,limit:10,sources:["web"]},signal);
      if(!response.success)throw new ApiError(502,"SEARCH_FAILED","Search failed");
      const parsed=z.array(z.object({url:z.string(),title:z.string().nullish(),description:z.string().nullish()})).safeParse(response.data?.web??[]);
      if(!parsed.success)throw new ApiError(502,"INVALID_SEARCH_RESPONSE","Invalid search response");const items=parsed.data;
      return items.slice(0,10).flatMap(x=>{const url=publicUrl(x.url);return url?[{url,title:(x.title??url).slice(0,300),description:(x.description??"").slice(0,1000)}]:[];});
    },
    async scrape(hit,usage,signal){
      if(!publicUrl(hit.url))return null;
      usage.scrapeCalls++;
      const response=await post("https://api.firecrawl.dev/v2/scrape",config.firecrawlKey??"",{url:hit.url,formats:["markdown"],onlyMainContent:true,timeout:20000},signal);
      const excerpt=response.data?.markdown;
      if(!response.success||typeof excerpt!=="string"||!excerpt.trim())return null;
      return {...hit,excerpt:excerpt.slice(0,7000)};
    }
  };
}
