import { NodeSDK } from "@opentelemetry/sdk-node";
import { LangfuseSpanProcessor } from "@langfuse/otel";
import { startActiveObservation, type LangfuseObservationAttributes } from "@langfuse/tracing";
import { ApiError } from "../middleware/errors.js";

let enabled = false;

/** Only explicitly enabled live runs export telemetry. No request content is recorded. */
export function initializeObservability(env: NodeJS.ProcessEnv = process.env) {
  if (env.LANGFUSE_ENABLED !== "true" || env.RESEARCH_MODE !== "live") return;
  if (!env.LANGFUSE_PUBLIC_KEY || !env.LANGFUSE_SECRET_KEY || !env.LANGFUSE_BASE_URL) {
    console.warn("Langfuse disabled: configure LANGFUSE_PUBLIC_KEY, LANGFUSE_SECRET_KEY and LANGFUSE_BASE_URL.");
    return;
  }
  try {
    const sdk = new NodeSDK({
      // Avoid resource detectors collecting host details; export only our explicit spans.
      autoDetectResources: false,
      spanProcessors: [new LangfuseSpanProcessor({
        publicKey: env.LANGFUSE_PUBLIC_KEY,
        secretKey: env.LANGFUSE_SECRET_KEY,
        baseUrl: env.LANGFUSE_BASE_URL,
      })],
    });
    sdk.start();
    enabled = true;
    return { async shutdown() {
      enabled = false;
      try { await sdk.shutdown(); } catch { console.warn("Langfuse shutdown failed."); }
    } };
  } catch {
    console.warn("Langfuse initialization failed; research remains available.");
  }
}

type Observation = { update(attributes: LangfuseObservationAttributes): void };
const noop: Observation = { update() {} };

export async function observeOperation<T>(
  name: string,
  type: "span" | "generation" | "tool",
  attributes: LangfuseObservationAttributes,
  run: (observation: Observation) => Promise<T>,
): Promise<T> {
  if (!enabled) return run(noop);
  // Catch inside the callback: automatic exception recording could include document text.
  const callback = async (observation: Observation) => {
    const safe: Observation = { update(value) { try { observation.update(value); } catch { /* telemetry must not affect research */ } } };
    safe.update(attributes);
    try { return { ok: true as const, value: await run(safe) }; }
    catch (error) {
      safe.update({ level: "ERROR", statusMessage: error instanceof ApiError ? error.code : error instanceof Error && ["AbortError", "TimeoutError"].includes(error.name) ? error.name : "OPERATION_FAILED" });
      return { ok: false as const, error };
    }
  };
  const result = type === "generation"
    ? await startActiveObservation(name, callback, { asType: "generation" })
    : type === "tool"
      ? await startActiveObservation(name, callback, { asType: "tool" })
      : await startActiveObservation(name, callback);
  if (!result.ok) throw result.error;
  return result.value;
}
