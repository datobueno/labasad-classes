import { testDatabase } from "./postgres-fixture.js";
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import request from "supertest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Server } from "node:http";
import { createApp } from "../app.js";
import { research } from "../db/schema.js";
import { fakeProvider, sentenceSelection } from "./research-fixtures.js";
import { ApiError } from "../middleware/errors.js";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { messages, researchProgress, documents } from "../db/schema.js";
import { initialProgress } from "../services/research-progress.js";
import { progressRow, reconcileResearch } from "../services/research-progress-store.js";
import { researchLimits } from "../services/research-limits.js";
import { makeSemanticDocumentSearch } from "../services/semantic-document-search.js";
describe("contextual research API with simulated providers", () => {
    let database: Awaited<ReturnType<typeof testDatabase>>;
    let dir: string, app: Awaited<ReturnType<typeof createApp>>, p: ReturnType<typeof fakeProvider>, server: Server | undefined;
    beforeEach(async () => { database = await testDatabase();
        dir = mkdtempSync(join(tmpdir(), "research-api-"));
        p = fakeProvider();
        app = (await createApp({ databaseUrl: database.databaseUrl, dataDir: dir, origin: "http://localhost:5173", mode: "live", provider: p }));
    });
    afterEach(async () => {
        if (server) {
            server.closeAllConnections();
            await new Promise<void>(resolve => server!.close(() => resolve()));
            server = undefined;
        }
        (await app.close());
        rmSync(dir, { recursive: true, force: true });
        vi.unstubAllEnvs(); await database.close();
    });
    const client = () => request(app.app);
    const local = (r: request.Test) => r.set("X-Local-Client", "labasad");
    const upload = async (text = "Solar energy and battery storage.") => (await local(client().post("/api/documents")).attach("file", Buffer.from(text), "energy.txt").expect(201)).body;
    const ask = (documentId: string, extra = {}) => local(client().post("/api/research")).send({ documentId, question: "Compare this with external evidence", allowExternal: true, allowWeb: true, ...extra });
    it("starts local Nomic without consent and persists the existing answer, cards and history contracts", async () => {
        const embed = vi.fn(async (input: string[], consumption: { inputTokens: number }) => {
            consumption.inputTokens += input.length * 5;
            return input.map(() => Float32Array.from([1, 0]));
        });
        p.documentSearch = makeSemanticDocumentSearch({ identity: "nomic-test", embed });
        await client().get("/api/health").expect(200).expect(res => {
            expect(res.body).toMatchObject({ mode: "live", localDocumentSearch: true });
            expect(res.headers["cache-control"]).toBe("no-store");
        });
        const d = await upload("Los empleados deciden cómo organizar su trabajo.");
        const result = (await ask(d.id, { question: "Encuentra extractos sobre autonomía", selectedText: "Los empleados", allowExternal: false, allowWeb: false }).expect(200)).body;
        expect(result).toMatchObject({ status: "completed", mode: "live", queries: [], websources: [],
            usage: { inputTokens: 10, outputTokens: 0, searchCalls: 0, scrapeCalls: 0 } });
        expect(result.answer).toContain("«Los empleados deciden cómo organizar su trabajo.»");
        expect(p.json).not.toHaveBeenCalled(); expect(p.search).not.toHaveBeenCalled(); expect(p.scrape).not.toHaveBeenCalled();
        const history = (await client().get(`/api/conversations/${result.conversationId}/messages`).expect(200)).body;
        expect(history.map((m: { role: string }) => m.role)).toEqual(["user", "assistant"]);
        expect(history[1].content).toBe(result.answer);
        const review = (await client().get(`/api/conversations/${result.conversationId}/research`).expect(200)).body[0];
        expect(review).toMatchObject({ status: "completed", progress: { phase: "completed", documentReview: {
            request: { question: "Encuentra extractos sobre autonomía", selectedText: "Los empleados", highlightIds: [] },
            passages: [{ startOffset: 0, endOffset: "Los empleados deciden cómo organizar su trabajo.".length, parts: [{ page: 1, startOffset: 0, text: "Los empleados deciden cómo organizar su trabajo." }] }],
        } } });
        // A follow-up still embeds its query, reusing only this document's index.
        await ask(d.id, { conversationId: result.conversationId, question: "Encuentra extractos sobre decisiones", allowExternal: false, allowWeb: false }).expect(200);
        expect(embed).toHaveBeenCalledTimes(3);
        const updated = (await client().get(`/api/conversations/${result.conversationId}/research`).expect(200)).body;
        expect(updated.find((row: { id: string }) => row.id !== review.id).progress.documentReview.request.selectedText).toBe("");
        // A new application/DB connection must recover the original selection, not the follow-up's.
        const reopened = await createApp({ databaseUrl: database.databaseUrl, dataDir: dir, origin: "http://localhost:5173", mode: "live", provider: p });
        try {
            const restored = (await request(reopened.app).get(`/api/research/${review.id}`).expect(200)).body;
            expect(restored.progress.documentReview.request).toEqual({ question: "Encuentra extractos sobre autonomía", selectedText: "Los empleados", highlightIds: [] });
        } finally { await reopened.close(); }
    });

    it("exposes committed local cards through progress while embeddings and the original POST are still pending", async () => {
        let unblock!: () => void, entered!: () => void;
        const gate = new Promise<void>(resolve => { unblock = resolve; });
        const indexing = new Promise<void>(resolve => { entered = resolve; });
        p.documentSearch = makeSemanticDocumentSearch({ identity: "progressive-api", async embed(input) {
            if (input[0].startsWith("search_document:")) { entered(); await gate; }
            return input.map(() => Float32Array.from([1, 0]));
        } });
        const d = await upload("La autonomía permite decidir.\n\nLa autonomía incluye organizar las tareas.");
        const conversation = (await local(client().post(`/api/documents/${d.id}/conversations`)).send({}).expect(201)).body;
        let finished = false;
        const result = ask(d.id, { conversationId: conversation.id, question: "Encuentra extractos sobre autonomía", allowExternal: false, allowWeb: false })
            .then(response => { finished = true; return response; });
        try {
            await indexing;
            const [running] = (await client().get(`/api/conversations/${conversation.id}/research`).expect(200)).body;
            expect(finished).toBe(false);
            expect(running.status).toBe("pending");
            expect(running.progress.documentReview.passages).toHaveLength(2);
            expect(running.progress.documentReview.passages[0].excerpt).toBe("La autonomía permite decidir.");
            expect(p.json).not.toHaveBeenCalled(); expect(p.search).not.toHaveBeenCalled();
            unblock(); expect((await result).status).toBe(200);
        } finally { unblock(); await result; }
    });

    it("saves the selected context with the question before even an oversized Nomic query fails", async () => {
        const embed = vi.fn(async (input: string[]) => input.map(() => Float32Array.from([1, 0])));
        p.documentSearch = makeSemanticDocumentSearch({ identity: "nomic-test", embed });
        const selectedText = "contexto ".repeat(300);
        const d = await upload(selectedText);
        await ask(d.id, { question: "busca extractos de esto", selectedText, allowExternal: false, allowWeb: false }).expect(422);
        expect(embed).not.toHaveBeenCalled();
        const [saved] = await app.db.select().from(researchProgress);
        expect(saved.snapshot.documentReview?.request).toEqual({ question: "busca extractos de esto", selectedText, highlightIds: [] });
        expect((await app.db.select().from(research))[0]).toMatchObject({ status: "failed", error: "CONTEXT_LIMIT" });
    });

    it("exempts explicit local lookups with web checked, but still requires consent for the actual external route", async () => {
        const embed = vi.fn(async (input: string[]) => input.map(() => Float32Array.from([1, 0])));
        p.documentSearch = makeSemanticDocumentSearch({ identity: "nomic-test", embed });
        const d = await upload();
        await ask(d.id, { question: "Encuentra extractos sobre energía", allowExternal: false, allowWeb: true }).expect(200);
        expect(p.json).not.toHaveBeenCalled(); expect(p.search).not.toHaveBeenCalled();
        await ask(d.id, { allowExternal: false, allowWeb: true }).expect(403);
        expect(embed).toHaveBeenCalledTimes(2);
        await ask(d.id, { allowExternal: true, allowWeb: true }).expect(200);
        expect(p.json).toHaveBeenCalledTimes(2); expect(p.search).toHaveBeenCalledTimes(1);
    });

    it("keeps document validation before Nomic and records local failures without cloud calls", async () => {
        const embed = vi.fn(async () => { throw new ApiError(504, "PROVIDER_TIMEOUT", "Ollama no disponible"); });
        p.documentSearch = makeSemanticDocumentSearch({ identity: "nomic-test", embed });
        const d = await upload();
        await ask(d.id, { allowExternal: false, allowWeb: false, selectedText: "text from another document" }).expect(400);
        expect(embed).not.toHaveBeenCalled();
        const response = await ask(d.id, { allowExternal: false, allowWeb: false }).expect(504);
        expect(response.body.error.code).toBe("PROVIDER_TIMEOUT");
        expect(p.json).not.toHaveBeenCalled(); expect(p.search).not.toHaveBeenCalled();
        expect((await app.db.select().from(research))[0]).toMatchObject({ status: "failed", error: "PROVIDER_TIMEOUT" });
    });

    it("uses local deadlines and saves literal document extracts with one model call", async () => {
        p.limits = researchLimits({}, "ollama");
        const d = await upload();
        const result = (await ask(d.id, { selectedText: "Solar", allowWeb: false }).expect(200)).body;
        expect(result).toMatchObject({ status: "completed", mode: "live", websources: [], queries: [] });
        expect(p.json).toHaveBeenCalledTimes(1);
        expect(result.answer).toContain("«Solar energy and battery storage.»");
        expect(p.search).not.toHaveBeenCalled();
        const history = (await client().get(`/api/conversations/${result.conversationId}/messages`).expect(200)).body;
        expect(history.find((m: { role: string }) => m.role === "assistant").content).toBe(result.answer);
        const [row] = await app.db.select().from(researchProgress);
        expect(Date.parse(row.snapshot.deadlineAt) - Date.parse(row.snapshot.startedAt)).toBe(660000);
    });
    it("exposes persisted block progress while the original request is running, then a terminal snapshot", async () => {
        const text = Array.from({ length: 3 }, (_, index) => `Passage ${index}: ` + "context ".repeat(250) + ".").join("\n\n");
        const d = await upload(text);
        const c = (await local(client().post(`/api/documents/${d.id}/conversations`)).expect(201)).body;
        const releases: (() => void)[] = [];
        p.json.mockImplementation(async (_prompt, _data, _usage, signal) => {
            await new Promise<void>((resolve, reject) => {
                releases.push(resolve);
                signal.addEventListener("abort", () => reject(signal.reason), { once: true });
            });
            return { extracts: [] };
        });
        const pending = ask(d.id, { conversationId: c.id, question: "busca referencias a esto en el doc" }).then(response => response);
        await vi.waitFor(() => expect(releases).toHaveLength(2));
        const poll = () => client().get(`/api/conversations/${c.id}/research`).expect(200);
        await vi.waitFor(async () => {
            const result = await poll();
            expect(result.headers["cache-control"]).toBe("no-store");
            expect(result.body[0]).toMatchObject({ status: "pending", conversationId: c.id,
                progress: { phase: "reviewing", totalBatches: 3, completedBatches: 0, totalPassages: 3 },
                health: { liveness: "alive" } });
        });
        releases[1]();
        await vi.waitFor(() => expect(releases).toHaveLength(3));
        await vi.waitFor(async () => expect((await poll()).body[0].progress.completedBatches).toBe(1));
        // A second app instance/restart must not reclaim a fresh lease.
        const other = await createApp({ databaseUrl: database.databaseUrl, dataDir: dir, origin: "http://localhost:5173", mode: "live", provider: p });
        try { expect((await request(other.app).get(`/api/conversations/${c.id}/research`).expect(200)).body[0].status).toBe("pending"); }
        finally { await other.close(); }
        releases[0](); releases[2]();
        expect((await pending).status).toBe(200);
        const row = (await poll()).body[0];
        expect(row).toMatchObject({ status: "completed", progress: { phase: "completed", completedBatches: 3, reviewedPassages: 3 }, health: { liveness: "finished" } });
        expect((await client().get(`/api/research/${row.id}`).expect(200)).body.progress).toEqual(row.progress);
        // Polling must not consume the six-per-minute investigation creation quota.
        for (let index = 0; index < 7; index++) await client().get(`/api/research/${row.id}`).expect(200);
        await client().get(`/api/research/${randomUUID()}`).expect(404);
        await client().get("/api/research/not-a-uuid").expect(400);
    });

    it("persists and exposes a literal card before the model finishes, then reuses only the complete review", async () => {
        const d = await upload("Primera cita literal.\n\nSegunda cita literal.");
        const c = (await local(client().post(`/api/documents/${d.id}/conversations`)).expect(201)).body;
        let release!: () => void;
        p.json.mockImplementation(async (_prompt, _data, _usage, _signal, _format, onContent) => {
            await onContent('{"extracts":[{"groupId":1,"groupSize":1,"relation":"direct","role":"explanation","needsBefore":false,"needsAfter":false,"startSentenceId":1,"endSentenceId":1},');
            await new Promise<void>(resolve => { release = resolve; });
            await onContent('{"groupId":2,"groupSize":1,"relation":"direct","role":"explanation","needsBefore":false,"needsAfter":false,"startSentenceId":2,"endSentenceId":2}]}');
            return { extracts: [{ ...sentenceSelection(1, 1 )}, { ...sentenceSelection(2, 2 )}] };
        });
        const pending = ask(d.id, { conversationId: c.id, allowWeb: false }).then(response => response);
        const poll = () => client().get(`/api/conversations/${c.id}/research`).expect(200);
        await vi.waitFor(async () => {
            const row = (await poll()).body[0];
            expect(row).toMatchObject({ status: "pending", progress: { completedBatches: 0,
                documentReview: { passages: [{ excerpt: "Primera cita literal.", startOffset: 0, endOffset: "Primera cita literal.".length }] } } });
        });
        const card = (await poll()).body[0].progress.documentReview.passages[0];
        release();
        expect((await pending).status).toBe(200);
        const complete = (await poll()).body[0];
        expect(complete.progress.documentReview.passages).toHaveLength(2);
        expect(complete.progress.documentReview.metrics).toMatchObject({ firstCardMs: expect.any(Number), totalMs: expect.any(Number) });
        // A new conversation still reuses exactly the same document/question/selection/model/prompt key.
        const reused = await ask(d.id, { allowWeb: false }).expect(200);
        expect(p.json).toHaveBeenCalledTimes(1);
        const cached = (await client().get(`/api/conversations/${reused.body.conversationId}/research`).expect(200)).body[0];
        expect(cached.progress.documentReview.cacheHit).toBe(true);
        expect(cached.progress.documentReview.passages[0]).toEqual(card);
        p.json.mockResolvedValue({ extracts: [] });
        await ask(d.id, { question: "Different question", allowWeb: false }).expect(200);
        expect(p.json).toHaveBeenCalledTimes(2);
        await ask(d.id, { question: "Different question", allowWeb: false }).expect(200);
        expect(p.json).toHaveBeenCalledTimes(2); // Empty complete reviews are also reusable.
        await ask(d.id, { selectedText: "Primera", allowWeb: false }).expect(200);
        expect(p.json).toHaveBeenCalledTimes(3);
        p.modelIdentity = "different-model";
        await ask(d.id, { allowWeb: false }).expect(200);
        expect(p.json).toHaveBeenCalledTimes(4);
    });

    it.each(["malformed", "failure"])("keeps validated cards after %s and never caches that review", async mode => {
        const d = await upload("Primera cita literal.");
        const c = (await local(client().post(`/api/documents/${d.id}/conversations`)).expect(201)).body;
        p.json.mockImplementationOnce(async (_prompt, _data, _usage, _signal, _format, onContent) => {
            await onContent('{"extracts":[{"groupId":1,"groupSize":1,"relation":"direct","role":"explanation","needsBefore":false,"needsAfter":false,"startSentenceId":1,"endSentenceId":1}]}');
            if (mode === "failure") throw new ApiError(502, "PROVIDER_ERROR", "Failed after a card");
            return { extracts: [{ ...sentenceSelection(1, 1 )}], unexpected: true };
        });
        await ask(d.id, { conversationId: c.id, allowWeb: false }).expect(502);
        const row = (await client().get(`/api/conversations/${c.id}/research`).expect(200)).body[0];
        expect(row.status).toBe("failed");
        expect(row.progress.documentReview.passages[0].excerpt).toBe("Primera cita literal.");
        await ask(d.id, { allowWeb: false }).expect(200);
        expect(p.json).toHaveBeenCalledTimes(2);
    });

    it("reclaims expired, interrupted and legacy orphan jobs on startup while preserving fresh leases", async () => {
        const d = await upload();
        const c = (await local(client().post(`/api/documents/${d.id}/conversations`)).expect(201)).body;
        const timestamp = new Date().toISOString();
        async function seed(ageMs: number, timeoutMs?: number) {
            const id = randomUUID(), messageId = randomUUID(), createdAt = new Date(Date.now() - ageMs).toISOString();
            await app.db.insert(messages).values({ id: messageId, conversationId: c.id, role: "user", content: "Lookup", createdAt });
            await app.db.insert(research).values({ id, messageId, status: "pending", queries: [], usage: { inputTokens: 0, outputTokens: 0, searchCalls: 0, scrapeCalls: 0 }, createdAt, updatedAt: createdAt });
            if (timeoutMs !== undefined) await app.db.insert(researchProgress).values(progressRow(id, initialProgress(timeoutMs, Date.parse(createdAt))));
            return id;
        }
        const expired = await seed(60000, 1000), interrupted = await seed(60000, 150000);
        const orphan = await seed(301000), healthy = await seed(0, 150000), legacyFresh = await seed(0);
        await app.close();
        app = await createApp({ databaseUrl: database.databaseUrl, dataDir: dir, origin: "http://localhost:5173", mode: "live", provider: p });
        const rows = (await client().get(`/api/conversations/${c.id}/research`).expect(200)).body;
        const row = (id: string) => rows.find((item: { id: string }) => item.id === id);
        expect(row(expired)).toMatchObject({ status: "failed", error: "RESEARCH_TIMEOUT", progress: { phase: "failed" } });
        for (const id of [interrupted, orphan]) expect(row(id)).toMatchObject({ status: "failed", error: "RESEARCH_INTERRUPTED", progress: { phase: "interrupted" } });
        expect(row(healthy)).toMatchObject({ status: "pending", health: { liveness: "alive" } });
        expect(row(legacyFresh)).toMatchObject({ status: "pending", progress: null, health: { liveness: "unknown" } });
        await reconcileResearch(app.db);
        expect((await app.db.select().from(research).where(eq(research.id, expired)))[0].updatedAt >= timestamp).toBe(true);
    });

    it("does not let late work overwrite a reclaimed investigation or persist an answer", async () => {
        const d = await upload();
        const c = (await local(client().post(`/api/documents/${d.id}/conversations`)).expect(201)).body;
        let release!: () => void;
        p.json.mockImplementationOnce(async () => {
            await new Promise<void>(resolve => { release = resolve; });
            return { extracts: [{ ...sentenceSelection(1, 1 )}] };
        });
        const pending = ask(d.id, { conversationId: c.id, allowWeb: false }).then(response => response);
        await vi.waitFor(() => expect(release).toBeTypeOf("function"));
        const [row] = await app.db.select().from(research);
        await app.db.update(researchProgress).set({ heartbeatAt: new Date(Date.now() - 60000).toISOString() }).where(eq(researchProgress.researchId, row.id));
        await reconcileResearch(app.db);
        release();
        expect((await pending).status).toBe(409);
        expect((await app.db.select().from(research))[0]).toMatchObject({ status: "failed", error: "RESEARCH_INTERRUPTED", answerMessageId: null });
        expect((await client().get(`/api/conversations/${c.id}/messages`).expect(200)).body).toHaveLength(1);
        expect((await client().get(`/api/research/${row.id}`).expect(200)).body.progress.phase).toBe("interrupted");
    });
    it("locates exact document quotes without selection or web, and persists the answer", async () => {
        const text = "Introducción.\n\nLa memoria depende del contexto.";
        const d = await upload(text);
        const question = "¿En qué partes habla de memoria en este documento?";
        await ask(d.id, { question, allowExternal: false, allowWeb: false }).expect(403);
        expect(p.json).not.toHaveBeenCalled();
        p.json.mockResolvedValueOnce({ extracts: [{ ...sentenceSelection(2, 2 )}] });
        const result = (await ask(d.id, { question, allowWeb: false }).expect(200)).body;
        expect(result).toMatchObject({ status: "completed", queries: [], websources: [], usage: { searchCalls: 0, scrapeCalls: 0 } });
        expect(result.answer).toContain("«La memoria depende del contexto.»");
        expect(result.answer).toContain("párrafo 2");
        const history = (await client().get(`/api/conversations/${result.conversationId}/messages`).expect(200)).body;
        expect(history.find((m: {
            role: string;
        }) => m.role === "assistant").content).toBe(result.answer);
        expect(p.search).not.toHaveBeenCalled();
    });
    it("persists only the literal sentence range selected inside a longer paragraph", async () => {
        const relevant = "Unsupervised learning discovers patterns. It needs no labelled examples.";
        const d = await upload("Introduction. " + relevant + " Copyright protects human works.");
        p.json.mockResolvedValueOnce({ extracts: [{ ...sentenceSelection(2, 3 )}] });
        const result = await ask(d.id, { question: "unsupervised learning", allowWeb: false }).expect(200);
        expect(result.body.answer).toContain(`«${relevant}»`);
        expect(result.body.answer).not.toContain("Copyright");
        const row = (await client().get(`/api/conversations/${result.body.conversationId}/research`).expect(200)).body[0];
        expect(row.progress.documentReview.passages).toHaveLength(1);
        expect(row.progress.documentReview.passages[0]).toMatchObject({
            passageId: 2, excerpt: relevant, startOffset: "Introduction. ".length,
            endOffset: "Introduction. ".length + relevant.length,
        });
    });

    it("continues a failed review from missing blocks with fresh consent and preserves its original checkpoint", async () => {
        const d = await upload(Array.from({ length: 3 }, (_, index) => `Block ${index}: ` + "context ".repeat(250) + ".").join("\n\n"));
        const c = (await local(client().post(`/api/documents/${d.id}/conversations`)).expect(201)).body;
        p.documentConcurrency = 1;
        let fail = true;
        const visited: number[] = [];
        p.json.mockImplementation(async (_prompt, data) => {
            const id = data.sentences[0].id; visited.push(id);
            if (id === 2 && fail) throw new ApiError(502, "PROVIDER_ERROR", "Interrupted");
            return { extracts: [{ ...sentenceSelection(id, id )}] };
        });
        const params = { conversationId: c.id, question: "Explain learning", allowWeb: false };
        await ask(d.id, params).expect(502);
        const source = (await client().get(`/api/conversations/${c.id}/research`).expect(200)).body[0];
        expect(source.progress.documentReview.blocks.map((block: { state: string }) => block.state)).toEqual(["completed", "pending", "pending"]);
        expect(source.progress.documentReview.passages).toHaveLength(1);
        const resume = { ...params, resumeResearchId: source.id };
        await ask(d.id, { ...resume, allowExternal: false }).expect(403);
        await ask(d.id, { ...resume, question: "Changed question" }).expect(400);
        expect(visited).toEqual([1, 2]);
        fail = false; visited.length = 0;
        await ask(d.id, resume).expect(200);
        expect(visited).toEqual([2, 3]);
        const rows = (await client().get(`/api/conversations/${c.id}/research`).expect(200)).body;
        const continued = rows.find((row: { status: string }) => row.status === "completed");
        expect(continued.progress.documentReview.resumedFrom).toBe(source.id);
        expect(continued.progress.documentReview.cacheHit).toBe(false);
        expect(continued.progress.documentReview.passages).toHaveLength(3);
        expect(continued.progress.documentReview.passages[0]).toEqual(source.progress.documentReview.passages[0]);
        expect(continued.progress.documentReview.blocks.every((block: { state: string }) => block.state === "completed")).toBe(true);
        expect(continued.progress.documentReview.pageCoverage).toEqual([{ page: 1, state: "completed" }]);
        expect(rows.find((row: { id: string }) => row.id === source.id)).toMatchObject({ id: source.id, status: "failed", progress: source.progress });
        visited.length = 0;
        await ask(d.id, { question: params.question, allowWeb: false }).expect(200);
        expect(visited).toEqual([]); // Only the newly completed review can be reused as cache.
        await ask(d.id, { ...params, resumeResearchId: continued.id }).expect(409);
    });

    it("rejects continuation from another conversation or document and never enables web research", async () => {
        const d = await upload("A complete sentence.");
        const c = (await local(client().post(`/api/documents/${d.id}/conversations`)).expect(201)).body;
        p.json.mockRejectedValueOnce(new ApiError(502, "PROVIDER_ERROR", "Interrupted"));
        const params = { conversationId: c.id, question: "Explain learning", allowWeb: false };
        await ask(d.id, params).expect(502);
        const source = (await client().get(`/api/conversations/${c.id}/research`).expect(200)).body[0];
        const another = (await local(client().post(`/api/documents/${d.id}/conversations`)).expect(201)).body;
        const resume = { ...params, resumeResearchId: source.id };
        await ask(d.id, { ...resume, conversationId: another.id }).expect(400);
        const other = await upload("Another document.");
        await ask(other.id, resume).expect(400);
        await ask(d.id, { ...resume, allowWeb: true }).expect(400);
        await ask(d.id, { ...resume, selectedText: "complete" }).expect(400);
        expect(p.json).toHaveBeenCalledTimes(1);
        expect(p.search).not.toHaveBeenCalled();
    });

    it("persists multipage parts without rewriting the canonical document text", async () => {
        const first = "Learning discovers", second = "patterns in unlabelled data.", text = first + "\n\n" + second;
        const d = await upload(text);
        const pages = [{ page: 1, startOffset: 0, text: first }, { page: 2, startOffset: first.length + 2, text: second }];
        await app.db.update(documents).set({ pages }).where(eq(documents.id, d.id));
        p.json.mockResolvedValueOnce({ extracts: [{ ...sentenceSelection(1, 1 )}] });
        const result = await ask(d.id, { question: "Learning", allowWeb: false }).expect(200);
        const review = (await client().get(`/api/conversations/${result.body.conversationId}/research`).expect(200)).body[0];
        const parts = review.progress.documentReview.passages[0].parts;
        expect(parts.map((part: { page: number }) => part.page)).toEqual([1, 2]);
        for (const part of parts) expect(part.text).toBe(text.slice(part.startOffset, part.endOffset));
        expect((await client().get(`/api/documents/${d.id}/content`).expect(200)).body).toMatchObject({ text, pages });
    });

    it("does not persist nonexistent document passages as answers", async () => {
        const d = await upload("La memoria depende del contexto.");
        p.json.mockResolvedValueOnce({ extracts: [{ ...sentenceSelection(99, 99 )}] });
        const result = await ask(d.id, { question: "Dónde habla de memoria" }).expect(502);
        expect(result.body.error.code).toBe("INVALID_DOCUMENT_QUOTE");
        expect((await app.db.select().from(research).limit(1))[0]).toMatchObject({ status: "failed", error: "INVALID_DOCUMENT_QUOTE", answerMessageId: null });
        expect(p.search).not.toHaveBeenCalled();
    });
    it("retrieves active document and highlights, persists grounded answers and reloads websources after restart", async () => {
        p.scrape.mockImplementationOnce(async (hit, usage) => { usage.scrapeCalls++; return { ...hit, siteName: "Solar Research", author: "Ana García", excerpt: "Battery storage supports solar energy." }; });
        const d = await upload();
        const h = (await local(client().post(`/api/documents/${d.id}/highlights`)).send({ selectedText: "Solar", startOffset: 0, endOffset: 5, page: 1 }).expect(201)).body;
        const result = (await ask(d.id, { selectedText: "battery", highlightIds: [h.id] }).expect(200)).body;
        expect(result).toMatchObject({ status: "completed", queries: ["solar battery evidence"], answer: expect.stringContaining("[1]"), usage: { inputTokens: 200, outputTokens: 50, searchCalls: 1, scrapeCalls: 1 }, websources: [{ url: "https://example.com/study", title: "Battery study" }] });
        expect(result.websources[0]).toMatchObject({ siteName: "Solar Research", author: "Ana García", explanation: "Esta fuente explica cómo el almacenamiento apoya la energía solar." });
        expect(p.json.mock.calls[0][1]).toMatchObject({ document: "Solar energy and battery storage.", metadata: { id: d.id, title: "energy.txt" }, selectedText: "battery", highlights: [] });
        (await app.close());
        app = (await createApp({ databaseUrl: database.databaseUrl, dataDir: dir, origin: "http://localhost:5173", mode: "live", provider: p }));
        const history = (await client().get(`/api/conversations/${result.conversationId}/messages`).expect(200)).body;
        expect(history).toHaveLength(2);
        expect(history[1]).toMatchObject({ role: "assistant", content: result.answer, research: { status: "completed", websources: [{ id: result.websources[0].id, url: "https://example.com/study" }] } });
        expect(history[1].research.websources).toEqual(result.websources);
        await ask(d.id, { conversationId: result.conversationId }).expect(200);
        expect(p.json.mock.calls[2][1].history).toHaveLength(0);
    });
    it("uses the source domain when site metadata is absent and leaves the author unknown", async () => {
        const d = await upload();
        const result = (await ask(d.id).expect(200)).body;
        expect(result.websources[0]).toMatchObject({ siteName: "example.com", author: null, explanation: expect.any(String) });
        expect(result.websources[0].explanation).not.toBe(result.websources[0].excerpt);
    });
    it("rejects missing consent and context belonging to other documents before any model calls", async () => {
        const a = await upload(), b = await upload("Another document");
        const h = (await local(client().post(`/api/documents/${b.id}/highlights`)).send({ selectedText: "Another", startOffset: 0, endOffset: 7 }).expect(201)).body;
        await ask(a.id, { allowExternal: false }).expect(403);
        await ask(a.id, { selectedText: "not in document" }).expect(400);
        await ask(a.id, { highlightIds: [h.id] }).expect(400);
        const c = (await local(client().post(`/api/documents/${b.id}/conversations`)).expect(201)).body;
        await ask(a.id, { conversationId: c.id }).expect(400);
        expect(p.json).not.toHaveBeenCalled();
    });
    it("records invalid model output and quota failures without saving a fabricated answer", async () => {
        const d = await upload();
        p.json.mockResolvedValueOnce({ bad: true });
        expect((await ask(d.id).expect(502)).body.error.code).toBe("INVALID_PROVIDER_OUTPUT");
        p.search.mockRejectedValueOnce(new ApiError(429, "PROVIDER_QUOTA", "quota"));
        await ask(d.id).expect(429);
        const rows = (await app.db.select().from(research));
        expect(rows.map(row => row.error)).toEqual(["INVALID_PROVIDER_OUTPUT", "PROVIDER_QUOTA"]);
        expect(rows.every(row => row.status === "failed" && row.answerMessageId === null)).toBe(true);
    });
    it("returns empty results honestly and preserves context coverage in saved history", async () => {
        const d = await upload("x".repeat(40000));
        p.search.mockResolvedValue([]);
        const result = (await ask(d.id).expect(200)).body;
        expect(result.websources).toEqual([]);
        expect(result.answer).toContain("Selecciona un fragmento");
        expect(result.answer).toContain("No se han recuperado fuentes externas");
    });
    it("persists request timeouts and releases the active conversation lock", async () => {
        vi.stubEnv("RESEARCH_TIMEOUT_MS", "20");
        const d = await upload();
        const c = (await local(client().post(`/api/documents/${d.id}/conversations`)).expect(201)).body;
        p.json.mockImplementationOnce(async (_system, _data, _usage, signal) => new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true })));
        expect((await ask(d.id, { conversationId: c.id }).expect(504)).body.error.code).toBe("RESEARCH_TIMEOUT");
        expect((await app.db.select().from(research).limit(1))[0]).toMatchObject({ status: "failed", error: "RESEARCH_TIMEOUT" });
        expect((await app.db.select().from(researchProgress).limit(1))[0].snapshot.phase).toBe("failed");
        vi.unstubAllEnvs();
        await ask(d.id, { conversationId: c.id }).expect(200);
    });
    it("aborts provider work when the client disconnects and persists cancellation", async () => {
        const d = await upload();
        let started!: () => void;
        const ready = new Promise<void>(resolve => { started = resolve; });
        p.json.mockImplementationOnce(async (_system, _data, _usage, signal, _format, onContent) => {
            await onContent('{"extracts":[{"groupId":1,"groupSize":1,"relation":"direct","role":"explanation","needsBefore":false,"needsAfter":false,"startSentenceId":1,"endSentenceId":1}]}');
            started();
            return new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
        });
        server = app.app.listen(0, "127.0.0.1");
        await new Promise<void>(resolve => server!.once("listening", resolve));
        const port = (server.address() as {
            port: number;
        }).port;
        const controller = new AbortController();
        const pending = fetch(`http://127.0.0.1:${port}/api/research`, { method: "POST", headers: { "Content-Type": "application/json", "X-Local-Client": "labasad" }, body: JSON.stringify({ documentId: d.id, question: "Why?", allowExternal: true, allowWeb: false }), signal: controller.signal });
        await ready;
        controller.abort();
        await expect(pending).rejects.toThrow();
        await vi.waitFor(async () => expect((await app.db.select().from(research).limit(1))[0]).toMatchObject({ status: "failed", error: "RESEARCH_CANCELLED" }));
        const snapshot = (await app.db.select().from(researchProgress).limit(1))[0].snapshot;
        expect(snapshot.phase).toBe("cancelled");
        expect(snapshot.documentReview?.passages[0].excerpt).toBe("Solar energy and battery storage.");
        expect(p.search).not.toHaveBeenCalled();
        await ask(d.id).expect(200);
    });
});
