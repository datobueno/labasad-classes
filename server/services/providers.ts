import { readModelLines, type ContentSink } from "./model-stream.js";
import { z } from "zod";
import { setTimeout as delay } from "node:timers/promises";
import { ApiError } from "../middleware/errors.js";
import type { Usage } from "../db/schema.js";
import { researchLimits, type ResearchLimits } from "./research-limits.js";
import { observeOperation } from "./observability.js";
import { ModelQueue } from "./model-queue.js";
import { currentResearch } from "./research-progress.js";
import { makeOllamaModel, ollamaModel } from "./ollama.js";
import { makeNomicModel } from "./nomic.js";
import type { NomicIndexStore } from "./nomic-index-store.js";
import { makeSemanticDocumentSearch } from "./semantic-document-search.js";
export type ModelConfig = { modelProvider?: "groq" | "ollama"; ollamaBaseUrl?: string; documentSearch?: "nomic" | "gpt-oss" };
export type Hit={url:string;title:string;description:string;siteName?:string;author?:string|null};
export type Evidence=Hit&{excerpt:string;explanation?:string;truncated?:boolean};
export type Provider={
  mock:boolean;
  limits?:ResearchLimits;
  modelIdentity?:string;
  documentConcurrency?:1|2;
  documentSearch?: ReturnType<typeof makeSemanticDocumentSearch>;
  json(system:string,data:unknown,usage:Usage,signal:AbortSignal,format?:Record<string,unknown>,onContent?:ContentSink):Promise<unknown>;
  search(query:string,usage:Usage,signal:AbortSignal):Promise<Hit[]>;
  scrape(hit:Hit,usage:Usage,signal:AbortSignal):Promise<Evidence|null>;
};
async function post(url:string,key:string,body:unknown,signal:AbortSignal,limits:ResearchLimits,retry=false,queue?:ModelQueue,onContent?:ContentSink){
  if(!key)throw new ApiError(503,"PROVIDER_NOT_CONFIGURED","Missing provider API key");
  for(let attempt=0;;attempt++){
    signal.throwIfAborted();
    let attemptSignal=signal;
    let retryable=true;
    try{
      const send=async()=>{
        // Waiting for a queue slot does not consume the HTTP attempt timeout.
        attemptSignal=AbortSignal.any([signal,AbortSignal.timeout(limits.providerTimeoutMs)]);
        const response=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+key},body:JSON.stringify(body),signal:attemptSignal});
        queue?.observe(response);
        if (response.ok && onContent) {
          let content = "", finish: string | null = null, usage: unknown, ended = false;
          await readModelLines(response, attemptSignal, async line => {
            if (!line.startsWith("data:")) return;
            const data = line.slice(5).trim();
            if (data === "[DONE]") { ended = true; return; }
            if (ended) throw new ApiError(502,"PROVIDER_RESPONSE","Unexpected model frame");
            const frame = JSON.parse(data);
            if (frame.error) throw new ApiError(502,"PROVIDER_RESPONSE","Invalid model stream");
            if (frame.usage) usage = frame.usage;
            const choice = frame.choices?.[0];
            const chunk = choice?.delta?.content;
            if (typeof chunk === "string") { content += chunk; await onContent(chunk); }
            if (choice?.finish_reason) finish = choice.finish_reason;
          });
          if (!ended || !finish) throw new ApiError(502,"PROVIDER_RESPONSE","Incomplete model stream");
          return new Response(JSON.stringify({ choices: [{ message: { content }, finish_reason: finish }], usage }), { headers: response.headers });
        }
        return response;
      };
      const payload=body as {messages?:{content:string}[];max_completion_tokens?:number};
      const reservation=Buffer.byteLength(payload.messages?.map(message=>message.content).join("")??"","utf8")+128+(payload.max_completion_tokens??0);
      const response=queue?await queue.run(reservation,signal,send):await send();
      if(response.status===429||response.status===402){
        const groq=new URL(url).hostname==="api.groq.com";
        const header=response.headers.get("retry-after");
        const seconds=header===null?NaN:Number(header);
        await response.body?.cancel();
        if(groq&&response.status===429&&retry&&attempt<limits.retries&&Number.isFinite(seconds)&&seconds>=0&&seconds<=30){
          const waitMs=Math.ceil(seconds*1000)+100;
          const progress=currentResearch()?.call();
          progress?.waiting("quota",Date.now()+waitMs);
          try{await delay(waitMs,undefined,{signal});}finally{progress?.finish(false);}
          continue;
        }
        throw new ApiError(429,"PROVIDER_QUOTA",groq&&response.status===429?"Groq ha alcanzado un límite temporal de uso. Espera un minuto y vuelve a intentarlo.":"Provider quota exhausted");
      }
      if(!response.ok){
        retryable=response.status>=500;
        const detail=await response.json().catch(()=>null);
        const code=typeof detail?.error?.code==="string"&&/^[a-zA-Z0-9_]{1,80}$/.test(detail.error.code)?detail.error.code:"unknown";
        const provider=new URL(url).hostname==="api.groq.com"?"GroqCloud":"Firecrawl";
        console.warn("Provider rejection",{provider,status:response.status,code});
        if(provider==="GroqCloud"&&response.status===413){
          // A single request exceeds the allowance: waiting cannot make it fit.
          // Only extract numeric budgets; provider messages can contain private data.
          const message=typeof detail?.error?.message==="string"?detail.error.message:"";
          const budget=message.match(/\bLimit\s+(\d+),\s*Requested\s+(\d+)\b/i);
          const limit=budget?Number(budget[1]):NaN,requested=budget?Number(budget[2]):NaN;
          const validBudget=Number.isSafeInteger(limit)&&limit>0&&Number.isSafeInteger(requested)&&requested>limit;
          const payload=body as {max_completion_tokens?:number};
          const output=payload.max_completion_tokens;
          if(code==="rate_limit_exceeded"&&validBudget&&typeof output==="number"&&retry&&attempt<limits.retries){
            const reduced=output-(requested-limit)-Math.max(128,Math.ceil(limit*0.05));
            if(reduced>=1024&&reduced<output){
              body={...payload,max_completion_tokens:reduced};
              continue;
            }
          }
          const detailText=validBudget?` Groq indica ${requested} tokens solicitados y un límite de ${limit} tokens${/tokens per minute\s*\(TPM\)/i.test(message)?" por minuto (TPM)":""}.`:" Groq no ha indicado un recuento de tokens interpretable.";
          throw new ApiError(422,"CONTEXT_LIMIT",`Groq ha rechazado el tamaño de esta petición.${detailText} Este límite puede ser inferior a la ventana de contexto del modelo. Reduce la selección o el contexto antes de reintentar.`);
        }
        throw new ApiError(502,"PROVIDER_ERROR",`${provider} rechazó la petición (HTTP ${response.status}, ${code}).`);
      }
      try{return await response.json();}catch{throw new ApiError(502,"PROVIDER_RESPONSE","Invalid provider response");}
    }catch(error){
      signal.throwIfAborted();
      const failure=!attemptSignal.aborted&&error instanceof ApiError?error:new ApiError(504,"PROVIDER_TIMEOUT","Provider unavailable or timed out");
      if(!retry||!retryable||attempt>=limits.retries||!["PROVIDER_TIMEOUT","PROVIDER_ERROR"].includes(failure.code))throw failure;
    }
  }
}
export function publicUrl(value:string){
  try{const u=new URL(value);if(!["http:","https:"].includes(u.protocol)||u.username||u.password||u.port||!u.hostname.includes(".")||/^(localhost|0\.|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/i.test(u.hostname)||/\.(local|internal|localhost)$/i.test(u.hostname))return null;u.hash="";return u.href;}catch{return null;}
}
function metadataText(metadata:unknown,keys:string[],max:number){
  if(!metadata||typeof metadata!=="object")return undefined;
  for(const key of keys){
    const raw=(metadata as Record<string,unknown>)[key];
    const text=typeof raw==="string"?raw:Array.isArray(raw)&&raw.every(x=>typeof x==="string")?raw.join(", "):"";
    const value=text.replace(/\s+/g," ").trim();
    if(value&&!/^https?:\/\//i.test(value))return value.slice(0,max);
  }
  return undefined;
}
function makeRawProvider(config:ModelConfig & {mode:"mock"|"live";groqKey?:string;firecrawlKey?:string;limits?:ResearchLimits}):Provider{
  if(config.mode==="mock")return {mock:true,async json(){throw Error("Mock model is handled by the agent");},async search(){return [];},async scrape(){return null;}};
  const queue=new ModelQueue();
  const localModel=config.modelProvider==="ollama"?makeOllamaModel(config.ollamaBaseUrl):undefined;
  return {
    mock:false,
    async json(system,data,usage,signal,format,onContent){
      const limits=config.limits??researchLimits(),content=JSON.stringify(data);
      if(localModel)return localModel(system,content,usage,signal,limits,format,onContent);
      // UTF-8 bytes conservatively bound BPE tokens without adding a tokenizer dependency.
      if(Buffer.byteLength(system+content,"utf8")+128>limits.maxInputTokens)throw new ApiError(422,"CONTEXT_LIMIT","El contexto supera el límite configurado; reduce la selección o el contexto antes de reintentar.");
      // Groq does not support streaming with JSON Schema structured outputs.
      // Keep the schema authoritative and deliver each completed block to the sink.
      const streamContent=format?undefined:onContent;
      const responseFormat=format?{type:"json_schema",json_schema:{name:"provider_output",strict:true,schema:format}}:{type:"json_object"};
      const response=await post("https://api.groq.com/openai/v1/chat/completions",config.groqKey??"",{model:"openai/gpt-oss-20b",...(streamContent?{stream:true,stream_options:{include_usage:true}}:{}),messages:[{role:"system",content:system},{role:"user",content}],response_format:responseFormat,max_completion_tokens:limits.maxOutputTokens,reasoning_effort:"low",temperature:0.2},signal,limits,!streamContent,queue,streamContent);
      const tokens=z.object({prompt_tokens:z.number().int().nonnegative().default(0),completion_tokens:z.number().int().nonnegative().default(0)}).safeParse(response?.usage??{});
      if(!tokens.success)throw new ApiError(502,"PROVIDER_RESPONSE","Invalid provider usage response");
      usage.inputTokens+=tokens.data.prompt_tokens;usage.outputTokens+=tokens.data.completion_tokens;
      if(response?.choices?.[0]?.finish_reason==="length")throw new ApiError(502,"MODEL_OUTPUT_LIMIT","Model output exceeded its token limit");
      let result:unknown;
      try{result=JSON.parse(response.choices[0].message.content);}catch{throw new ApiError(502,"INVALID_MODEL_OUTPUT","Model did not return valid JSON");}
      signal.throwIfAborted();
      if(format&&onContent)await onContent(response.choices[0].message.content);
      return result;
    },
    async search(query,usage,signal){
      const limits=config.limits??researchLimits();
      signal.throwIfAborted();
      if(usage.searchCalls>=limits.maxQueries)throw new ApiError(429,"SEARCH_LIMIT","Search call limit reached");
      usage.searchCalls++;
      const response=await post("https://api.firecrawl.dev/v2/search",config.firecrawlKey??"",{query,limit:limits.resultsPerQuery,sources:["web"]},signal,limits);
      if(!response?.success)throw new ApiError(502,"SEARCH_FAILED","Search failed");
      const parsed=z.array(z.object({url:z.string(),title:z.string().nullish(),description:z.string().nullish()})).safeParse(response.data?.web);
      if(!parsed.success)throw new ApiError(502,"INVALID_SEARCH_RESPONSE","Invalid search response");const items=parsed.data;
      return items.slice(0,limits.resultsPerQuery).flatMap(x=>{const url=publicUrl(x.url);return url?[{url,title:(x.title?.trim()||url).slice(0,300),description:(x.description??"").slice(0,1000)}]:[];});
    },
    async scrape(hit,usage,signal){
      const limits=config.limits??researchLimits();
      signal.throwIfAborted();
      if(!publicUrl(hit.url))return null;
      if(usage.scrapeCalls>=limits.maxScrapes)throw new ApiError(429,"SCRAPE_LIMIT","Scrape call limit reached");
      usage.scrapeCalls++;
      const response=await post("https://api.firecrawl.dev/v2/scrape",config.firecrawlKey??"",{url:hit.url,formats:["markdown"],onlyMainContent:true,timeout:Math.min(20000,limits.providerTimeoutMs)},signal,limits);
      const excerpt=response?.data?.markdown;
      if(!response?.success||typeof excerpt!=="string"||!excerpt.trim())return null;
      const metadata=response.data.metadata;
      return {...hit,siteName:metadataText(metadata,["ogSiteName","og:site_name","application-name"],300)??hit.siteName,
        author:metadataText(metadata,["author","citation_author","dc.creator","DC.creator","article:author"],500)??hit.author??null,
        excerpt:excerpt.slice(0,limits.sourceChars),truncated:excerpt.length>limits.sourceChars};
    }
  };
}

export function makeProvider(config: Parameters<typeof makeRawProvider>[0], searchStore?: NomicIndexStore): Provider {
  config = { ...config, limits: config.limits ?? researchLimits(process.env, config.modelProvider) };
  const provider = makeRawProvider(config);
  if (provider.mock) return provider;
  return {
    mock: false,
    limits: config.limits,
    documentSearch: config.documentSearch === "nomic" ? makeSemanticDocumentSearch(makeNomicModel(config.ollamaBaseUrl, researchLimits(process.env, "ollama").providerTimeoutMs), { store: searchStore }) : undefined,
    modelIdentity: `${config.modelProvider ?? "groq"}:${config.modelProvider === "ollama" ? ollamaModel : "openai/gpt-oss-20b"}`,
    documentConcurrency: config.modelProvider === "ollama" ? 1 : 2,
    json(system, data, usage, signal, format, onContent) {
      const consumption:Usage={inputTokens:0,outputTokens:0,searchCalls:0,scrapeCalls:0};
      return observeOperation("gpt-oss", "generation", {
        model: config.modelProvider === "ollama" ? ollamaModel : "openai/gpt-oss-20b", metadata: { provider: config.modelProvider ?? "groq" },
        modelParameters: { temperature: 0.2, reasoning_effort: "low", max_completion_tokens: (config.limits ?? researchLimits()).maxOutputTokens },
      }, async observation => {
        try { return await provider.json(system, data, consumption, signal, format, onContent); }
        finally {
          usage.inputTokens+=consumption.inputTokens;
          usage.outputTokens+=consumption.outputTokens;
          observation.update({ usageDetails: { input: consumption.inputTokens, output: consumption.outputTokens } });
        }
      });
    },
    search(query, usage, signal) {
      return observeOperation("firecrawl.search", "tool", { metadata: { provider: "firecrawl" } }, async observation => {
        const result = await provider.search(query, usage, signal);
        observation.update({ output: { resultCount: result.length } });
        return result;
      });
    },
    scrape(hit, usage, signal) {
      return observeOperation("firecrawl.scrape", "tool", { metadata: { provider: "firecrawl" } }, async observation => {
        const result = await provider.scrape(hit, usage, signal);
        observation.update({ output: { hasEvidence: result !== null, excerptChars: result?.excerpt.length ?? 0 } });
        return result;
      });
    },
  };
}
