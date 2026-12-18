import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { ApiError } from "../middleware/errors.js";

export type PromptName = "query-generation" | "response-synthesis" | "document-query" | "document-extraction";
export async function loadPrompt(name: PromptName) {
  try {
    // Resolve from this module, independently of the server's working directory.
    const text = (await readFile(new URL(`../prompts/${name}.md`, import.meta.url), "utf8")).trim();
    if (!text || !/prompt-version: \d+/.test(text)) throw Error("Missing prompt version");
    return { text, version: createHash("sha256").update(text).digest("hex").slice(0, 12) };
  } catch {
    throw new ApiError(503, "PROMPT_UNAVAILABLE", `Research prompt unavailable: ${name}`);
  }
}
