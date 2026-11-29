"use server";

import { and, eq, gt, isNull, desc } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "./db";
import { sessions, setLogs, weightLogs, workouts } from "./schema";
import { requireAdmin, requireUser, signIn, signOut, switchProfile } from "./auth";
import { createUser, regenerateMcpKey, setGuardian, setUserPassword } from "./admin";
import { ownsSession, ownsWorkout } from "./access";
import { upsertWorkout, type WorkoutInput } from "./workouts";
import { restartSessionClock } from "./sessions";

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
  // Resume an unfinished session from the last 12 hours instead of opening a new one.
  const since = new Date(Date.now() - 12 * 3600_000);
  const [open] = await db()
    .select({ id: sessions.id })
    .from(sessions)
    .where(and(eq(sessions.workoutId, workoutId), isNull(sessions.finishedAt), gt(sessions.startedAt, since)))
    .orderBy(desc(sessions.startedAt))
    .limit(1);
  const id =
    open?.id ??
    (await db().insert(sessions).values({ workoutId }).returning({ id: sessions.id }))[0].id;
  redirect(`/sessions/${id}`);
}

export async function toggleSet(sessionId: number, exerciseId: number, setIndex: number, done: boolean) {
  await requireSession(sessionId);
  if (done) {
    await db().insert(setLogs).values({ sessionId, exerciseId, setIndex }).onConflictDoNothing();
  } else {
    await db()
      .delete(setLogs)
      .where(and(eq(setLogs.sessionId, sessionId), eq(setLogs.exerciseId, exerciseId), eq(setLogs.setIndex, setIndex)));
  }
}

export async function saveWeight(sessionId: number, exerciseId: number, weight: string) {
  await requireSession(sessionId);
  const n = Number(weight.replace(",", "."));
  if (weight.trim() === "" || !Number.isFinite(n) || n < 0) {
    await db()
      .delete(weightLogs)
      .where(and(eq(weightLogs.sessionId, sessionId), eq(weightLogs.exerciseId, exerciseId)));
    return;
  }
  await db()
    .insert(weightLogs)
    .values({ sessionId, exerciseId, weight: String(n) })
    .onConflictDoUpdate({
      target: [weightLogs.sessionId, weightLogs.exerciseId],
      set: { weight: String(n), updatedAt: new Date() },
    });
}

export async function finishSession(sessionId: number) {
  await requireSession(sessionId);
  await db().update(sessions).set({ finishedAt: new Date() }).where(eq(sessions.id, sessionId));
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
