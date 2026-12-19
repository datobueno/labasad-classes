// Test-only local backend for the self-running browser test. No external calls.
import { resolve } from "node:path";
import { createApp } from "../app.js";
import type { Provider } from "../services/providers.js";
import { z } from "zod";
const provider: Provider = {
    mock: false,
    async json(_system, raw, usage, signal) {
        const data = z.object({ question: z.string(), document: z.string(), evidence: z.array(z.unknown()).optional() }).passthrough().parse(raw);
        signal.throwIfAborted();
        if (data.question.includes("cancelar"))
            await new Promise<void>((resolve, reject) => {
                const timer = setTimeout(resolve, 30000);
                signal.addEventListener("abort", () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
            });
        usage.inputTokens += 100;
        usage.outputTokens += 30;
        if (!data.evidence)
            return { intent: "Public solar evidence", queries: [data.question.includes("sin resultados") ? "empty evidence" : "solar battery evidence"] };
        if (data.question.includes("cita inválida"))
            return { answer: "Referencia inventada [99]", citations: [99] };
        return data.evidence.length ? { answer: "El documento sobre energía solar coincide con la fuente recuperada [1].", citations: [1],
            sourceExplanations: [{ number: 1, explanation: "Las baterías compensan la intermitencia de la energía solar." }] }
            : { answer: "No hay evidencia externa suficiente para verificar el documento.", citations: [] };
    },
    async search(query, usage, signal) {
        signal.throwIfAborted();
        usage.searchCalls++;
        return query === "empty evidence" ? [] : [{ url: "https://example.com/solar-study", title: "Solar storage study", description: "Public evidence about solar batteries." }];
    },
    async scrape(hit, usage, signal) {
        signal.throwIfAborted();
        usage.scrapeCalls++;
        return { ...hit, siteName: "Solar Research", author: "Ana García", excerpt: "Battery storage can balance intermittent solar power." };
    },
};
const { app, close } = (await createApp({ databaseUrl: process.env.DATABASE_URL, dataDir: resolve(".validation/research-browser-data"), origin: "http://localhost:5187", mode: "live", provider }));
const server = app.listen(8797, "127.0.0.1", () => console.log("Research browser fixture: http://127.0.0.1:8797 (simulated providers)"));
for (const event of ["SIGINT", "SIGTERM"] as const)
    process.once(event, async () => (await server.close(() => { close(); process.exit(0); })));
