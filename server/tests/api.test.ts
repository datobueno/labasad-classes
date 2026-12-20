import { testDatabase } from "./postgres-fixture.js";
import { afterEach, beforeEach, describe, it, expect } from "vitest";
import request from "supertest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../app.js";
describe("local persistent API", () => {
    let database: Awaited<ReturnType<typeof testDatabase>>;
    let dir: string, api: Awaited<ReturnType<typeof createApp>>;
    const config = () => ({ databaseUrl: database.databaseUrl, dataDir: dir, origin: "http://localhost:5173", mode: "mock" as const });
    beforeEach(async () => { database = await testDatabase(); dir = mkdtempSync(join(tmpdir(), "labasad-")); api = (await createApp(config())); });
    afterEach(async () => { (await api.close()); rmSync(dir, { recursive: true, force: true }); await database.close(); });
    const client = () => request(api.app);
    const header = (r: request.Test) => r.set("X-Local-Client", "labasad");
    async function upload(text = "hello world", folderId?: string) {
        const r = header(client().post("/api/documents")).attach("file", Buffer.from(text), "test.txt");
        if (folderId)
            r.field("folderId", folderId);
        const response = await r.expect(201);
        return response.body;
    }
    it("persists files, highlights, favorites, questions and deletes related records", async () => {
        const f = (await header(client().post("/api/folders")).send({ name: "Research" }).expect(201)).body;
        const d = await upload("hello world", f.id);
        await header(client().delete("/api/folders/" + f.id)).expect(409);
        const h = (await header(client().post("/api/documents/" + d.id + "/highlights")).send({ selectedText: "world", startOffset: 6, endOffset: 11, page: 1 }).expect(201)).body;
        const q = (await header(client().post("/api/documents/" + d.id + "/questions")).send({ content: "Why?" }).expect(201)).body;
        await header(client().patch("/api/highlights/" + h.id)).send({ isFavorite: true, questionIds: [q.id] }).expect(200);
        (await api.close());
        api = (await createApp(config()));
        const list = (await client().get("/api/documents/" + d.id + "/highlights").expect(200)).body;
        expect(list[0]).toMatchObject({ selectedText: "world", isFavorite: true, questionIds: [q.id], anchor: { prefix: "hello ", suffix: "" } });
        await client().get("/api/documents/" + d.id + "/file").set("Range", "bytes=0-4").expect(206);
        await header(client().delete("/api/documents/" + d.id)).expect(204);
        await header(client().patch("/api/highlights/" + h.id)).send({ note: "x" }).expect(404);
        await header(client().delete("/api/folders/" + f.id)).expect(204);
    });
    it("validates offsets, rejects cross-document relationships and requires local header", async () => {
        const a = await upload(), b = await upload();
        await client().post("/api/folders").send({ name: "bad" }).expect(403);
        await header(client().post("/api/documents/" + a.id + "/highlights")).send({ selectedText: "wrong", startOffset: 0, endOffset: 5 }).expect(400);
        const h = (await header(client().post("/api/documents/" + a.id + "/highlights")).send({ selectedText: "hello", startOffset: 0, endOffset: 5 }).expect(201)).body;
        const q = (await header(client().post("/api/documents/" + b.id + "/questions")).send({ content: "Why?" }).expect(201)).body;
        await header(client().put("/api/highlights/" + h.id + "/questions/" + q.id)).expect(400);
    });
    it("persists exact insertion gaps and rejects anchors in another folder", async () => {
        const f = (await header(client().post("/api/folders")).send({ name: "Ordered" }).expect(201)).body;
        const a = await upload("first", f.id), b = await upload("last", f.id);
        const insert = (anchor: string, side = "beforeId", folder = f.id) =>
            header(client().post("/api/documents")).field("folderId", folder).field(side, anchor)
                .attach("file", Buffer.from("original bytes"), "insert.txt");
        const first = (await insert(b.id).expect(201)).body;
        const second = (await insert(first.id, "afterId").expect(201)).body;
        const head = (await insert(a.id).expect(201)).body;
        const tail = (await insert(b.id, "afterId").expect(201)).body;
        const other = (await header(client().post("/api/folders")).send({ name: "Other" }).expect(201)).body;
        await insert(a.id, "beforeId", other.id).expect(400);
        await header(client().post("/api/documents")).field("folderId", f.id)
            .field("beforeId", a.id).field("afterId", b.id)
            .attach("file", Buffer.from("invalid"), "invalid.txt").expect(400);
        await api.close();
        api = await createApp(config());
        const ordered = (await client().get("/api/documents").expect(200)).body.filter((d: any) => d.folderId === f.id);
        expect(ordered.map((d: any) => d.id)).toEqual([head.id, a.id, first.id, second.id, b.id, tail.id]);
        expect(ordered.map((d: any) => d.position)).toEqual([0, 1, 2, 3, 4, 5]);
        expect((await client().get("/api/documents/" + first.id + "/file").expect(200)).text).toBe("original bytes");
    });
    it("serializes concurrent imports into the same gap without losing siblings", async () => {
        const f = (await header(client().post("/api/folders")).send({ name: "Concurrent" }).expect(201)).body;
        const a = await upload("first", f.id), b = await upload("last", f.id);
        const results = await Promise.all(["one", "two", "three"].map(text =>
            header(client().post("/api/documents")).field("folderId", f.id).field("beforeId", b.id)
                .attach("file", Buffer.from(text), text + ".txt").expect(201)));
        const ordered = (await client().get("/api/documents").expect(200)).body.filter((d: any) => d.folderId === f.id);
        expect(ordered[0].id).toBe(a.id);
        expect(ordered.at(-1).id).toBe(b.id);
        expect(new Set(ordered.slice(1, -1).map((d: any) => d.id))).toEqual(new Set(results.map(r => r.body.id)));
        expect(ordered.map((d: any) => d.position)).toEqual([0, 1, 2, 3, 4]);
    });
    it("persists mock conversation without claiming external websources", async () => {
        const d = await upload("active document");
        const r = (await header(client().post("/api/research")).send({ question: "What?", documentId: d.id }).expect(200)).body;
        expect(r.mode).toBe("mock");
        expect(r.answer).toContain("Modo de prueba");
        expect(r.answer).toContain("requiere el modo live");
        expect(r.websources).toEqual([]);
        expect(r.usage.searchCalls).toBe(0);
        const m = (await client().get("/api/conversations/" + r.conversationId + "/messages").expect(200)).body;
        expect(m).toHaveLength(2);
        expect(m.some((x: any) => x.role === "assistant" && x.research.status === "completed")).toBe(true);
    });
});
