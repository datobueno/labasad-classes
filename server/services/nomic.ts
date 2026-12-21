import { z } from "zod";
import { ApiError } from "../middleware/errors.js";
import type { Usage } from "../db/schema.js";
import { ModelQueue } from "./model-queue.js";
import { currentResearch } from "./research-progress.js";

export const nomicModel = "nomic-embed-text:v1.5";
export const nomicDimensions = 768;
export type EmbeddingModel = {
  identity: string;
  embed(input: string[], usage: Usage, signal: AbortSignal): Promise<Float32Array[]>;
};

/** Local embeddings are separate from chat: no credentials, redirects or cloud fallback. */
export function makeNomicModel(baseUrl = "http://127.0.0.1:11434", timeoutMs = 300000): EmbeddingModel {
  const url = new URL(baseUrl);
  if (url.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
    || url.username || url.password || url.pathname !== "/" || url.search || url.hash)
    throw Error("OLLAMA_BASE_URL must be an HTTP loopback origin");
  const endpoint = new URL("/api/embed", url);
  const queue = new ModelQueue(1);
  const envelope = z.object({
    embeddings: z.array(z.array(z.number().finite()).length(nomicDimensions)),
    prompt_eval_count: z.number().int().nonnegative(),
    load_duration: z.number().nonnegative().optional(),
  });
  return {
    identity: `${endpoint.origin}:${nomicModel}:${nomicDimensions}`,
    embed(input, usage, signal) {
      const progress = currentResearch();
      return queue.run(0, signal, async () => {
        const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
        try {
          const response = await fetch(endpoint, {
            method: "POST", redirect: "error", headers: { "Content-Type": "application/json" }, signal: requestSignal,
            body: JSON.stringify({ model: nomicModel, input, truncate: false, keep_alive: "5m" }),
          });
          if (!response.ok) {
            const detail = response.status === 400 ? await response.json().catch(() => null) : null;
            if (response.status === 400 && /context|length|too long|exceed/i.test(detail?.error ?? ""))
              throw new ApiError(422, "CONTEXT_LIMIT", "Un fragmento supera el contexto de Nomic; no se ha recortado el texto.");
            await response.body?.cancel().catch(() => {});
            throw new ApiError(502, "PROVIDER_ERROR", response.status === 404
              ? "Nomic no está instalado. Descarga nomic-embed-text:v1.5 en Ollama."
              : `Ollama rechazó los embeddings (HTTP ${response.status}).`);
          }
          const parsed = envelope.safeParse(await response.json().catch(() => null));
          if (!parsed.success || parsed.data.embeddings.length !== input.length)
            throw new ApiError(502, "PROVIDER_RESPONSE", "Ollama devolvió embeddings inválidos.");
          const vectors = parsed.data.embeddings.map(values => {
            const norm = Math.hypot(...values);
            if (!Number.isFinite(norm) || norm <= 0) throw new ApiError(502, "PROVIDER_RESPONSE", "Ollama devolvió un vector vacío.");
            return Float32Array.from(values, value => value / norm);
          });
          signal.throwIfAborted();
          usage.inputTokens += parsed.data.prompt_eval_count;
          progress?.modelTiming({ loadMs: parsed.data.load_duration === undefined ? undefined : parsed.data.load_duration / 1e6 });
          return vectors;
        } catch (error) {
          signal.throwIfAborted();
          if (error instanceof ApiError) throw error;
          throw new ApiError(504, "PROVIDER_TIMEOUT", "Ollama no está disponible o ha superado el tiempo de espera al buscar con Nomic.");
        }
      });
    },
  };
}
