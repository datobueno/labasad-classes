import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { sql } from "drizzle-orm";
import type { Store } from "../db/index.js";
import { documents, folders, highlights, questions, highlightQuestions } from "../db/schema.js";
type Entry = {
    id: string;
    persistentId: string;
    name?: string;
    label?: string;
    children?: Entry[];
    document?: {
        title: string;
        authors: string;
        sections: {
            paragraphs: string[];
        }[];
    };
};
type Walkthrough = {
    initialDocumentId: string;
    library: Entry[];
    questions: {
        id: string;
        content: string;
    }[];
    highlights: {
        id: string;
        selectedText: string;
        startOffset: number;
        endOffset: number;
        page: number;
        color: string;
        note: string;
        isFavorite: boolean;
        questionIndexes: number[];
    }[];
};
// A durable marker prevents examples reappearing after the user edits or deletes them.
export async function seedWalkthrough(db: Store, dataDir: string) {
    const marker = resolve(dataDir, "walkthrough-v1.json");
    const fixture = JSON.parse(readFileSync(new URL("../../src/walkthrough.json", import.meta.url), "utf8")) as Walkthrough;
    const uploads = resolve(dataDir, "uploads");
    mkdirSync(uploads, { recursive: true });
    const timestamp = new Date().toISOString();
    const dates = { createdAt: timestamp, updatedAt: timestamp };
    let initialText = "";
    (await db.transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(708312450)`);
        const initialized = await tx.execute(sql`SELECT name FROM _goodpoint_migrations WHERE name='walkthrough-v1'`);
        if (initialized.length) return;
        async function insert(entries: Entry[], parentId: string | null) {
            for (const [position, entry] of entries.entries()) {
                if (entry.children) {
                    (await tx.insert(folders).values({ id: entry.persistentId, name: entry.name!, parentId, ...dates }).onConflictDoNothing());
                    (await insert(entry.children, entry.persistentId));
                }
                else {
                    const document = entry.document!;
                    const text = document.sections.flatMap(section => section.paragraphs).join("\n\n");
                    const filePath = entry.persistentId + ".txt";
                    // Existing originals are never overwritten, including after an interrupted seed.
                    if (!existsSync(resolve(uploads, filePath)))
                        writeFileSync(resolve(uploads, filePath), text, { flag: "wx" });
                    (await tx.insert(documents).values({
                        id: entry.persistentId, position, folderId: parentId, title: document.title, authors: document.authors,
                        filePath, mimeType: "text/plain", extractedText: text, pages: [{ page: 1, startOffset: 0, text }],
                        extractionStatus: "ready", size: Buffer.byteLength(text), ...dates,
                    }).onConflictDoNothing());
                    if (entry.persistentId === fixture.initialDocumentId)
                        initialText = text;
                }
            }
        }
        (await insert(fixture.library, null));
        for (const question of fixture.questions) {
            (await tx.insert(questions).values({ ...question, documentId: fixture.initialDocumentId, ...dates }).onConflictDoNothing());
        }
        for (const { questionIndexes, ...highlight } of fixture.highlights) {
            if (initialText.slice(highlight.startOffset, highlight.endOffset) !== highlight.selectedText)
                throw Error("Invalid walkthrough highlight offsets");
            (await tx.insert(highlights).values({ ...highlight, documentId: fixture.initialDocumentId, anchor: {
                    prefix: initialText.slice(Math.max(0, highlight.startOffset - 32), highlight.startOffset),
                    suffix: initialText.slice(highlight.endOffset, highlight.endOffset + 32),
                }, ...dates }).onConflictDoNothing());
            for (const index of questionIndexes) {
                (await tx.insert(highlightQuestions).values({ highlightId: highlight.id, questionId: fixture.questions[index].id }).onConflictDoNothing());
            }
        }
        await tx.execute(sql`INSERT INTO _goodpoint_migrations(name) VALUES ('walkthrough-v1')`);
    }));
    writeFileSync(marker, JSON.stringify({ version: 1, initializedAt: timestamp }) + "\n");
}
