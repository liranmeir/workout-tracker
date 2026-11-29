import { asc, eq, or } from "drizzle-orm";
import { db } from "./db";
import { users } from "./schema";
import { credentialFor, hashMcpKey, hashPassword, newMcpKey, validateNewUser, validatePassword, type NewUserInput } from "./users";

export type UserRow = {
  id: number;
  username: string;
  name: string;
  isAdmin: boolean;
  guardianId: number | null;
  hasPassword: boolean;
  hasMcp: boolean;
};

/** All users for the admin page. Never returns hashes, only whether a credential exists (DB or env). */
export async function listUsers(env: Record<string, string | undefined> = process.env): Promise<UserRow[]> {
  const rows = await db()
    .select({
      id: users.id,
      username: users.username,
      name: users.name,
      isAdmin: users.isAdmin,
      guardianId: users.guardianId,
      passwordHash: users.passwordHash,
      mcpKeyHash: users.mcpKeyHash,
    })
    .from(users)
    .orderBy(asc(users.id));
  return rows.map((r) => ({
    id: r.id,
    username: r.username,
    name: r.name,
    isAdmin: r.isAdmin,
    guardianId: r.guardianId,
    hasPassword: !!r.passwordHash || !!credentialFor("APP_PASSWORD", r.username, env),
    hasMcp: !!r.mcpKeyHash || !!credentialFor("MCP_SECRET", r.username, env),
  }));
}

export async function createUser(input: NewUserInput) {
  const taken = (await db().select({ username: users.username }).from(users)).map((u) => u.username);
  const res = validateNewUser(input, taken);
  if ("error" in res) return res;
  const { username, name, password, guardianId } = res.value;
  const [row] = await db()
    .insert(users)
    .values({ username, name, passwordHash: hashPassword(password), guardianId })
    .returning({ id: users.id });
  return { id: row.id };
}

export async function setUserPassword(userId: number, password: string) {
  const err = validatePassword(password);
  if (err) return { error: err };
  await db().update(users).set({ passwordHash: hashPassword(password) }).where(eq(users.id, userId));
  return { ok: true as const };
}

/** Creates a new MCP key (the old one stops working) and returns it once; only its hash is stored. */
export async function regenerateMcpKey(userId: number) {
  const key = newMcpKey();
  await db().update(users).set({ mcpKeyHash: hashMcpKey(key) }).where(eq(users.id, userId));
  return key;
}

export async function setGuardian(userId: number, guardianId: number | null) {
  if (guardianId === userId) return { error: "משתמש לא יכול להיות האפוטרופוס של עצמו" };
  await db().update(users).set({ guardianId }).where(eq(users.id, userId));
  return { ok: true as const };
}

/** The logged-in user plus the profiles they are guardian of, for the profile switcher. */
export async function profilesFor(loginId: number) {
  const rows = await db()
    .select({ id: users.id, name: users.name, isAdmin: users.isAdmin, guardianId: users.guardianId })
    .from(users)
    .where(or(eq(users.id, loginId), eq(users.guardianId, loginId)))
    .orderBy(asc(users.id));
  const me = rows.find((r) => r.id === loginId);
  const profiles = [...(me ? [me] : []), ...rows.filter((r) => r.id !== loginId)].map(({ id, name }) => ({ id, name }));
  return { isAdmin: !!me?.isAdmin, profiles };
}
