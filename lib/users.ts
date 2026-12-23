import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

/**
 * Users live in the `users` table. Their login password and MCP key are stored there as hashes
 * (set from the admin page). Until a user has a DB value, the old env vars still work:
 *   APP_PASSWORD_<USERNAME>  – login password
 *   MCP_SECRET_<USERNAME>    – secret in the MCP URL (/api/mcp/<secret>)
 *   WATCH_SECRET_<USERNAME>  – bearer token the watch app sends to /api/watch/* (env only, works for any user in the table)
 * The original user ("liran") also falls back to the old unsuffixed APP_PASSWORD / MCP_SECRET.
 */
export const LEGACY_USER = "liran";

export type Credential = "APP_PASSWORD" | "MCP_SECRET" | "WATCH_SECRET";
type Env = Record<string, string | undefined>;

export function normalizeUsername(u: string | null | undefined) {
  return (u ?? "").trim().toLowerCase();
}

export function credentialFor(kind: Credential, username: string, env: Env = process.env) {
  const u = normalizeUsername(username);
  if (!/^[a-z0-9_]+$/.test(u)) return undefined;
  // The unsuffixed fallback predates multi-user and only exists for the original two credentials.
  const legacy = u === LEGACY_USER && kind !== "WATCH_SECRET" ? env[kind] : undefined;
  const v = env[`${kind}_${u.toUpperCase()}`] || legacy;
  return v || undefined;
}

export function safeEqual(a: string, b: string) {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

/* ---------- password hashing (scrypt, no extra dependency) ---------- */

export function hashPassword(password: string, salt = randomBytes(16)) {
  const hash = scryptSync(password, salt, 32);
  return `scrypt$${salt.toString("base64url")}$${hash.toString("base64url")}`;
}

export function verifyPassword(password: string, stored: string) {
  const [alg, salt, hash] = stored.split("$");
  if (alg !== "scrypt" || !salt || !hash) return false;
  const expected = Buffer.from(hash, "base64url");
  const actual = scryptSync(password, Buffer.from(salt, "base64url"), expected.length || 32);
  return expected.length > 0 && actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** A DB hash wins; without one the user's env password (if any) is accepted. */
export function passwordOk(
  user: { username: string; passwordHash?: string | null },
  password: string,
  env: Env = process.env,
) {
  if (!password) return false;
  if (user.passwordHash) return verifyPassword(password, user.passwordHash);
  const expected = credentialFor("APP_PASSWORD", user.username, env);
  return !!expected && safeEqual(password, expected);
}

/** Which user (if any) owns this env secret of the given kind. Secrets shorter than 24 chars are ignored. */
export function userForSecret<U extends { username: string }>(
  kind: Exclude<Credential, "APP_PASSWORD">,
  key: string,
  list: U[],
  env: Env = process.env,
): U | undefined {
  if (!key) return undefined;
  return list.find((u) => {
    const secret = credentialFor(kind, u.username, env);
    return !!secret && secret.length >= 24 && safeEqual(key, secret);
  });
}

/* ---------- MCP keys ---------- */

/** MCP keys are random, so a plain SHA-256 is enough and lets us look the user up by hash. */
export function hashMcpKey(key: string) {
  return createHash("sha256").update(key).digest("hex");
}

export function newMcpKey() {
  return randomBytes(24).toString("base64url"); // 32 chars
}

/** Which user (if any) owns this MCP URL key. Keys/secrets shorter than 24 chars are ignored. */
export function userForMcpKey<U extends { username: string; mcpKeyHash?: string | null }>(
  key: string,
  list: U[],
  env: Env = process.env,
): U | undefined {
  if (key.length < 24) return undefined;
  const h = hashMcpKey(key);
  const byHash = list.find((u) => !!u.mcpKeyHash && safeEqual(h, u.mcpKeyHash));
  if (byHash) return byHash;
  // A generated key replaces the env secret.
  return userForSecret("MCP_SECRET", key, list.filter((u) => !u.mcpKeyHash), env);
}

/* ---------- admin input ---------- */

export type NewUserInput = { username: string; name: string; password: string; guardianId?: number | null };

export function validateNewUser(input: NewUserInput, taken: string[]) {
  const username = normalizeUsername(input.username);
  const name = input.name.trim();
  if (!/^[a-z0-9_]{2,20}$/.test(username)) return { error: "שם משתמש: 2–20 אותיות באנגלית, ספרות או _" };
  if (taken.includes(username)) return { error: "שם המשתמש תפוס" };
  if (!name) return { error: "חסר שם תצוגה" };
  const pw = validatePassword(input.password);
  if (pw) return { error: pw };
  return { value: { username, name, password: input.password, guardianId: input.guardianId ?? null } };
}

export function validatePassword(password: string) {
  return password.length < 6 ? "סיסמה: לפחות 6 תווים" : null;
}
