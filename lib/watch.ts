import { and, asc, desc, eq, gt, inArray, isNull, ne } from "drizzle-orm";
import { db } from "./db";
import { exerciseLibrary, exercises, sessions, setLogs, users, weightLogs, workouts } from "./schema";
import { resolveExercise } from "./library";
import { ownsSession, ownsWorkout } from "./access";
import { DAYS, isDueOn, israelDateKey } from "./days";
import { loadMoves, movesByWorkout } from "./moves";
import { userForSecret } from "./users";
import { buildSteps, nextStepIndex } from "./watchSteps";
import { RESUME_WINDOW_MS, findOrCreateSession, finishSessionAt, setSessionWeight, setSetDone } from "./sessions";

/* Data layer behind /api/watch/*. Every function is scoped to one user. */

export class WatchError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/** The user whose WATCH_SECRET_<USERNAME> matches the request's "Authorization: Bearer …" header. */
export async function watchUser(req: Request) {
  const m = (req.headers.get("authorization") ?? "").match(/^Bearer\s+(\S+)$/i);
  if (!m) return undefined;
  const list = await db().select({ id: users.id, username: users.username, name: users.name }).from(users);
  return userForSecret("WATCH_SECRET", m[1], list);
}

/** Workouts with today's first, plus an unfinished session from the last 12 hours to resume. */
export async function watchHome(userId: number, now: Date = new Date()) {
  const ws = await db()
    .select({ id: workouts.id, name: workouts.name, dayOfWeek: workouts.dayOfWeek })
    .from(workouts)
    .where(and(eq(workouts.userId, userId), eq(workouts.archived, false)))
    .orderBy(asc(workouts.id));
  // "today" counts one-off moves: a session moved to today shows, one moved away from today doesn't.
  const todayKey = israelDateKey(now);
  const moves = movesByWorkout(await loadMoves(ws.map((w) => w.id), todayKey));
  const list = ws
    .map((w) => ({
      id: w.id,
      name: w.name,
      day: w.dayOfWeek == null ? null : DAYS[w.dayOfWeek],
      today: isDueOn(w.dayOfWeek, moves.get(w.id) ?? [], todayKey),
    }))
    .sort((a, b) => Number(b.today) - Number(a.today));

  const [open] = await db()
    .select({ id: sessions.id, workoutId: sessions.workoutId, name: workouts.name, startedAt: sessions.startedAt })
    .from(sessions)
    .innerJoin(workouts, eq(workouts.id, sessions.workoutId))
    .where(
      and(
        eq(workouts.userId, userId),
        isNull(sessions.finishedAt),
        gt(sessions.startedAt, new Date(now.getTime() - RESUME_WINDOW_MS)),
      ),
    )
    .orderBy(desc(sessions.startedAt))
    .limit(1);

  return {
    workouts: list,
    openSession: open ? { id: open.id, workoutId: open.workoutId, name: open.name, startedAt: open.startedAt.toISOString() } : null,
  };
}

export async function watchStart(userId: number, workoutId: number) {
  if (!(await ownsWorkout(userId, workoutId))) throw new WatchError(404, "workout not found");
  return { sessionId: await findOrCreateSession(workoutId) };
}

async function requireOwnSession(userId: number, sessionId: number) {
  if (!(await ownsSession(userId, sessionId))) throw new WatchError(404, "session not found");
}

