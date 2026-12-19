import { testDatabase } from "./postgres-fixture.js";
import { it, expect } from "vitest";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import request from "supertest";
import { createApp } from "../app.js";
import { seedWalkthrough } from "../services/walkthrough.js";
import { highlights } from "../db/schema.js";
it("initializes real walkthrough passages once and preserves user content and later edits", async () => {
    const dir = mkdtempSync(join(tmpdir(), "goodpoint-walkthrough-"));
    const database = await testDatabase();
    const config = { databaseUrl: database.databaseUrl, dataDir: dir, origin: "http://localhost:5174", mode: "mock" as const };
    let api = (await createApp(config));
    try {
        const uploaded = (await request(api.app).post("/api/documents").set("X-Local-Client", "labasad")
            .attach("file", Buffer.from("Mi documento personal"), "personal.txt").expect(201)).body;
        (await seedWalkthrough(api.db, dir));
        const fixture = JSON.parse(readFileSync(new URL("../../src/walkthrough.json", import.meta.url), "utf8"));
        const library = (await request(api.app).get("/api/folders").expect(200)).body;
        expect(library.filter((folder: {
            parentId: string | null;
        }) => folder.parentId === null).map((folder: {
            name: string;
        }) => folder.name))
            .toEqual(["Investigación", "Proyectos", "Referencias", "Archivo", "Recursos"]);
        const content = (await request(api.app).get(`/api/documents/${fixture.initialDocumentId}/content`).expect(200)).body;
        const examples = (await request(api.app).get(`/api/documents/${fixture.initialDocumentId}/highlights`).expect(200)).body;
        expect(examples).toHaveLength(fixture.highlights.length);
        for (const example of examples)
            expect(content.text.slice(example.startOffset, example.endOffset)).toBe(example.selectedText);
        expect(examples.some((example: {
            isFavorite: boolean;
        }) => example.isFavorite)).toBe(true);
        expect(examples.some((example: {
            questionIds: string[];
        }) => example.questionIds.length > 0)).toBe(true);
        const count = (await request(api.app).get("/api/documents")).body.length;
        (await api.db.update(highlights).set({ note: "Mi nota editada" }).where(eq(highlights.id, examples[0].id)));
        (await api.db.delete(highlights).where(eq(highlights.id, examples[1].id)));
        (await api.close());
        api = (await createApp(config));
        (await seedWalkthrough(api.db, dir));
        expect((await request(api.app).get("/api/documents")).body).toHaveLength(count);
        expect((await request(api.app).get(`/api/documents/${uploaded.id}/content`)).body.text).toBe("Mi documento personal");
        const recovered = (await request(api.app).get(`/api/documents/${fixture.initialDocumentId}/highlights`)).body;
        expect(recovered).toHaveLength(fixture.highlights.length - 1);
        expect(recovered.find((example: {
            id: string;
        }) => example.id === examples[0].id).note).toBe("Mi nota editada");
    }
    finally {
        (await api.close());
        rmSync(dir, { recursive: true, force: true }); await database.close();
    }
});
