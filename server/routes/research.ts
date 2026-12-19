import { Router } from "express";
import { randomUUID } from "node:crypto";
import { eq, asc, desc } from "drizzle-orm";
import { z } from "zod";
import type { Store } from "../db/index.js";
import { conversations, messages, research, websource, highlights, type Usage } from "../db/schema.js";
import { getDocument, dates, now } from "./library.js";
import { missing, invalid, ApiError } from "../middleware/errors.js";
import { investigate } from "../agents/research.js";
import type { Provider } from "../services/providers.js";
import { buildResearchContext } from "../services/research-context.js";
import { researchLimits } from "../services/research-limits.js";
import { observeOperation } from "../services/observability.js";
const input = z.object({ question: z.string().trim().min(1).max(4000), documentId: z.string().uuid(), conversationId: z.string().uuid().nullable().optional(), selectedText: z.string().max(12000).default(""), highlightIds: z.array(z.string().uuid()).max(20).default([]), allowExternal: z.boolean().default(false), allowWeb: z.boolean().default(false) }).strict();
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
    let active = 0;
    const busy = new Set<string>();
    r.post("/research", async (req, res) => {
        const b = input.parse(req.body), d = (await getDocument(db, b.documentId));
        if (!provider.mock && !b.allowExternal)
            throw new ApiError(403, "CONSENT_REQUIRED", "Explicit consent to send document context to GroqCloud is required");
        if (b.selectedText && !d.extractedText.includes(b.selectedText))
            throw invalid("Selected text is not part of active document");
        const selected = await Promise.all([...new Set(b.highlightIds)].map(async (id) => { const h = (await db.select().from(highlights).where(eq(highlights.id, id)).limit(1))[0]; if (!h || h.documentId !== d.id)
            throw invalid("Highlight does not belong to active document"); return h.selectedText; }));
        const old = b.conversationId ? (await conv(b.conversationId)) : null;
        if (old && old.documentId !== d.id)
            throw invalid("Conversation belongs to another document");
        const limits = researchLimits();
        const c = old ?? (await create(d.id)), prior = (await history(c.id)).map(m => ({ role: m.role, content: m.content }));
        const context = buildResearchContext(d, b, selected, prior, limits);
        const messageId = randomUUID(), researchId = randomUUID(), usage: Usage = { inputTokens: 0, outputTokens: 0, searchCalls: 0, scrapeCalls: 0 }, queries: string[] = [];
        if (active >= 2 || busy.has(c.id))
            throw new ApiError(429, "RESEARCH_BUSY", "Another investigation is in progress");
        active++;
        busy.add(c.id);
        try {
        (await db.transaction(async (tx) => {
            (await tx.insert(messages).values({ id: messageId, conversationId: c.id, role: "user", content: b.question, createdAt: now() }));
            (await tx.insert(research).values({ id: researchId, messageId, queries: [], status: "pending", usage, ...dates() }));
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
        try {
            const result = await observeOperation("research", "span", { metadata: { researchId, conversationId: c.id, mode: provider.mock ? "mock" : "live" } }, async (observation) => {
                try {
                    return await investigate(provider, context, usage, queries, signal, limits, d);
                }
                finally {
                    observation.update({ output: { ...usage } });
                }
            });
            signal.throwIfAborted();
            const answerMessageId = randomUUID(), retrievedAt = now();
            const saved = result.evidence.map((e, position) => ({ id: randomUUID(), researchId, title: e.title, url: e.url, excerpt: e.excerpt,
                siteName: e.siteName ?? new URL(e.url).hostname.replace(/^www\./, ""), explanation: e.explanation ?? null, author: e.author ?? null, position, retrievedAt }));
            (await db.transaction(async (tx) => {
                (await tx.insert(messages).values({ id: answerMessageId, conversationId: c.id, role: "assistant", content: result.answer, createdAt: now() }));
                (await tx.update(research).set({ answerMessageId, status: "completed", queries, usage, updatedAt: now() }).where(eq(research.id, researchId)));
                if (saved.length)
                    (await tx.insert(websource).values(saved));
                (await tx.update(conversations).set({ updatedAt: now() }).where(eq(conversations.id, c.id)));
            }));
            if (!controller.signal.aborted)
                res.json({ status: "completed", mode: provider.mock ? "mock" : "live", conversationId: c.id, answer: result.answer, queries, websources: saved, usage });
        }
        catch (e) {
            const error = controller.signal.aborted ? "RESEARCH_CANCELLED" : signal.aborted ? "RESEARCH_TIMEOUT" : e instanceof ApiError ? e.code : e instanceof z.ZodError ? "INVALID_PROVIDER_OUTPUT" : "RESEARCH_FAILED";
            (await db.update(research).set({ status: "failed", queries, usage, error, updatedAt: now() }).where(eq(research.id, researchId)));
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
