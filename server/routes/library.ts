import { Router } from "express";
import { randomUUID } from "node:crypto";
import { eq, and, isNull, sql, asc } from "drizzle-orm";
import multer from "multer";
import { z } from "zod";
import type { Store } from "../db/index.js";
import { folders, documents, entityRuns, entityBlocks } from "../db/schema.js";
import { newEntityJob } from '../services/entities-queue.js';
import { storage, MAX_FILE_SIZE } from "../services/storage.js";
import { parseDocument } from "../services/document-parser.js";
import { missing, invalid, conflict } from "../middleware/errors.js";
const name = z.string().trim().min(1).max(250);
const folderId = z.string().uuid().nullable();
const folderCreate = z.object({ name, parentId: folderId.optional() }).strict();
const docPatch = z.object({ title: name.optional(), authors: z.string().trim().max(500).optional(), folderId: folderId.optional() }).strict();
export const now = () => new Date().toISOString();
export const dates = () => { const t = now(); return { createdAt: t, updatedAt: t }; };
export const getDocument = async (db: Store, id: string) => { const d = (await db.select().from(documents).where(eq(documents.id, id)).limit(1))[0]; if (!d)
    throw missing("Document"); return d; };
function metadata(d: typeof documents.$inferSelect) {
    const { filePath, extractedText, pages, ...rest } = d;
    return { ...rest, pageCount: pages.length };
}
export function libraryRoutes(db: Store, dataDir: string, prepareDocument?: (document: typeof documents.$inferSelect) => void, entities?: { mock: boolean }) {
    const r = Router(), files = storage(dataDir);
    const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_FILE_SIZE, files: 1, fields: 4, fieldSize: 2048, parts: 5 } });
    async function folder(id: string) { const f = (await db.select().from(folders).where(eq(folders.id, id)).limit(1))[0]; if (!f)
        throw missing("Folder"); return f; }
    r.get("/folders", async (_, res) => res.json((await db.select().from(folders))));
    r.post("/folders", async (req, res) => {
        const b = folderCreate.parse(req.body);
        if (b.parentId)
            (await folder(b.parentId));
        const f = { id: randomUUID(), name: b.name, parentId: b.parentId ?? null, ...dates() };
        (await db.insert(folders).values(f));
        res.status(201).json(f);
    });
    r.patch("/folders/:id", async (req, res) => {
        const old = (await folder(req.params.id)), b = folderCreate.partial().parse(req.body);
        let p = b.parentId;
        while (p) {
            if (p === old.id)
                throw invalid("Folder cycle");
            p = (await folder(p)).parentId;
        }
        (await db.update(folders).set({ ...b, updatedAt: now() }).where(eq(folders.id, old.id)));
        res.json((await folder(old.id)));
    });
    r.delete("/folders/:id", async (req, res) => {
        const f = (await folder(req.params.id));
        if ((await db.select({ id: folders.id }).from(folders).where(eq(folders.parentId, f.id)).limit(1))[0] || (await db.select({ id: documents.id }).from(documents).where(eq(documents.folderId, f.id)).limit(1))[0])
            throw conflict("Move or delete folder contents first");
        (await db.delete(folders).where(eq(folders.id, f.id)));
        res.sendStatus(204);
    });
    r.get("/documents", async (_, res) => res.json((await db.select().from(documents).orderBy(asc(documents.position), asc(documents.createdAt), asc(documents.id))).map(metadata)));
    r.post("/documents", upload.single("file"), async (req, res) => {
        if (!req.file)
            throw invalid("File required");
        const b = z.object({ title: name.optional(), authors: z.string().max(500).optional(), folderId: z.string().uuid().optional(),
            beforeId: z.string().uuid().optional(), afterId: z.string().uuid().optional() }).strict()
            .refine(value => !(value.beforeId && value.afterId), "Choose beforeId or afterId").parse(req.body);
        if (b.folderId)
            (await folder(b.folderId));
        const parsed = await parseDocument(req.file.buffer, req.file.originalname);
        const id = randomUUID(), filePath = id + "." + parsed.extension;
        const { extension, ...fields } = parsed;
        const d = { id, filePath, folderId: b.folderId ?? null, title: b.title ?? req.file.originalname.slice(0, 250), authors: b.authors ?? "", size: req.file.size, ...fields, ...dates() };
        await files.save(filePath, req.file.buffer);
        let inserted: typeof documents.$inferSelect;
        try {
            inserted = await db.transaction(async tx => {
                // Serialize inserts in this folder so concurrent uploads cannot claim the same gap.
                await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${d.folderId ?? "library-root"}))`);
                const siblings = await tx.select({ id: documents.id, position: documents.position }).from(documents)
                    .where(d.folderId ? eq(documents.folderId, d.folderId) : isNull(documents.folderId))
                    .orderBy(asc(documents.position), asc(documents.createdAt), asc(documents.id));
                const anchorId = b.beforeId ?? b.afterId;
                const anchor = anchorId ? siblings.findIndex(item => item.id === anchorId) : -1;
                if (anchorId && anchor < 0) throw invalid("Insertion document is not in the destination folder");
                const position = anchorId ? anchor + (b.afterId ? 1 : 0) : siblings.length;
                for (const [index, sibling] of siblings.entries()) {
                    const next = index >= position ? index + 1 : index;
                    if (sibling.position !== next) await tx.update(documents).set({ position: next }).where(eq(documents.id, sibling.id));
                }
                const inserted = (await tx.insert(documents).values({ ...d, position }).returning())[0];
                const job = entities ? newEntityJob(inserted, entities.mock) : null;
                if (job) {
                    await tx.insert(entityRuns).values(job.run);
                    if (job.blocks.length) await tx.insert(entityBlocks).values(job.blocks);
                }
                return inserted;
            });
        }
        catch (e) {
            await files.remove(filePath).catch(() => { });
            throw e;
        }
        res.status(201).json(metadata(inserted!));
        prepareDocument?.(inserted!);
    });
    r.get("/documents/:id", async (req, res) => res.json(metadata((await getDocument(db, req.params.id)))));
    r.get("/documents/:id/content", async (req, res) => { const d = (await getDocument(db, req.params.id)); res.json({ text: d.extractedText, pages: d.pages, extractionStatus: d.extractionStatus }); });
    r.get("/documents/:id/file", async (req, res, next) => {
        const d = (await getDocument(db, req.params.id));
        res.type(d.mimeType).set("Content-Disposition", "inline").set("Cache-Control", "private, no-store");
        res.sendFile(files.path(d.filePath), { acceptRanges: true, cacheControl: false }, err => { if (err)
            next(err); });
    });
    r.patch("/documents/:id", async (req, res) => {
        const d = (await getDocument(db, req.params.id)), b = docPatch.parse(req.body);
        if (b.folderId)
            (await folder(b.folderId));
        (await db.update(documents).set({ ...b, updatedAt: now() }).where(eq(documents.id, d.id)));
        res.json(metadata((await getDocument(db, d.id))));
    });
    r.delete("/documents/:id", async (req, res) => {
        const d = (await getDocument(db, req.params.id));
        await files.stageDelete(d.filePath);
        try {
            (await db.delete(documents).where(eq(documents.id, d.id)));
        }
        catch (e) {
            await files.restore(d.filePath);
            throw e;
        }
        await files.remove(d.filePath + ".deleting").catch(() => console.error("Pending upload cleanup", d.id));
        res.sendStatus(204);
    });
    return r;
}
