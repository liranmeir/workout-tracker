import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createHmac } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { db } from "./db";
import { users } from "./schema";
import { normalizeUsername, passwordOk, safeEqual } from "./users";

const COOKIE = "wt_auth";
// Profile the logged-in user is currently viewing (one of the users they are guardian of).
const AS_COOKIE = "wt_as";

const cookieOpts = () => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/",
  maxAge: 60 * 60 * 24 * 365,
});

function sign(payload: string) {
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error("AUTH_SECRET is not set");
  return createHmac("sha256", secret).update(payload).digest("hex");
}
const signLogin = (userId: number) => sign(`workout-tracker:v2:${userId}`);
const signAs = (loginId: number, targetId: number) => sign(`workout-tracker:as:${loginId}:${targetId}`);

/** The logged-in user's id, or null. Cookie format: "<userId>.<hmac>". */
export async function currentUserId(): Promise<number | null> {
  const value = (await cookies()).get(COOKIE)?.value;
  const m = value?.match(/^(\d+)\.([0-9a-f]+)$/);
  if (!m) return null;
  const id = Number(m[1]);
  return safeEqual(m[2], signLogin(id)) ? id : null;
}

export async function isAuthed() {
  return (await currentUserId()) != null;
}

/** The logged-in user's own id, or redirects to /login. */
export async function requireLogin(): Promise<number> {
  const id = await currentUserId();
  if (id == null) redirect("/login");
  return id;
}

/** True when `loginId` is the guardian of `targetId`. */
async function isGuardianOf(loginId: number, targetId: number) {
  const [row] = await db()
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.id, targetId), eq(users.guardianId, loginId)));
  return !!row;
}

/**
 * The id whose data the app shows: the logged-in user, or a child profile they switched to.
 * Redirects to /login when not logged in.
 */
export async function requireUser(): Promise<number> {
  const loginId = await requireLogin();
  const value = (await cookies()).get(AS_COOKIE)?.value;
  const m = value?.match(/^(\d+)\.([0-9a-f]+)$/);
  if (!m) return loginId;
  const target = Number(m[1]);
  if (target === loginId || !safeEqual(m[2], signAs(loginId, target))) return loginId;
  return (await isGuardianOf(loginId, target)) ? target : loginId;
}

/** Switch to a profile the logged-in user is guardian of; their own id switches back. */
export async function switchProfile(targetId: number) {
  const loginId = await requireLogin();
  const jar = await cookies();
  if (targetId === loginId) {
    jar.delete(AS_COOKIE);
    return true;
  }
  if (!Number.isInteger(targetId) || !(await isGuardianOf(loginId, targetId))) return false;
  jar.set(AS_COOKIE, `${targetId}.${signAs(loginId, targetId)}`, cookieOpts());
  return true;
}

export async function requireAdmin(): Promise<number> {
  const loginId = await requireLogin();
  const [row] = await db().select({ isAdmin: users.isAdmin }).from(users).where(eq(users.id, loginId));
  if (!row?.isAdmin) redirect("/");
  return loginId;
}

export async function signIn(username: string, password: string) {
  const u = normalizeUsername(username);
  if (!u || !password) return false;
  const [user] = await db()
    .select({ id: users.id, username: users.username, passwordHash: users.passwordHash })
    .from(users)
    .where(eq(users.username, u));
  if (!user || !passwordOk(user, password)) return false;
  const jar = await cookies();
  jar.set(COOKIE, `${user.id}.${signLogin(user.id)}`, cookieOpts());
  jar.delete(AS_COOKIE);
  return true;
}

export async function signOut() {
  const jar = await cookies();
  jar.delete(COOKIE);
  jar.delete(AS_COOKIE);
}
