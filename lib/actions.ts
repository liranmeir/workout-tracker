"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "./db";
import { sessions, workouts } from "./schema";
import { requireUser, signIn, signOut } from "./auth";
import { ownsSession, ownsWorkout } from "./access";
import { upsertWorkout, type WorkoutInput } from "./workouts";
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
