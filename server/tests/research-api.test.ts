import { testDatabase } from "./postgres-fixture.js";
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import request from "supertest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Server } from "node:http";
import { createApp } from "../app.js";
import { research } from "../db/schema.js";
import { fakeProvider } from "./research-fixtures.js";
import { ApiError } from "../middleware/errors.js";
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
    it("locates exact document quotes without selection or web, and persists the answer", async () => {
        const text = "Introducción.\n\nLa memoria depende del contexto.";
        const d = await upload(text);
        const question = "¿En qué partes habla de memoria en este documento?";
        await ask(d.id, { question, allowExternal: false, allowWeb: false }).expect(403);
        expect(p.json).not.toHaveBeenCalled();
        p.json.mockResolvedValueOnce({ terms: ["memoria"] })
            .mockResolvedValueOnce({ extracts: [{ passageId: 2 }] });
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
    it("does not persist nonexistent document passages as answers", async () => {
        const d = await upload("La memoria depende del contexto.");
        p.json.mockResolvedValueOnce({ terms: ["memoria"] })
            .mockResolvedValueOnce({ extracts: [{ passageId: 99 }] });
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
        vi.unstubAllEnvs();
        await ask(d.id, { conversationId: c.id }).expect(200);
    });
    it("aborts provider work when the client disconnects and persists cancellation", async () => {
        const d = await upload();
        let started!: () => void;
        const ready = new Promise<void>(resolve => { started = resolve; });
        p.json.mockImplementationOnce(async (_system, _data, _usage, signal) => {
            started();
            return new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
        });
        server = app.app.listen(0, "127.0.0.1");
        await new Promise<void>(resolve => server!.once("listening", resolve));
        const port = (server.address() as {
            port: number;
        }).port;
        const controller = new AbortController();
        const pending = fetch(`http://127.0.0.1:${port}/api/research`, { method: "POST", headers: { "Content-Type": "application/json", "X-Local-Client": "labasad" }, body: JSON.stringify({ documentId: d.id, question: "Why?", allowExternal: true, allowWeb: true }), signal: controller.signal });
        await ready;
        controller.abort();
        await expect(pending).rejects.toThrow();
        await vi.waitFor(async () => expect((await app.db.select().from(research).limit(1))[0]).toMatchObject({ status: "failed", error: "RESEARCH_CANCELLED" }));
        expect(p.search).not.toHaveBeenCalled();
        await ask(d.id).expect(200);
    });
});