/** Everything the watch needs for one session: the ordered steps, what's done, and the weight per exercise. */
export async function watchSession(userId: number, sessionId: number) {
  const [s] = await db()
    .select({ id: sessions.id, workoutId: sessions.workoutId, name: workouts.name, startedAt: sessions.startedAt, finishedAt: sessions.finishedAt })
    .from(sessions)
    .innerJoin(workouts, eq(workouts.id, sessions.workoutId))
    .where(and(eq(sessions.id, sessionId), eq(workouts.userId, userId)));
  if (!s) throw new WatchError(404, "session not found");

  const [exs, doneRows, weightRows] = await Promise.all([
    db().select().from(exercises).where(and(eq(exercises.workoutId, s.workoutId), eq(exercises.archived, false))).orderBy(asc(exercises.position)),
    db().select().from(setLogs).where(eq(setLogs.sessionId, sessionId)),
    db().select().from(weightLogs).where(eq(weightLogs.sessionId, sessionId)),
  ]);

  // Most recent weight per exercise from earlier sessions, as the suggestion.
  const ids = exs.map((e) => e.id);
  const prevRows = ids.length
    ? await db()
        .select({ exerciseId: weightLogs.exerciseId, weight: weightLogs.weight })
        .from(weightLogs)
        .innerJoin(sessions, eq(sessions.id, weightLogs.sessionId))
        .where(and(inArray(weightLogs.exerciseId, ids), ne(weightLogs.sessionId, sessionId)))
        .orderBy(desc(sessions.startedAt))
    : [];
  const prev = new Map<number, string>();
  for (const r of prevRows) if (!prev.has(r.exerciseId)) prev.set(r.exerciseId, r.weight);
  const logged = new Map(weightRows.map((w) => [w.exerciseId, w.weight]));

  // Shared cues from the exercise library (rows not linked yet keep their own tip).
  const libIds = [...new Set(exs.map((e) => e.libraryId).filter((x): x is number => x != null))];
  const lib = libIds.length
    ? new Map((await db().select().from(exerciseLibrary).where(and(inArray(exerciseLibrary.id, libIds), eq(exerciseLibrary.userId, userId)))).map((l) => [l.id, l]))
    : new Map();
  const withCues = exs.map((e) => ({ ...e, tip: resolveExercise(e, e.libraryId != null ? lib.get(e.libraryId) : undefined).tip }));

  const num = (v: string | null | undefined) => (v == null ? null : Number(v));
  const done = new Set(doneRows.map((d) => `${d.exerciseId}-${d.setIndex}`));
  const steps = buildSteps(withCues).map((st) => {
    const e = exs.find((x) => x.id === st.exerciseId)!;
    return {
      ...st,
      done: done.has(st.key),
      weight: st.kind === "sets" ? num(logged.get(e.id) ?? prev.get(e.id) ?? e.defaultWeight) : null,
      weightLogged: logged.has(e.id),
    };
  });

  return {
    session: {
      id: s.id,
      workoutId: s.workoutId,
      name: s.name,
      startedAt: s.startedAt.toISOString(),
      finishedAt: s.finishedAt?.toISOString() ?? null,
    },
    steps,
    nextIndex: nextStepIndex(steps, done),
    doneCount: steps.filter((x) => x.done).length,
  };
}

export async function watchSetDone(userId: number, sessionId: number, exerciseId: number, setIndex: number, done: boolean) {
  await requireOwnSession(userId, sessionId);
  await requireExerciseInSession(sessionId, exerciseId);
  if (!Number.isInteger(setIndex) || setIndex < 0 || setIndex > 11) throw new WatchError(400, "invalid setIndex");
  await setSetDone(sessionId, exerciseId, setIndex, done);
}

export async function watchWeight(userId: number, sessionId: number, exerciseId: number, weight: string | number | null) {
  await requireOwnSession(userId, sessionId);
  await requireExerciseInSession(sessionId, exerciseId);
  return { weight: await setSessionWeight(sessionId, exerciseId, weight) };
}

export async function watchFinish(userId: number, sessionId: number) {
  await requireOwnSession(userId, sessionId);
  await finishSessionAt(sessionId);
}

/** The exercise must belong to the session's workout, so a token can't write into someone else's plan. */
async function requireExerciseInSession(sessionId: number, exerciseId: number) {
  if (!Number.isInteger(exerciseId)) throw new WatchError(400, "invalid exerciseId");
  const [row] = await db()
    .select({ id: exercises.id })
    .from(exercises)
    .innerJoin(sessions, eq(sessions.workoutId, exercises.workoutId))
    .where(and(eq(sessions.id, sessionId), eq(exercises.id, exerciseId)));
  if (!row) throw new WatchError(404, "exercise not in this session");
}
