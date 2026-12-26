import { and, eq, notInArray } from "drizzle-orm";
import { db } from "./db";
import { exercises, workouts, type LibraryEntry } from "./schema";
import { cleanMediaId, ensureLibrary, entryFor, entryPatch, legacyTip, linkShared, mergeShared, sharedLibrary, syncLegacy } from "./library";

export type ExerciseInput = {
  id?: number;
  section: string;
  name: string;
  kind: "sets" | "check";
  sets: number;
  reps: string;
  pair: string;
  defaultWeight: string;
  /** Shared with every workout that has this exercise (the library). Undefined = keep what's saved. */
  tip?: string;
  mediaId?: string;
  shortUrl?: string;
  /** Extra cues for this workout only. Undefined = keep what's saved. */
  note?: string;
};

export type WorkoutInput = {
  id?: number;
  name: string;
  dayOfWeek: number | null;
  note: string;
  exercises: ExerciseInput[];
};

const clean = (s: string | undefined | null) => (s ?? "").trim();
const orNull = (s: string | undefined | null) => clean(s) || null;

/** Create or update a workout and its exercises. Shared by the UI and the MCP server. */
export async function upsertWorkout(input: WorkoutInput, userId: number): Promise<{ id: number } | { error: string }> {
  const name = clean(input.name);
  if (!name) return { error: "צריך שם לאימון" };
  const rows = input.exercises.filter((e) => clean(e.name));
  if (rows.length === 0) return { error: "צריך לפחות תרגיל אחד" };

  const patches = [];
  for (const e of rows) {
    const p = entryPatch({ tip: e.tip, mediaId: e.mediaId, shortUrl: e.shortUrl });
    if ("error" in p) return p;
    patches.push(p.patch);
  }

  const day = input.dayOfWeek != null && input.dayOfWeek >= 0 && input.dayOfWeek <= 6 ? input.dayOfWeek : null;
  let workoutId = input.id;
  if (workoutId) {
    const [found] = await db().select({ id: workouts.id }).from(workouts).where(and(eq(workouts.id, workoutId), eq(workouts.userId, userId)));
    if (!found) return { error: `workout ${workoutId} not found` };
    await db()
      .update(workouts)
      .set({ name, dayOfWeek: day, note: orNull(input.note), archived: false })
      .where(and(eq(workouts.id, workoutId), eq(workouts.userId, userId)));
  } else {
    workoutId = (
      await db().insert(workouts).values({ userId, name, dayOfWeek: day, note: orNull(input.note) }).returning({ id: workouts.id })
    )[0].id;
  }

  const own = await ensureLibrary(userId);
  const shared = await sharedLibrary(userId);
  await linkShared(own, shared);
  const sharedById = new Map([...shared.values()].map((s) => [s.id, s]));
  const lib = new Map([...own.values()].map((l) => [l.name, l]));

  // Rows without an id reuse an existing exercise with the same name, so history stays linked.
  const existing = await db()
    .select({ id: exercises.id, name: exercises.name, note: exercises.note })
    .from(exercises)
    .where(and(eq(exercises.workoutId, workoutId), eq(exercises.archived, false)));
  const byName = new Map(existing.map((e) => [e.name, e.id]));
  const validIds = new Set(existing.map((e) => e.id));
  const notes = new Map(existing.map((e) => [e.id, e.note]));

  const keep: number[] = [];
  const changed = new Map<number, LibraryEntry>();
  for (const [i, e] of rows.entries()) {
    const w = clean(e.defaultWeight).replace(",", ".");
    const exName = clean(e.name);
    const { entry: raw, changed: didChange } = await entryFor(userId, lib, exName, patches[i], shared);
    if (didChange) changed.set(raw.id, raw);
    const entry = mergeShared(raw, raw.sharedId != null ? sharedById.get(raw.sharedId) : null);
    const id = e.id ?? byName.get(exName);
    const isUpdate = !!id && (validIds.has(id) || !!e.id);
    const note = e.note !== undefined ? orNull(e.note) : isUpdate ? (notes.get(id!) ?? null) : null;
    const values = {
      workoutId,
      section: clean(e.section) || "חלק עיקרי",
      name: exName,
      kind: e.kind === "check" ? "check" : "sets",
      sets: e.kind === "check" ? 1 : Math.min(Math.max(Math.round(Number(e.sets) || 1), 1), 12),
      reps: clean(e.reps),
      pair: orNull(e.pair),
      defaultWeight: w && Number.isFinite(Number(w)) ? w : null,
      libraryId: entry.id,
      note,
      // Legacy copy for older deploys / rollback.
      tip: legacyTip(entry.tip, note, entry.shortUrl),
      mediaId: cleanMediaId(entry.mediaId),
      position: i,
      archived: false,
    };
    if (isUpdate) {
      await db().update(exercises).set(values).where(and(eq(exercises.id, id!), eq(exercises.workoutId, workoutId)));
      keep.push(id!);
    } else {
      keep.push((await db().insert(exercises).values(values).returning({ id: exercises.id }))[0].id);
    }
  }
  // Removed rows are archived, not deleted, so past sessions keep their data.
  await db()
    .update(exercises)
    .set({ archived: true })
    .where(and(eq(exercises.workoutId, workoutId), notInArray(exercises.id, keep)));

  // Other workouts with an edited exercise get the new shared tip/demo in their legacy copy too.
  await syncLegacy([...changed.values()]);

  return { id: workoutId };
}
