import { and, desc, eq, gt, isNull } from "drizzle-orm";
import { db } from "./db";
import { sessions, setLogs, weightLogs } from "./schema";

/* Session writes shared by the web app's server actions and the watch API.
   Callers check ownership first (lib/access.ts). */

/** An unfinished session younger than this is resumed instead of opening a new one. */
export const RESUME_WINDOW_MS = 12 * 3600_000;

/** Id of the open session for this workout from the last 12 hours, or a new session's id. */
export async function findOrCreateSession(workoutId: number, now: Date = new Date()) {
  const since = new Date(now.getTime() - RESUME_WINDOW_MS);
  const [open] = await db()
    .select({ id: sessions.id })
    .from(sessions)
    .where(and(eq(sessions.workoutId, workoutId), isNull(sessions.finishedAt), gt(sessions.startedAt, since)))
    .orderBy(desc(sessions.startedAt))
    .limit(1);
  if (open) return open.id;
  const [created] = await db().insert(sessions).values({ workoutId }).returning({ id: sessions.id });
  return created.id;
}

export async function setSetDone(sessionId: number, exerciseId: number, setIndex: number, done: boolean) {
  if (done) {
    await db().insert(setLogs).values({ sessionId, exerciseId, setIndex }).onConflictDoNothing();
  } else {
    await db()
      .delete(setLogs)
      .where(and(eq(setLogs.sessionId, sessionId), eq(setLogs.exerciseId, exerciseId), eq(setLogs.setIndex, setIndex)));
  }
}

/** "47,5" → 47.5. Empty, negative or non-numeric input → null (clears the logged weight). */
export function parseWeight(weight: string | number | null | undefined): number | null {
  if (weight == null) return null;
  const raw = String(weight).trim();
  if (raw === "") return null;
  const n = Number(raw.replace(",", "."));
  return Number.isFinite(n) && n >= 0 ? n : null;
}

export async function setSessionWeight(sessionId: number, exerciseId: number, weight: string | number | null | undefined) {
  const n = parseWeight(weight);
  if (n == null) {
    await db()
      .delete(weightLogs)
      .where(and(eq(weightLogs.sessionId, sessionId), eq(weightLogs.exerciseId, exerciseId)));
    return null;
  }
  await db()
    .insert(weightLogs)
    .values({ sessionId, exerciseId, weight: String(n) })
    .onConflictDoUpdate({
      target: [weightLogs.sessionId, weightLogs.exerciseId],
      set: { weight: String(n), updatedAt: new Date() },
    });
  return n;
}

export async function finishSessionAt(sessionId: number, now: Date = new Date()) {
  await db().update(sessions).set({ finishedAt: now }).where(eq(sessions.id, sessionId));
}

/** Restart a session's elapsed-time clock from `now`. Logged sets and weights are kept. */
export async function restartSessionClock(sessionId: number, now: Date = new Date()) {
  if (!Number.isInteger(sessionId) || sessionId <= 0) return { error: "invalid session" };
  const rows = await db()
    .update(sessions)
    .set({ startedAt: now })
    .where(eq(sessions.id, sessionId))
    .returning({ startedAt: sessions.startedAt });
  if (!rows.length) return { error: `session ${sessionId} not found` };
  return { startedAt: now.toISOString() };
}
