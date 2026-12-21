import { spawn } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ApiError } from "../middleware/errors.js";
import { digest, type PassageKind } from "./nomic-preparation.js";
import type { LayoutHint } from "./nomic-layout.js";
export type DoclingResult = { status: string; elapsedMs: number; document: {
  texts: { self_ref: string; label: string; prov: { page_no: number; bbox: { l: number; t: number; r: number; b: number; coord_origin: string } }[] }[];
  pages: Record<string, { size: { width: number; height: number } }>;
} };
/** Docling supplies structure; only PDF.js ranges that match the canonical text supply citations. */
export function mapDoclingLayout(hints: LayoutHint[], result: DoclingResult): LayoutHint[] {
  if (result.status !== "success") throw new ApiError(422, "DOCLING_INCOMPLETE", "Docling no terminó la preparación del documento.");
  const blocks = result.document.texts.flatMap((item, order) => item.prov.map(prov => {
    const height = result.document.pages[String(prov.page_no)]?.size.height;
    if (!height) throw new ApiError(422, "DOCLING_MAPPING", "Falta la geometría de página de Docling.");
    const box = prov.bbox, top = box.coord_origin === "BOTTOMLEFT" ? height - box.t : box.t;
    const bottom = box.coord_origin === "BOTTOMLEFT" ? height - box.b : box.b;
    const kind: PassageKind = ["page_header", "page_footer"].includes(item.label) ? "layout"
      : item.label === "section_header" ? "heading"
      : ["reference", "bibliography"].includes(item.label) ? "bibliography" : item.label === "footnote" ? "note" : "body";
    return { id: item.self_ref, order, page: prov.page_no, left: box.l, right: box.r, top: Math.min(top, bottom), bottom: Math.max(top, bottom), kind };
  }));
  return hints.map(hint => {
    if (hint.x === undefined || hint.y === undefined || !hint.width || !hint.height) return hint;
    const x = hint.x + hint.width / 2, y = hint.y + hint.height / 2;
    const matches = blocks.filter(block => block.page === hint.page && x >= block.left - 1 && x <= block.right + 1 && y >= block.top - 2 && y <= block.bottom + 2)
      .sort((a, b) => (a.right - a.left) * (a.bottom - a.top) - (b.right - b.left) * (b.bottom - b.top));
    const block = matches[0];
    return block ? { ...hint, blockId: block.id, blockOrder: block.order, kind: block.kind } : { ...hint, kind: "ambiguous" as const };
  });
}
export function makeDoclingLayout(python: string, artifactsDirectory: string) {
  const artifacts = resolve(artifactsDirectory);
  if (!statSync(artifacts).isDirectory()) throw Error("Local Docling artifacts directory required");
  const worker = fileURLToPath(new URL("./nomic-docling.py", import.meta.url));
  const modelFiles: [string, number, number][] = [];
  const scan = (directory: string) => {
    for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name.startsWith(".")) continue; // Runtime cache writes are not model revisions.
      const path = resolve(directory, entry.name);
      if (entry.isDirectory()) scan(path);
      else { const info = statSync(path); modelFiles.push([path, info.size, info.mtimeMs]); }
    }
  };
  scan(artifacts);
  return {
    identity: `docling:${digest({ worker: readFileSync(worker, "utf8"), artifacts, modelFiles,
      requirements: readFileSync(new URL("../requirements-nomic-layout.txt", import.meta.url), "utf8") })}`,
    read(pdf: string, signal: AbortSignal): Promise<DoclingResult> {
      return new Promise((accept, reject) => {
        const deadline = AbortSignal.any([signal, AbortSignal.timeout(330000)]);
        const child = spawn(python, ["-B", worker, "--artifacts", artifacts, "--pdf", pdf], { signal: deadline, stdio: ["ignore", "pipe", "pipe"],
          env: { ...process.env, HF_HUB_OFFLINE: "1", TRANSFORMERS_OFFLINE: "1", HF_HUB_DISABLE_TELEMETRY: "1", XDG_CACHE_HOME: artifacts, HF_HOME: artifacts } });
        let output = "";
        child.stdout.setEncoding("utf8"); child.stdout.on("data", value => { output += value; if (output.length > 32 * 1024 * 1024) child.kill(); });
        child.stderr.resume();
        child.on("error", () => reject(new ApiError(503, "DOCLING_UNAVAILABLE", "No se pudo ejecutar Docling local.")));
        child.on("close", code => {
          if (deadline.aborted) { reject(signal.aborted ? signal.reason : new ApiError(504, "DOCLING_TIMEOUT", "Docling superó el tiempo de preparación.")); return; }
          try { if (code !== 0) throw Error(); accept(JSON.parse(output)); }
          catch { reject(new ApiError(503, "DOCLING_UNAVAILABLE", "Docling no está preparado o devolvió un resultado inválido.")); }
        });
      });
    },
  };
}
