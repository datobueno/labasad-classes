import { currentResearch } from "./research-progress.js";
import { z } from "zod";
import { ApiError } from "../middleware/errors.js";
import type { Usage } from "../db/schema.js";
import type { ResearchLimits } from "./research-limits.js";
import { readModelLines, type ContentSink } from "./model-stream.js";
import { ModelQueue } from "./model-queue.js";

export const ollamaModel = "gpt-oss:20b";
export const ollamaContextTokens = 8192;
const envelope = z.object({
  done: z.literal(true), done_reason: z.string().optional(),
  message: z.object({ content: z.string() }),
  load_duration: z.number().nonnegative().optional(), prompt_eval_duration: z.number().nonnegative().optional(), eval_duration: z.number().nonnegative().optional(),
  prompt_eval_count: z.number().int().nonnegative(), eval_count: z.number().int().nonnegative(),
});

/** Local inference only. Keep the same prompts, content and output budget as Groq. */
export function makeOllamaModel(baseUrl = "http://127.0.0.1:11434") {
  const url = new URL(baseUrl);
  if (url.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
    || url.username || url.password || url.pathname !== "/" || url.search || url.hash)
    throw new Error("OLLAMA_BASE_URL must be an HTTP loopback origin");
  const endpoint = new URL("/api/chat", url);
  const queue = new ModelQueue(1);
  return async (system: string, content: string, usage: Usage, signal: AbortSignal, limits: ResearchLimits, format?: Record<string, unknown>, onContent?: ContentSink) => {
    signal.throwIfAborted();
    // UTF-8 bytes conservatively bound input tokens, as in the Groq adapter.
    // Keep the existing input ceiling; Ollama tokenizes and checks the actual local window.
    const inputBudget = Buffer.byteLength(system + content, "utf8") + 128;
    if (inputBudget > limits.maxInputTokens)
      throw new ApiError(422, "CONTEXT_LIMIT", "El contexto supera el límite configurado; reduce la selección o el contexto antes de reintentar.");
    return queue.run(inputBudget + limits.maxOutputTokens, signal, async () => {
      const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(limits.providerTimeoutMs)]);
      let response: Response;
      try {
        response = await fetch(endpoint.href, {
          method: "POST", redirect: "error", headers: { "Content-Type": "application/json" }, signal: requestSignal,
          body: JSON.stringify({ model: ollamaModel, stream: !!onContent, format: format ?? "json", think: "low", keep_alive: "2m", truncate: false, shift: false,
            messages: [{ role: "system", content: system }, { role: "user", content }],
            options: { temperature: 0.2, num_ctx: ollamaContextTokens, num_predict: limits.maxOutputTokens } }),
        });
      } catch {
        signal.throwIfAborted();
        throw new ApiError(504, "PROVIDER_TIMEOUT", "Ollama no está disponible o ha superado el tiempo de espera.");
      }
      try {
        if (!response.ok) {
          if (response.status === 400) {
            const detail = await response.json().catch(() => null);
            if (typeof detail?.error === "string" && /(?:context|prompt).*(?:length|long|limit)|(?:exceed|larger).*(?:context|prompt)/i.test(detail.error))
              throw new ApiError(422, "CONTEXT_LIMIT", "La petición completa supera el contexto local de Ollama (8192 tokens). Reduce la selección o el contexto; no se ha recortado el texto.");
          }
          if (!response.bodyUsed) await response.body?.cancel();
          throw new ApiError(response.status === 429 ? 429 : 502, response.status === 429 ? "PROVIDER_QUOTA" : "PROVIDER_ERROR",
            `Ollama rechazó la petición (HTTP ${response.status}). Comprueba que GPT-OSS está descargado y que hay memoria suficiente.`);
        }
        let payload: unknown;
        if (onContent) {
          let content = "", terminal: unknown;
          await readModelLines(response, requestSignal, async line => {
            if (!line.trim()) return;
            const frame = JSON.parse(line);
            if (terminal || frame.error || typeof frame.done !== "boolean")
              throw new ApiError(502, "PROVIDER_RESPONSE", "Invalid Ollama stream");
            const chunk = frame.message?.content;
            if (typeof chunk !== "string") throw new ApiError(502, "PROVIDER_RESPONSE", "Invalid Ollama content");
            content += chunk;
            await onContent(chunk);
            if (frame.done) terminal = { ...frame, message: { content } };
          });
          payload = terminal;
        } else payload = await response.json();
        const parsed = envelope.safeParse(payload);
        if (!parsed.success) throw new ApiError(502, "PROVIDER_RESPONSE", "Invalid Ollama response");
        const data = parsed.data;
        currentResearch()?.modelTiming({
          loadMs: data.load_duration === undefined ? undefined : data.load_duration / 1e6,
          promptEvalMs: data.prompt_eval_duration === undefined ? undefined : data.prompt_eval_duration / 1e6,
          generationMs: data.eval_duration === undefined ? undefined : data.eval_duration / 1e6,
        });
        usage.inputTokens += data.prompt_eval_count;
        usage.outputTokens += data.eval_count;
        if (data.done_reason === "length") throw new ApiError(502, "MODEL_OUTPUT_LIMIT", "Model output exceeded its token limit");
        try { return JSON.parse(data.message.content); }
        catch { throw new ApiError(502, "INVALID_MODEL_OUTPUT", "Model did not return valid JSON"); }
      } catch (error) {
        signal.throwIfAborted();
        if (requestSignal.aborted) throw new ApiError(504, "PROVIDER_TIMEOUT", "Ollama ha superado el tiempo de espera.");
        if (error instanceof ApiError) throw error;
        throw new ApiError(502, "PROVIDER_RESPONSE", "Invalid Ollama response");
      }
    });
  };
}
