import { timingSafeEqual } from "node:crypto";

/**
 * Users live in the `users` table; their secrets live in env vars so nothing secret is in the repo:
 *   APP_PASSWORD_<USERNAME>  – login password
 *   MCP_SECRET_<USERNAME>    – secret in the MCP URL (/api/mcp/<secret>)
 *   WATCH_SECRET_<USERNAME>  – bearer token the watch app sends to /api/watch/*
 * The original user ("liran") also falls back to the old unsuffixed APP_PASSWORD / MCP_SECRET.
 */
export const LEGACY_USER = "liran";

export type Credential = "APP_PASSWORD" | "MCP_SECRET" | "WATCH_SECRET";

export function normalizeUsername(u: string | null | undefined) {
  return (u ?? "").trim().toLowerCase();
}

export function credentialFor(kind: Credential, username: string, env: Record<string, string | undefined> = process.env) {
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

export function passwordOk(username: string, password: string, env: Record<string, string | undefined> = process.env) {
  const expected = credentialFor("APP_PASSWORD", username, env);
  return !!expected && safeEqual(password, expected);
}

/** Which user (if any) owns this secret of the given kind. Secrets shorter than 24 chars are ignored. */
export function userForSecret<U extends { username: string }>(
  kind: Exclude<Credential, "APP_PASSWORD">,
  key: string,
  list: U[],
  env: Record<string, string | undefined> = process.env,
): U | undefined {
  if (!key) return undefined;
  return list.find((u) => {
    const secret = credentialFor(kind, u.username, env);
    return !!secret && secret.length >= 24 && safeEqual(key, secret);
  });
}

/** Which user (if any) owns this MCP URL key. */
export function userForMcpKey<U extends { username: string }>(
  key: string,
  list: U[],
  env: Record<string, string | undefined> = process.env,
): U | undefined {
  return userForSecret("MCP_SECRET", key, list, env);
}
