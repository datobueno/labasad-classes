import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { testDatabase } from "./postgres-fixture.js";
import { connectDatabase, type Store } from "../db/index.js";
import { documents, nomicPreparations, nomicIndexes } from "../db/schema.js";
import { makeNomicIndexStore } from "../services/nomic-index-store.js";
import { makeSemanticDocumentSearch } from "../services/semantic-document-search.js";
import { document, usage, limits } from "./research-fixtures.js";
import { buildResearchContext } from "../services/research-context.js";
let fixture: Awaited<ReturnType<typeof testDatabase>>, connection: ReturnType<typeof connectDatabase>, db: Store;
beforeEach(async () => { fixture = await testDatabase(); connection = connectDatabase(fixture.databaseUrl); db = connection.db; });
afterEach(async () => { await connection?.close(); await fixture?.close(); });
describe("persistent Nomic indexes in isolated PostgreSQL", () => {
  it("reuses both indexes across provider/connection restarts without changing document text", async () => {
    const d = document("Unsupervised learning discovers patterns without labelled examples.");
    await db.insert(documents).values(d);
    const m = { identity: "persistent-test", embed: vi.fn(async (input: string[]) => input.map(() => Float32Array.from([1, 0]))) };
    const context = buildResearchContext(d, { question: "busca extractos de esto", selectedText: "Unsupervised learning", allowWeb: false }, [], [], limits());
    await makeSemanticDocumentSearch(m, { store: makeNomicIndexStore(db) }).locate(d, context, usage(), new AbortController().signal);
    await connection.close(); connection = connectDatabase(fixture.databaseUrl); db = connection.db;
    await makeSemanticDocumentSearch(m, { store: makeNomicIndexStore(db) }).locate(d, context, usage(), new AbortController().signal);
    expect(m.embed).toHaveBeenCalledTimes(3);
    const [saved] = await db.select().from(nomicIndexes);
    expect(saved.snapshot.state).toBe("ready"); expect(saved.snapshot.lexical.postings.unsupervised).toHaveLength(1);
    expect((await db.select().from(documents))[0]).toEqual(d);
  });
  it("records a failed preparation and retries without publishing a partial index", async () => {
    const d = document("Unsupervised learning discovers patterns."); await db.insert(documents).values(d);
    const store = makeNomicIndexStore(db), m = { identity: "failed-test", embed: vi.fn(async (_input: string[]) => { throw Error("offline"); return [] as Float32Array[]; }) };
    await expect(makeSemanticDocumentSearch(m, { store }).prepare(d, d.id, new AbortController().signal)).rejects.toThrow("offline");
    expect((await db.select().from(nomicIndexes))[0].snapshot).toMatchObject({ state: "failed", vectors: [] });
    m.embed.mockImplementation(async input => input.map(() => Float32Array.from([1, 0])));
    await makeSemanticDocumentSearch(m, { store }).prepare(d, d.id, new AbortController().signal);
    expect((await db.select().from(nomicIndexes))[0].snapshot.state).toBe("ready");
  });
  it("isolates model versions and removes only derived records when their document is removed", async () => {
    const d = document("Unsupervised learning discovers patterns."); await db.insert(documents).values(d);
    const store = makeNomicIndexStore(db), embed = async (input: string[]) => input.map(() => Float32Array.from([1, 0]));
    for (const identity of ["model-a", "model-b"]) await makeSemanticDocumentSearch({ identity, embed }, { store }).prepare(d, d.id, new AbortController().signal);
    expect(await db.select().from(nomicIndexes)).toHaveLength(2);
    expect(await db.select().from(nomicPreparations)).toHaveLength(1);
    await db.delete(documents).where(eq(documents.id, d.id));
    expect(await db.select().from(nomicIndexes)).toHaveLength(0);
    expect(await db.select().from(nomicPreparations)).toHaveLength(0);
  });
});
