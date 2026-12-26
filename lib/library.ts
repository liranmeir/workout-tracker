import { and, eq, inArray } from "drizzle-orm";
import { db } from "./db";
import { exerciseLibrary, exercises, workouts, type LibraryEntry } from "./schema";
import { canonicalVideoUrl } from "./youtube";

/*
 * The exercise library: one entry per exercise name per user, holding what is the same in every
 * workout (cues, demo GIF, Shorts link). Workouts keep their own sets/reps/pair/weight, plus an
 * optional per-workout note. Rows are linked by name; anything not linked yet (old rows, rows
 * written by an older deploy) is linked on the next read by ensureLibrary, without touching the
 * row's own tip/media_id, which stay as a legacy copy for rollback.
 */

export type LibraryFields = { tip: string | null; mediaId: string | null; shortUrl: string | null };

const VIDEO_LINE = /(?:youtube\.com|youtu\.be)\//i;
const VIDEO_URL = /https?:\/\/(?:www\.|m\.)?(?:youtube\.com|youtu\.be)\/[^\s]+/i;
const MEDIA_ID = /^[\w.()'-]+$/;

const lines = (s: string | null | undefined) =>
  (s ?? "")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

/** Splits a tip into its cue lines and the first YouTube link in it (e.g. a "סרטון הדגמה: <url>" line). */
export function splitTip(tip: string | null | undefined): { cues: string | null; videoUrl: string | null } {
  const cues = lines(tip).filter((l) => !VIDEO_LINE.test(l));
  const url = (tip ?? "").match(VIDEO_URL)?.[0] ?? null;
  return { cues: cues.join("\n") || null, videoUrl: (url && normalizeVideoUrl(url)) || null };
}

/**
 * A YouTube link in a canonical form: Shorts stay Shorts, anything else becomes a watch link.
 * Returns null for an empty value and undefined for something that isn't a YouTube link.
 */
export function normalizeVideoUrl(input: string | null | undefined): string | null | undefined {
  const s = (input ?? "").trim();
  if (!s) return null;
  return canonicalVideoUrl(s) ?? undefined;
}

export const cleanMediaId = (v: string | null | undefined) => {
  const s = (v ?? "").trim();
  return MEDIA_ID.test(s) ? s : null;
};

/** Cue lines of `tip` that the library's tip doesn't already have (kept as the row's own note). */
export function extraCues(tip: string | null | undefined, libraryTip: string | null | undefined): string | null {
  const have = new Set(lines(libraryTip));
  const extra = lines(splitTip(tip).cues).filter((l) => !have.has(l));
  return extra.join("\n") || null;
}

/** Library tip followed by the workout's own note, without repeating a line. */
export function composeTip(libraryTip: string | null | undefined, note: string | null | undefined): string | null {
  const out: string[] = [];
  for (const l of [...lines(libraryTip), ...lines(note)]) if (!out.includes(l)) out.push(l);
  return out.join("\n") || null;
}

/** The text written to exercises.tip so an older deploy still shows the cues and the video. */
export function legacyTip(libraryTip: string | null, note: string | null, shortUrl: string | null): string | null {
  const cues = composeTip(libraryTip, note);
  const video = shortUrl ? `סרטון הדגמה: ${shortUrl}` : null;
  return [cues, video].filter(Boolean).join("\n") || null;
}

type SourceRow = { id: number; name: string; tip: string | null; mediaId: string | null };

/**
 * What a new library entry gets from the workouts that already have the exercise:
 * the richest cues (longest; ties go to the newest row), the first demo and the first video found.
 */
export function planEntry(rows: SourceRow[]): LibraryFields {
  const sorted = [...rows].sort((a, b) => b.id - a.id);
  let tip: string | null = null;
  for (const r of sorted) {
    const c = splitTip(r.tip).cues;
    if (c && c.length > (tip?.length ?? 0)) tip = c;
  }
  const mediaId = sorted.map((r) => cleanMediaId(r.mediaId)).find(Boolean) ?? null;
  const shortUrl = sorted.map((r) => splitTip(r.tip).videoUrl).find(Boolean) ?? null;
  return { tip, mediaId, shortUrl };
}

/** Fields of an existing entry that are empty and that `plan` can fill (never overwrites). */
export function fillMissing(entry: LibraryFields, plan: LibraryFields): Partial<LibraryFields> {
  const patch: Partial<LibraryFields> = {};
  if (!entry.tip && plan.tip) patch.tip = plan.tip;
  if (!entry.mediaId && plan.mediaId) patch.mediaId = plan.mediaId;
  if (!entry.shortUrl && plan.shortUrl) patch.shortUrl = plan.shortUrl;
  return patch;
}

/** What the app shows for one workout exercise: the library's fields, or the row's own until it's linked. */
export function resolveExercise(
  e: { tip: string | null; mediaId: string | null; note?: string | null; libraryId?: number | null },
  entry: LibraryFields | undefined,
): LibraryFields & { note: string | null; sharedTip: string | null } {
  if (!entry) {
    const s = splitTip(e.tip);
    return { tip: s.cues, sharedTip: s.cues, note: null, mediaId: e.mediaId, shortUrl: s.videoUrl };
  }
  const note = e.note ?? null;
  return { tip: composeTip(entry.tip, note), sharedTip: entry.tip, note, mediaId: entry.mediaId, shortUrl: entry.shortUrl };
}

/** "gif" / "short" for each demo an entry is still missing. */
export const missingDemos = (e: LibraryFields) => [...(e.mediaId ? [] : ["gif"]), ...(e.shortUrl ? [] : ["short"])];

/* ---------- db ---------- */

/**
 * Makes sure every current exercise of this user is linked to a library entry with its name,
 * creating entries as needed. Returns the user's library by id.
 */
export async function ensureLibrary(userId: number): Promise<Map<number, LibraryEntry>> {
  const lib = await db().select().from(exerciseLibrary).where(eq(exerciseLibrary.userId, userId));
  const rows = await db()
    .select({ id: exercises.id, name: exercises.name, tip: exercises.tip, mediaId: exercises.mediaId, libraryId: exercises.libraryId })
    .from(exercises)
    .innerJoin(workouts, eq(workouts.id, exercises.workoutId))
    .where(and(eq(workouts.userId, userId), eq(exercises.archived, false)));

  const byId = new Map(lib.map((l) => [l.id, l]));
  const byName = new Map(lib.map((l) => [l.name, l]));
  // Unlinked, or renamed since it was linked (e.g. by an older deploy).
  const stale = rows.filter((r) => r.libraryId == null || byId.get(r.libraryId)?.name !== r.name);
  if (!stale.length) return byId;

  const groups = new Map<string, typeof stale>();
  for (const r of stale) groups.set(r.name, [...(groups.get(r.name) ?? []), r]);

  for (const [name, group] of groups) {
    const plan = planEntry(group);
    let entry = byName.get(name);
    if (!entry) {
      [entry] = await db().insert(exerciseLibrary).values({ userId, name, ...plan }).onConflictDoNothing().returning();
      // Lost a race with another request: read the entry it made.
      if (!entry) [entry] = await db().select().from(exerciseLibrary).where(and(eq(exerciseLibrary.userId, userId), eq(exerciseLibrary.name, name)));
      if (!entry) continue;
    } else {
      const patch = fillMissing(entry, plan);
      if (Object.keys(patch).length) {
        await db().update(exerciseLibrary).set(patch).where(eq(exerciseLibrary.id, entry.id));
        entry = { ...entry, ...patch };
      }
    }
    byId.set(entry.id, entry);
    byName.set(name, entry);
    for (const r of group) {
      await db()
        .update(exercises)
        .set({ libraryId: entry.id, note: extraCues(r.tip, entry.tip) })
        .where(eq(exercises.id, r.id));
    }
  }
  return byId;
}

/** Rewrites the legacy tip/media_id copy on every current row linked to these entries. */
export async function syncLegacy(entries: LibraryEntry[]) {
  if (!entries.length) return;
  const by = new Map(entries.map((e) => [e.id, e]));
  const rows = await db()
    .select({ id: exercises.id, libraryId: exercises.libraryId, note: exercises.note })
    .from(exercises)
    .where(and(inArray(exercises.libraryId, [...by.keys()]), eq(exercises.archived, false)));
  for (const r of rows) {
    const e = by.get(r.libraryId!)!;
    await db()
      .update(exercises)
      .set({ tip: legacyTip(e.tip, r.note, e.shortUrl), mediaId: e.mediaId })
      .where(eq(exercises.id, r.id));
  }
}

/**
 * Edit one library entry (shared by every workout that uses it). Undefined fields stay as they are;
 * an empty string clears. A video link inside the tip moves to shortUrl.
 */
export async function updateLibraryEntry(
  userId: number,
  ref: { id?: number; name?: string },
  input: EntryInput,
): Promise<{ entry: LibraryEntry } | { error: string }> {
  const p = entryPatch(input);
  if ("error" in p) return p;

  const lib = await ensureLibrary(userId);
  const want = ref.name?.trim();
  const entry = ref.id != null ? lib.get(ref.id) : [...lib.values()].find((e) => e.name === want);
  if (!entry) return { error: `exercise ${ref.id ?? want ?? ""} not found in the library` };

  const diff = changes(entry, p.patch);
  if (!Object.keys(diff).length) return { entry };
  await db()
    .update(exerciseLibrary)
    .set(diff)
    .where(and(eq(exerciseLibrary.id, entry.id), eq(exerciseLibrary.userId, userId)));
  const result = { ...entry, ...diff };
  await syncLegacy([result]);
  return { entry: result };
}

/** The user's library entries in use, each with the workouts that use it. */
export async function listLibrary(userId: number) {
  const lib = await ensureLibrary(userId);
  const rows = await db()
    .select({ exerciseId: exercises.id, libraryId: exercises.libraryId, workoutId: workouts.id, workout: workouts.name, note: exercises.note })
    .from(exercises)
    .innerJoin(workouts, eq(workouts.id, exercises.workoutId))
    .where(and(eq(workouts.userId, userId), eq(workouts.archived, false), eq(exercises.archived, false)));
  return [...lib.values()]
    .map((e) => ({ ...e, usedIn: rows.filter((r) => r.libraryId === e.id) }))
    .filter((e) => e.usedIn.length > 0)
    .sort((a, b) => a.name.localeCompare(b.name, "he"));
}

/** Library fields given with a workout exercise; undefined = keep what the library has. */
export type EntryInput = { tip?: string | null; mediaId?: string | null; shortUrl?: string | null };

/** Cleans the shared fields of one exercise input. Returns an error for a link that isn't YouTube. */
export function entryPatch(input: EntryInput): { patch: Partial<LibraryFields> } | { error: string } {
  const patch: Partial<LibraryFields> = {};
  if (input.tip !== undefined) {
    const s = splitTip(input.tip);
    patch.tip = s.cues;
    if (s.videoUrl && input.shortUrl === undefined) patch.shortUrl = s.videoUrl;
  }
  if (input.shortUrl !== undefined) {
    const url = normalizeVideoUrl(input.shortUrl);
    if (url === undefined) return { error: `קישור Shorts לא תקין: ${String(input.shortUrl).trim()}` };
    patch.shortUrl = url;
  }
  if (input.mediaId !== undefined) patch.mediaId = cleanMediaId(input.mediaId);
  return { patch };
}

const changes = (entry: LibraryFields, patch: Partial<LibraryFields>) =>
  Object.fromEntries(Object.entries(patch).filter(([k, v]) => entry[k as keyof LibraryFields] !== v)) as Partial<LibraryFields>;

/**
 * The library entry for an exercise name, created from `patch` if it's new, otherwise updated with it.
 * `byName` is the caller's cache of the user's library and is kept current.
 */
export async function entryFor(
  userId: number,
  byName: Map<string, LibraryEntry>,
  name: string,
  patch: Partial<LibraryFields>,
): Promise<{ entry: LibraryEntry; changed: boolean }> {
  const found = byName.get(name);
  if (!found) {
    const values = { userId, name, tip: patch.tip ?? null, mediaId: patch.mediaId ?? null, shortUrl: patch.shortUrl ?? null };
    let [entry] = await db().insert(exerciseLibrary).values(values).onConflictDoNothing().returning();
    if (!entry) [entry] = await db().select().from(exerciseLibrary).where(and(eq(exerciseLibrary.userId, userId), eq(exerciseLibrary.name, name)));
    byName.set(name, entry);
    return { entry, changed: false };
  }
  const diff = changes(found, patch);
  if (!Object.keys(diff).length) return { entry: found, changed: false };
  await db().update(exerciseLibrary).set(diff).where(eq(exerciseLibrary.id, found.id));
  const entry = { ...found, ...diff };
  byName.set(name, entry);
  return { entry, changed: true };
}

/** Finds an exercise's library entry by name (the key), falling back to its link. */
export function libraryLookup(lib: Map<number, LibraryEntry>) {
  const byName = new Map([...lib.values()].map((l) => [l.name, l]));
  return (e: { name: string; libraryId?: number | null }) => byName.get(e.name) ?? (e.libraryId != null ? lib.get(e.libraryId) : undefined);
}

/* ---------- suggested Shorts (watch, then accept / replace / skip) ---------- */

export type SuggestionAction = { action: "accept" } | { action: "dismiss" } | { action: "replace"; url: string };

/** What an entry's fields become after the user acts on its suggested Short. Pure, for tests. */
export function applySuggestion(
  entry: { shortUrl: string | null; suggestedShortUrl: string | null },
  a: SuggestionAction,
): { shortUrl: string | null; suggestedShortUrl: null } | { error: string } {
  if (a.action === "dismiss") return { shortUrl: entry.shortUrl, suggestedShortUrl: null };
  if (a.action === "accept") {
    if (!entry.suggestedShortUrl) return { error: "אין הצעה לתרגיל הזה" };
    return { shortUrl: entry.suggestedShortUrl, suggestedShortUrl: null };
  }
  const url = normalizeVideoUrl(a.url);
  if (!url) return { error: "צריך קישור של YouTube" };
  return { shortUrl: url, suggestedShortUrl: null };
}

async function findEntry(userId: number, ref: { id?: number; name?: string }) {
  const lib = await ensureLibrary(userId);
  const want = ref.name?.trim();
  return ref.id != null ? lib.get(ref.id) : [...lib.values()].find((e) => e.name === want);
}

/** Propose a Short for an exercise. It shows only in the library's review list until the user accepts it. */
export async function setSuggestion(userId: number, ref: { id?: number; name?: string }, url: string | null): Promise<{ entry: LibraryEntry } | { error: string }> {
  const clean = normalizeVideoUrl(url);
  if (clean === undefined) return { error: "קישור Shorts לא תקין (צריך קישור של YouTube)" };
  const entry = await findEntry(userId, ref);
  if (!entry) return { error: `exercise ${ref.id ?? ref.name ?? ""} not found in the library` };
  await db()
    .update(exerciseLibrary)
    .set({ suggestedShortUrl: clean })
    .where(and(eq(exerciseLibrary.id, entry.id), eq(exerciseLibrary.userId, userId)));
  return { entry: { ...entry, suggestedShortUrl: clean } };
}

/** Accept, replace or skip an exercise's suggested Short. Accepting or replacing saves it for every workout. */
export async function resolveSuggestion(userId: number, id: number, a: SuggestionAction): Promise<{ entry: LibraryEntry } | { error: string }> {
  if (a.action === "replace" && !normalizeVideoUrl(a.url)) return { error: "צריך קישור של YouTube" };
  const entry = await findEntry(userId, { id });
  if (!entry) return { error: `exercise ${id} not found in the library` };
  const next = applySuggestion(entry, a);
  if ("error" in next) return next;
  await db()
    .update(exerciseLibrary)
    .set(next)
    .where(and(eq(exerciseLibrary.id, entry.id), eq(exerciseLibrary.userId, userId)));
  const result = { ...entry, ...next };
  if (result.shortUrl !== entry.shortUrl) await syncLegacy([result]);
  return { entry: result };
}
