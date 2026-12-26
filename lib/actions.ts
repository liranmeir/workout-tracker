"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "./db";
import { sessions, workouts } from "./schema";
import { requireAdmin, requireUser, signIn, signOut, switchProfile } from "./auth";
import { createUser, regenerateMcpKey, setGuardian, setUserPassword } from "./admin";
import { ownsSession, ownsWorkout } from "./access";
import { upsertWorkout, type WorkoutInput } from "./workouts";
import { resolveSuggestion, updateLibraryEntry, type SuggestionAction } from "./library";
import { findOrCreateSession, finishSessionAt, restartSessionClock, setSessionWeight, setSetDone } from "./sessions";

/* ---------- auth ---------- */

export async function loginAction(_: unknown, form: FormData) {
  const ok = await signIn(String(form.get("username") ?? ""), String(form.get("password") ?? ""));
  if (!ok) return { error: "שם משתמש או סיסמה שגויים" };
  redirect("/");
}

export async function logoutAction() {
  await signOut();
  redirect("/login");
}

/* ---------- sessions ---------- */

async function requireSession(sessionId: number) {
  const userId = await requireUser();
  if (!(await ownsSession(userId, sessionId))) throw new Error("session not found");
}

async function requireWorkout(workoutId: number) {
  const userId = await requireUser();
  if (!(await ownsWorkout(userId, workoutId))) throw new Error("workout not found");
}

export async function startSession(workoutId: number) {
  await requireWorkout(workoutId);
  const id = await findOrCreateSession(workoutId);
  redirect(`/sessions/${id}`);
}

export async function toggleSet(sessionId: number, exerciseId: number, setIndex: number, done: boolean) {
  await requireSession(sessionId);
  await setSetDone(sessionId, exerciseId, setIndex, done);
}

export async function saveWeight(sessionId: number, exerciseId: number, weight: string) {
  await requireSession(sessionId);
  await setSessionWeight(sessionId, exerciseId, weight);
}

export async function finishSession(sessionId: number) {
  await requireSession(sessionId);
  await finishSessionAt(sessionId);
  revalidatePath("/");
  revalidatePath("/history");
  redirect("/history");
}

export async function restartTimer(sessionId: number) {
  await requireSession(sessionId);
  const res = await restartSessionClock(sessionId);
  revalidatePath(`/sessions/${sessionId}`);
  return res;
}

export async function reopenSession(sessionId: number) {
  await requireSession(sessionId);
  await db().update(sessions).set({ finishedAt: null }).where(eq(sessions.id, sessionId));
  revalidatePath(`/sessions/${sessionId}`);
}

export async function deleteSession(sessionId: number) {
  await requireSession(sessionId);
  await db().delete(sessions).where(eq(sessions.id, sessionId));
  revalidatePath("/history");
  revalidatePath("/");
}

/* ---------- workouts ---------- */

export type { ExerciseInput, WorkoutInput } from "./workouts";

export async function saveWorkout(input: WorkoutInput) {
  const userId = await requireUser();
  const res = await upsertWorkout(input, userId);
  if ("error" in res) return res;
  revalidatePath("/");
  redirect("/");
}

export async function archiveWorkout(workoutId: number) {
  await requireWorkout(workoutId);
  await db().update(workouts).set({ archived: true }).where(eq(workouts.id, workoutId));
  revalidatePath("/");
  redirect("/");
}

/* ---------- exercise library ---------- */

export async function saveLibraryExercise(libraryId: number, input: { tip: string; mediaId: string; shortUrl: string }) {
  const userId = await requireUser();
  const res = await updateLibraryEntry(userId, { id: libraryId }, input);
  if ("error" in res) return { error: res.error };
  revalidatePath("/exercises");
  return { ok: true as const, shortUrl: res.entry.shortUrl ?? "", tip: res.entry.tip ?? "", mediaId: res.entry.mediaId ?? "" };
}

/** Accept, replace (with a pasted link) or skip a suggested Short. */
export async function actOnSuggestion(libraryId: number, a: SuggestionAction) {
  const userId = await requireUser();
  const res = await resolveSuggestion(userId, libraryId, a);
  if ("error" in res) return { error: res.error };
  revalidatePath("/exercises");
  return { ok: true as const, shortUrl: res.entry.shortUrl ?? "" };
}

/** Save just an exercise's Shorts link (one tap from the library list). */
export async function saveShortUrl(libraryId: number, url: string) {
  const userId = await requireUser();
  const res = await updateLibraryEntry(userId, { id: libraryId }, { shortUrl: url });
  if ("error" in res) return { error: res.error };
  revalidatePath("/exercises");
  return { ok: true as const, shortUrl: res.entry.shortUrl ?? "" };
}

/* ---------- profiles ---------- */

export async function switchProfileAction(userId: number) {
  await switchProfile(userId);
  revalidatePath("/", "layout");
  redirect("/");
}

/* ---------- admin ---------- */

type AdminState = { error?: string; ok?: string } | null;

const toId = (v: FormDataEntryValue | null) => {
  const n = Number(v);
  return v != null && v !== "" && Number.isInteger(n) ? n : null;
};

export async function adminCreateUser(_: AdminState, form: FormData): Promise<AdminState> {
  await requireAdmin();
  const res = await createUser({
    username: String(form.get("username") ?? ""),
    name: String(form.get("name") ?? ""),
    password: String(form.get("password") ?? ""),
    guardianId: toId(form.get("guardianId")),
  });
  if ("error" in res) return { error: res.error };
  revalidatePath("/admin");
  return { ok: "המשתמש נוצר" };
}

export async function adminSetPassword(_: AdminState, form: FormData): Promise<AdminState> {
  await requireAdmin();
  const userId = toId(form.get("userId"));
  if (userId == null) return { error: "משתמש לא נמצא" };
  const res = await setUserPassword(userId, String(form.get("password") ?? ""));
  if ("error" in res) return { error: res.error };
  revalidatePath("/admin");
  return { ok: "הסיסמה עודכנה" };
}

export async function adminSetGuardian(_: AdminState, form: FormData): Promise<AdminState> {
  await requireAdmin();
  const userId = toId(form.get("userId"));
  if (userId == null) return { error: "משתמש לא נמצא" };
  const res = await setGuardian(userId, toId(form.get("guardianId")));
  if ("error" in res) return { error: res.error };
  revalidatePath("/admin");
  return { ok: "נשמר" };
}

/** Returns the new key once; the page shows it as a full MCP URL. */
export async function adminRegenerateMcp(userId: number) {
  await requireAdmin();
  const key = await regenerateMcpKey(userId);
  revalidatePath("/admin");
  return key;
}
