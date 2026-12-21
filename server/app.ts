import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { openDatabase } from "./db/index.js";
import { libraryRoutes } from "./routes/library.js";
import { annotationRoutes } from "./routes/annotations.js";
import { readerAnnotationRoutes } from "./routes/reader-annotations.js";
import { researchRoutes } from "./routes/research.js";
import { errorHandler, ApiError } from "./middleware/errors.js";
import { makeProvider, type Provider, type ModelConfig } from "./services/providers.js";
import { reconcileResearch } from "./services/research-progress-store.js";
import { makeDoclingLayout } from "./services/nomic-docling.js";
import { makeNomicIndexStore } from "./services/nomic-index-store.js";
import type { documents } from "./db/schema.js";
import { heartbeatIntervalMs } from "./services/research-progress.js";
import { sql } from 'drizzle-orm';
import { entityRoutes } from './routes/entities.js';
import { makeEntityQueue } from './services/entities-queue.js';
import { makeEntityNer, type EntityNer } from './services/entities-python.js';
export async function createApp(config: ModelConfig & {
    dataDir: string;
    databaseUrl?: string;
    origin: string;
    mode: "mock" | "live";
    groqKey?: string;
    firecrawlKey?: string;
    provider?: Provider;
    entityNer?: EntityNer;
}) {
    const { db, close } = (await openDatabase(config.dataDir, config.databaseUrl));
    try { await reconcileResearch(db); }
    catch (error) { await close(); throw error; }
    let maintenance: Promise<void> = Promise.resolve();
    let sweeping = false;
    const sweep = setInterval(() => {
        if (sweeping) return;
        sweeping = true;
        maintenance = reconcileResearch(db).catch(() => {
            console.warn("Research lease reconciliation failed");
        }).finally(() => { sweeping = false; });
    }, heartbeatIntervalMs);
    sweep.unref();
    const docling = !config.provider && config.mode === "live" && config.documentSearch === "nomic" && process.env.NOMIC_DOCLING_ARTIFACTS
        ? makeDoclingLayout(process.env.NOMIC_DOCLING_PYTHON ?? "python3", process.env.NOMIC_DOCLING_ARTIFACTS) : undefined;
    const provider = config.provider ?? makeProvider(config, makeNomicIndexStore(db, config.dataDir, docling));
    const entitiesAvailable = (await db.execute(sql`SELECT name FROM _goodpoint_migrations WHERE name='0007_entities.sql'`)).length > 0;
    const entityQueue = entitiesAvailable ? makeEntityQueue(db, config.entityNer ?? makeEntityNer(provider.mock), provider.mock) : null;
    const preparing = new Set<Promise<void>>(), preparationController = new AbortController();
    const prepareDocument = !config.provider && provider.documentSearch ? (document: typeof documents.$inferSelect) => {
        const signal = AbortSignal.any([preparationController.signal, AbortSignal.timeout(660000)]);
        const task = provider.documentSearch!.prepare(document, document.id, signal).then(() => {}).catch(() => {
            if (!preparationController.signal.aborted) console.warn("Local document indexing pending or failed; retry on search", { documentId: document.id });
        }).finally(() => preparing.delete(task));
        preparing.add(task);
    } : undefined;
    const app = express();
    app.disable("x-powered-by");
    app.use(helmet({ crossOriginResourcePolicy: { policy: "same-site" } }));
    app.use((req, res, next) => {
        const host = req.get("host") ?? "";
        if (!/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host)) {
            next(new ApiError(403, "HOST_DENIED", "Only loopback hosts are allowed"));
            return;
        }
        const origin = req.get("origin");
        if (origin && origin !== config.origin) {
            next(new ApiError(403, "ORIGIN_DENIED", "Origin not allowed"));
            return;
        }
        if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && req.get("x-local-client") !== "labasad") {
            next(new ApiError(403, "CLIENT_HEADER_REQUIRED", "Missing local client header"));
            return;
        }
        next();
    });
    app.use(cors({ origin: config.origin, methods: ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"], allowedHeaders: ["Content-Type", "X-Local-Client"], exposedHeaders: ["Content-Range", "Accept-Ranges"] }));
    app.use(express.json({ limit: "128kb" }));
    app.use("/api", rateLimit({ windowMs: 60000, limit: 1200, standardHeaders: "draft-8", legacyHeaders: false }));
    app.use("/api/research", rateLimit({ windowMs: 60000, limit: 6, standardHeaders: "draft-8", legacyHeaders: false,
        skip: req => req.method !== "POST" }));
    app.get("/api/health", (_, res) => res.set("Cache-Control", "no-store").json({ status: "ok", mode: provider.mock ? "mock" : "live", localDocumentSearch: !provider.mock && !!provider.documentSearch }));
    app.use("/api", libraryRoutes(db, config.dataDir, prepareDocument, entitiesAvailable ? { mock: provider.mock } : undefined), annotationRoutes(db), readerAnnotationRoutes(db, config.dataDir), researchRoutes(db, provider), entityRoutes(db, entitiesAvailable));
    app.use((_, res) => res.status(404).json({ error: { code: "NOT_FOUND", message: "Endpoint not found" } }));
    app.use(errorHandler);
    return { app, db, async close() {
        clearInterval(sweep);
        await entityQueue?.close();
        preparationController.abort();
        await Promise.allSettled([...preparing]);
        await maintenance;
        await close();
    } };
}
