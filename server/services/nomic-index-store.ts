import { readFile } from "node:fs/promises";
import { storage } from "./storage.js";
import { nomicLayout, type LayoutHint } from "./nomic-layout.js";
import { mapDoclingLayout, type makeDoclingLayout } from "./nomic-docling.js";
import type { SearchDocument } from "./document-search.js";
import { and, desc, eq, sql } from "drizzle-orm";
import type { Store } from "../db/index.js";
import { documents, nomicPreparations, nomicIndexes, research, researchProgress, messages, conversations } from "../db/schema.js";
import type { PreparedChunk } from "./nomic-preparation.js";
import type { LexicalIndex } from "./nomic-lexical.js";
import type { DocumentPassage } from "./research-progress.js";
import { ApiError } from "../middleware/errors.js";
export type IndexSnapshot = { chunks: PreparedChunk[]; lexical: LexicalIndex; vectors: number[][]; state: "preparing" | "prepared" | "indexing" | "ready" | "failed"; error?: string };
export type NomicIndexStore = {
  layoutIdentity?: string;
  layout?(documentId: string, document: SearchDocument, signal: AbortSignal): Promise<LayoutHint[]>;
  loadPreparation?(key: string): Promise<PreparedChunk[] | undefined>;
  savePreparation?(key: string, documentId: string, chunks: PreparedChunk[]): Promise<void>;
  load(key: string): Promise<IndexSnapshot | undefined>;
  save(key: string, documentId: string, model: string, snapshot: IndexSnapshot): Promise<void>;
  previous(documentId: string, fingerprint: string): Promise<DocumentPassage[]>;
};
export function makeNomicIndexStore(db: Store, dataDir?: string, docling?: ReturnType<typeof makeDoclingLayout>): NomicIndexStore {
  async function checked<T>(run: () => Promise<T>): Promise<T> {
    try { return await run(); }
    catch (error) {
      if ((error as { cause?: { code?: string }; code?: string }).cause?.code === "42P01" || (error as { code?: string }).code === "42P01")
        throw new ApiError(503, "NOMIC_MIGRATION_REQUIRED", "Falta la migración 0006_nomic_indexes.sql. La búsqueda local no puede guardar sus índices.");
      throw error;
    }
  }
  return {
    layoutIdentity: docling?.identity ?? "canonical-text-only",
    async layout(documentId, document, signal) {
      if (!dataDir) return [];
      const [row] = await db.select({ filePath: documents.filePath, mimeType: documents.mimeType }).from(documents).where(eq(documents.id, documentId)).limit(1);
      if (!row || row.mimeType !== "application/pdf") return [];
      // Missing or incompatible layout never changes the canonical text.
      if (!docling) return [];
      const file = storage(dataDir).path(row.filePath);
      const hints = await nomicLayout(document, await readFile(file, { signal }), signal);
      signal.throwIfAborted();
      if (!hints.length) throw new ApiError(409, "DOCLING_MAPPING", "El diseño PDF no coincide con el texto guardado; no se ha sustituido el texto original.");
      return mapDoclingLayout(hints, await docling.read(file, signal));
    },
    loadPreparation: key => checked(async () => (await db.select().from(nomicPreparations).where(eq(nomicPreparations.key, key)).limit(1))[0]?.chunks),
    savePreparation: (key, documentId, chunks) => checked(async () => {
      await db.insert(nomicPreparations).values({ key, documentId, chunks, updatedAt: new Date().toISOString() }).onConflictDoNothing();
    }),
    load: key => checked(async () => (await db.select().from(nomicIndexes).where(eq(nomicIndexes.key, key)).limit(1))[0]?.snapshot),
    save: (key, documentId, model, snapshot) => checked(async () => {
      await db.insert(nomicIndexes).values({ key, documentId, model, snapshot, updatedAt: new Date().toISOString() })
        .onConflictDoUpdate({ target: nomicIndexes.key, set: { snapshot, updatedAt: new Date().toISOString() },
          setWhere: sql`${nomicIndexes.snapshot}->>'state' <> 'ready' OR ${snapshot.state} = 'ready'` });
    }),
    previous: (documentId, fingerprint) => checked(async () => {
      const rows = await db.select({ snapshot: researchProgress.snapshot }).from(researchProgress)
        .innerJoin(research, eq(research.id, researchProgress.researchId)).innerJoin(messages, eq(messages.id, research.messageId))
        .innerJoin(conversations, eq(conversations.id, messages.conversationId))
        .where(and(eq(conversations.documentId, documentId), eq(research.status, "completed"),
          sql`left(${researchProgress.snapshot}->'documentReview'->>'key', ${fingerprint.length + 7}) = ${`nomic:${fingerprint}:`}`))
        .orderBy(desc(research.updatedAt)).limit(20);
      return rows.flatMap(row => row.snapshot.documentReview?.passages ?? []);
    }),
  };
}
