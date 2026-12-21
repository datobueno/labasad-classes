import "dotenv/config";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { createApp } from "./app.js";
import { seedWalkthrough } from "./services/walkthrough.js";
import { initializeObservability } from "./services/observability.js";
const env = z.object({ DATABASE_URL: z.string().min(1), PORT: z.coerce.number().int().min(1024).max(65535).default(8787), FRONTEND_ORIGIN: z.string().url().default("http://localhost:5181"), DATA_DIR: z.string().optional(), RESEARCH_MODE: z.enum(["mock", "live"]).default("mock"), GROQ_API_KEY: z.string().optional(), FIRECRAWL_API_KEY: z.string().optional() }).parse(process.env);
// Migrate the retired Vite origin even when an older local environment still supplies it.
const frontendOrigin = env.FRONTEND_ORIGIN === "http://localhost:5173" ? "http://localhost:5181" : env.FRONTEND_ORIGIN;
const origin = new URL(frontendOrigin);
if (!["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname) || origin.origin !== frontendOrigin)
    throw Error("FRONTEND_ORIGIN must be a local origin");
const dataDir = env.DATA_DIR ? resolve(env.DATA_DIR) : fileURLToPath(new URL("../data/", import.meta.url));
const observability = initializeObservability();
const modelProvider = z.enum(["groq", "ollama"]).default("groq").parse(process.env.RESEARCH_MODEL_PROVIDER);
const documentSearch = z.enum(["nomic", "gpt-oss"]).default("nomic").parse(process.env.RESEARCH_DOCUMENT_SEARCH);
const { app, close, db } = (await createApp({ databaseUrl: env.DATABASE_URL, dataDir, origin: frontendOrigin, mode: env.RESEARCH_MODE, modelProvider, documentSearch, ollamaBaseUrl: process.env.OLLAMA_BASE_URL, groqKey: env.GROQ_API_KEY, firecrawlKey: env.FIRECRAWL_API_KEY }));
(await seedWalkthrough(db, dataDir));
const server = app.listen(env.PORT, "127.0.0.1", () => console.log("LABASAD API: http://127.0.0.1:" + env.PORT + " (" + env.RESEARCH_MODE + ") · Modelo: " + modelProvider + " · Frontend: " + frontendOrigin));
for (const event of ["SIGINT", "SIGTERM"] as const)
    process.once(event, () => server.close(async () => {
        await close();
        const timeout = setTimeout(() => process.exit(0), 5000);
        timeout.unref();
        await observability?.shutdown();
        clearTimeout(timeout);
        process.exit(0);
    }));
