import { Router } from "express";
import { randomUUID } from "node:crypto";
import { eq, asc, desc, and, sql } from "drizzle-orm";
import { z } from "zod";
import type { Store } from "../db/index.js";
import { conversations, messages, research, researchProgress, websource, highlights, type Usage } from "../db/schema.js";
import { getDocument, dates, now } from "./library.js";
import { missing, invalid, ApiError } from "../middleware/errors.js";
import { investigate, usesLocalDocumentSearch } from "../agents/research.js";
import type { Provider } from "../services/providers.js";
import { buildResearchContext } from "../services/research-context.js";
import { researchLimits } from "../services/research-limits.js";
import { observeOperation } from "../services/observability.js";
import { initialProgress, initialDocumentReview, progressHealth, ResearchTracker, withResearch, type ReviewResume } from "../services/research-progress.js";
import { persistProgress, progressRow } from "../services/research-progress-store.js";
const input = z.object({ question: z.string().trim().min(1).max(4000), documentId: z.string().uuid(), conversationId: z.string().uuid().nullable().optional(), selectedText: z.string().max(12000).default(""), highlightIds: z.array(z.string().uuid()).max(20).default([]), resumeResearchId: z.string().uuid().optional(), allowExternal: z.boolean().default(false), allowWeb: z.boolean().default(false) }).strict();
export function researchRoutes(db: Store, provider: Provider) {
    const r = Router();
    async function conv(id: string) { const c = (await db.select().from(conversations).where(eq(conversations.id, id)).limit(1))[0]; if (!c)
        throw missing("Conversation"); return c; }
    async function create(documentId: string) { const c = { id: randomUUID(), documentId, ...dates() }; (await db.insert(conversations).values(c)); return c; }
    async function history(id: string) { return (await db.select().from(messages).where(eq(messages.conversationId, id)).orderBy(asc(messages.createdAt), asc(messages.id))); }
    r.get("/documents/:id/conversations", async (req, res) => { (await getDocument(db, req.params.id)); res.json((await db.select().from(conversations).where(eq(conversations.documentId, req.params.id)).orderBy(desc(conversations.updatedAt)))); });
    r.post("/documents/:id/conversations", async (req, res) => { (await getDocument(db, req.params.id)); res.status(201).json((await create(req.params.id))); });
    r.get("/conversations/:id/messages", async (req, res) => {
        (await conv(req.params.id));
        res.json(await Promise.all((await history(req.params.id)).map(async (m) => {
            const item = (await db.select().from(research).where(eq(m.role === "assistant" ? research.answerMessageId : research.messageId, m.id)).limit(1))[0];
            return { ...m, research: item ? { ...item, websources: (await db.select().from(websource).where(eq(websource.researchId, item.id)).orderBy(asc(websource.position))) } : null };
        })));
    });
    const trackingFields = { id: research.id, status: research.status, error: research.error, usage: research.usage,
        updatedAt: research.updatedAt, conversationId: messages.conversationId, progress: researchProgress.snapshot };
    const trackingResult = (row: { status: string; progress: Parameters<typeof progressHealth>[1] }) => ({
        ...row, health: progressHealth(row.status, row.progress), serverTime: new Date().toISOString(),
    });
    r.get("/research/:id", async (req, res) => {
        const id = z.string().uuid().parse(req.params.id);
        const [row] = await db.select(trackingFields).from(research)
            .innerJoin(messages, eq(messages.id, research.messageId))
            .leftJoin(researchProgress, eq(researchProgress.researchId, research.id)).where(eq(research.id, id)).limit(1);
        if (!row) throw missing("Research");
        res.set("Cache-Control", "no-store").json(trackingResult(row));
    });
    // Existing POST /research remains synchronous and retains its exact response shape.
    // This discovery endpoint exposes IDs while that request is still in flight.
    r.get("/conversations/:id/research", async (req, res) => {
        const id = z.string().uuid().parse(req.params.id);
        await conv(id);
        const rows = await db.select(trackingFields).from(research)
            .innerJoin(messages, eq(messages.id, research.messageId))
            .leftJoin(researchProgress, eq(researchProgress.researchId, research.id))
            .where(eq(messages.conversationId, id)).orderBy(desc(research.createdAt), desc(research.id));
        res.set("Cache-Control", "no-store").json(rows.map(trackingResult));
    });
    let active = 0;
    const busy = new Set<string>();
    r.post("/research", async (req, res) => {
        const b = input.parse(req.body), d = (await getDocument(db, b.documentId));
        const localSearch = usesLocalDocumentSearch(provider, b.question, b.allowWeb);
        if (!provider.mock && !b.allowExternal && (!localSearch || b.resumeResearchId))
            throw new ApiError(403, "CONSENT_REQUIRED", "Explicit consent to process document context with the configured model is required");
        if (b.selectedText && !d.extractedText.includes(b.selectedText))
            throw invalid("Selected text is not part of active document");
        const selected = await Promise.all([...new Set(b.highlightIds)].map(async (id) => { const h = (await db.select().from(highlights).where(eq(highlights.id, id)).limit(1))[0]; if (!h || h.documentId !== d.id)
            throw invalid("Highlight does not belong to active document"); return h.selectedText; }));
        const old = b.conversationId ? (await conv(b.conversationId)) : null;
        if (old && old.documentId !== d.id)
            throw invalid("Conversation belongs to another document");
        let resume: ReviewResume | undefined;
        if (b.resumeResearchId) {
            if (provider.mock) throw new ApiError(409, "REVIEW_NOT_RESUMABLE", "La revisión documental requiere el modelo en modo live");
            const [source] = await db.select({ status: research.status, conversationId: messages.conversationId,
                documentId: conversations.documentId, snapshot: researchProgress.snapshot }).from(research)
                .innerJoin(messages, eq(messages.id, research.messageId))
                .innerJoin(conversations, eq(conversations.id, messages.conversationId))
                .innerJoin(researchProgress, eq(researchProgress.researchId, research.id))
                .where(eq(research.id, b.resumeResearchId)).limit(1);
            const review = source?.snapshot.documentReview;
            if (!source || source.documentId !== d.id || source.conversationId !== b.conversationId)
                throw invalid("La revisión no pertenece a esta conversación y documento");
            if (source.status !== "failed" || review?.version !== 4 || !review.request || !review.blocks)
                throw new ApiError(409, "REVIEW_NOT_RESUMABLE", "Esta revisión no dispone de un punto de continuación compatible");
            if (b.allowWeb || b.question !== review.request.question || b.selectedText !== review.request.selectedText
                || b.highlightIds.length) throw invalid("La continuación debe conservar la pregunta y selección originales, sin búsqueda web");
            resume = { researchId: b.resumeResearchId, review };
        }
        if (b.resumeResearchId && localSearch)
            throw new ApiError(409, "REVIEW_CHANGED", "La revisión anterior usa otro motor; inicia una búsqueda nueva.");
        const limits = localSearch ? researchLimits(process.env, "ollama") : provider.limits ?? researchLimits();
        const c = old ?? (await create(d.id)), prior = (await history(c.id)).map(m => ({ role: m.role, content: m.content }));
        const context = buildResearchContext(d, b, selected, prior, limits);
        const messageId = randomUUID(), researchId = randomUUID(), usage: Usage = { inputTokens: 0, outputTokens: 0, searchCalls: 0, scrapeCalls: 0 }, queries: string[] = [];
        if (active >= 2 || busy.has(c.id))
            throw new ApiError(429, "RESEARCH_BUSY", "Another investigation is in progress");
        active++;
        busy.add(c.id);
        const initial = initialProgress(limits.requestTimeoutMs);
        // Save the referent atomically with the question, even if indexing fails or is cancelled.
        if (localSearch) initial.documentReview = initialDocumentReview(`nomic:${researchId}`, {
            question: b.question, selectedText: context.selectedText, highlightIds: b.highlightIds,
        });
        try {
        (await db.transaction(async (tx) => {
            (await tx.insert(messages).values({ id: messageId, conversationId: c.id, role: "user", content: b.question, createdAt: now() }));
            (await tx.insert(research).values({ id: researchId, messageId, queries: [], status: "pending", usage, ...dates() }));
            await tx.insert(researchProgress).values(progressRow(researchId, initial));
        }));
        } catch (error) {
            active--;
            busy.delete(c.id);
            throw error;
        }
        const controller = new AbortController();
        const disconnect = () => { if (!res.writableEnded)
            controller.abort(); };
        res.on("close", disconnect);
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(limits.requestTimeoutMs)]);
        const tracker = new ResearchTracker(initial, snapshot => persistProgress(db, researchId, snapshot), async key => {
            // Reuse only a committed, completed review of this document. Partial snapshots are never cache entries.
            const [cached] = await db.select({ snapshot: researchProgress.snapshot }).from(researchProgress)
                .innerJoin(research, eq(research.id, researchProgress.researchId))
                .innerJoin(messages, eq(messages.id, research.messageId))
                .innerJoin(conversations, eq(conversations.id, messages.conversationId))
                .where(and(eq(conversations.documentId, d.id), eq(research.status, "completed"),
                    sql`${researchProgress.snapshot}->'documentReview'->>'key' = ${key}`))
                .orderBy(desc(research.updatedAt)).limit(1);
            return cached?.snapshot.documentReview;
        }, resume);
        try {
            const result = await observeOperation("research", "span", { metadata: { researchId, conversationId: c.id, mode: provider.mock ? "mock" : "live" } }, async (observation) => {
                try {
                    return await withResearch(tracker, () => investigate(provider, context, usage, queries, signal, limits, d));
                }
                finally {
                    observation.update({ output: { ...usage } });
                }
            });
            signal.throwIfAborted();
            const answerMessageId = randomUUID(), retrievedAt = now();
            const saved = result.evidence.map((e, position) => ({ id: randomUUID(), researchId, title: e.title, url: e.url, excerpt: e.excerpt,
                siteName: e.siteName ?? new URL(e.url).hostname.replace(/^www\./, ""), explanation: e.explanation ?? null, author: e.author ?? null, position, retrievedAt }));
            tracker.phase("saving");
            const completed = await tracker.stop("completed");
            (await db.transaction(async (tx) => {
                const [pending] = await tx.select({ id: research.id }).from(research)
                    .where(and(eq(research.id, researchId), eq(research.status, "pending"))).for("update");
                if (!pending) throw new ApiError(409, "RESEARCH_INTERRUPTED", "Investigation no longer owns an active lease");
                signal.throwIfAborted();
                (await tx.insert(messages).values({ id: answerMessageId, conversationId: c.id, role: "assistant", content: result.answer, createdAt: now() }));
                (await tx.update(research).set({ answerMessageId, status: "completed", queries, usage, updatedAt: now() }).where(eq(research.id, researchId)));
                await tx.update(researchProgress).set(progressRow(researchId, completed)).where(eq(researchProgress.researchId, researchId));
                if (saved.length)
                    (await tx.insert(websource).values(saved));
                (await tx.update(conversations).set({ updatedAt: now() }).where(eq(conversations.id, c.id)));
            }));
            if (!controller.signal.aborted)
                res.json({ status: "completed", mode: provider.mock ? "mock" : "live", conversationId: c.id, answer: result.answer, queries, websources: saved, usage });
        }
        catch (e) {
            const error = controller.signal.aborted ? "RESEARCH_CANCELLED" : signal.aborted ? "RESEARCH_TIMEOUT" : e instanceof ApiError ? e.code : e instanceof z.ZodError ? "INVALID_PROVIDER_OUTPUT" : "RESEARCH_FAILED";
            const failed = await tracker.stop(error === "RESEARCH_CANCELLED" ? "cancelled" : "failed");
            await db.transaction(async tx => {
                const changed = await tx.update(research).set({ status: "failed", queries, usage, error, updatedAt: now() })
                    .where(and(eq(research.id, researchId), eq(research.status, "pending"))).returning({ id: research.id });
                if (changed.length) await tx.update(researchProgress).set(progressRow(researchId, failed)).where(eq(researchProgress.researchId, researchId));
            });
            if (!controller.signal.aborted && signal.aborted)
                throw new ApiError(504, "RESEARCH_TIMEOUT", "Investigation timed out");
            if (!controller.signal.aborted)
                throw e instanceof z.ZodError ? new ApiError(502, "INVALID_PROVIDER_OUTPUT", "Invalid provider output") : e;
        }
        finally {
            active--;
            busy.delete(c.id);
            res.off("close", disconnect);
        }
    });
    return r;
}
