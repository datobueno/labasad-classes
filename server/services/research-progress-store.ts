import { and, eq, isNull, lte, or, sql } from "drizzle-orm";
import type { Store } from "../db/index.js";
import { research, researchProgress } from "../db/schema.js";
import { heartbeatStaleMs, initialProgress, type ResearchProgress } from "./research-progress.js";

export function progressRow(researchId: string, snapshot: ResearchProgress) {
  return { researchId, snapshot, heartbeatAt: snapshot.lastHeartbeatAt, deadlineAt: snapshot.deadlineAt };
}

export async function persistProgress(db: Store, researchId: string, snapshot: ResearchProgress) {
  // Reclaimed work must never resurrect its heartbeat or overwrite a terminal snapshot.
  await db.update(researchProgress).set(progressRow(researchId, snapshot)).where(and(
    eq(researchProgress.researchId, researchId),
    sql`EXISTS (SELECT 1 FROM ${research} WHERE ${research.id} = ${researchId} AND ${research.status} = 'pending')`,
  ));
}

/** Locks and rechecks leases so another server's healthy investigations remain untouched. */
export async function reconcileResearch(db: Store, now = Date.now()) {
  const timestamp = new Date(now).toISOString();
  const stale = new Date(now - heartbeatStaleMs).toISOString();
  // Legacy jobs have no lease. Wait out the maximum configured request lifetime.
  const legacyCutoff = new Date(now - 300000).toISOString();
  const candidates = await db.select({ id: research.id }).from(research)
    .leftJoin(researchProgress, eq(researchProgress.researchId, research.id))
    .where(and(eq(research.status, "pending"), or(
      lte(researchProgress.deadlineAt, timestamp), lte(researchProgress.heartbeatAt, stale),
      and(isNull(researchProgress.researchId), lte(research.createdAt, legacyCutoff)),
    )));
  for (const candidate of candidates) {
    await db.transaction(async tx => {
      const [job] = await tx.select().from(research).where(and(eq(research.id, candidate.id), eq(research.status, "pending"))).for("update");
      if (!job) return;
      const [row] = await tx.select().from(researchProgress).where(eq(researchProgress.researchId, job.id)).for("update");
      const expired = row && Date.parse(row.deadlineAt) <= now;
      const interrupted = row ? Date.parse(row.heartbeatAt) <= now - heartbeatStaleMs : Date.parse(job.createdAt) <= now - 300000;
      if (!expired && !interrupted) return;
      const error = expired ? "RESEARCH_TIMEOUT" : "RESEARCH_INTERRUPTED";
      const snapshot: ResearchProgress = { ...(row?.snapshot ?? initialProgress(300000, Date.parse(job.createdAt))),
        phase: expired ? "failed" : "interrupted", activeCalls: 0, queuedCalls: 0, waitingReason: null, retryAt: null };
      await tx.update(research).set({ status: "failed", error, updatedAt: timestamp }).where(eq(research.id, job.id));
      await tx.insert(researchProgress).values(progressRow(job.id, snapshot)).onConflictDoUpdate({
        target: researchProgress.researchId, set: progressRow(job.id, snapshot),
      });
    });
  }
}
