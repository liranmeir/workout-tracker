import { WatchError, watchUser } from "./watch";

type WatchUser = { id: number; username: string; name: string };

/** Runs a watch API handler as the token's user and maps errors to JSON responses. */
export async function handleWatch(req: Request, fn: (user: WatchUser) => Promise<unknown>) {
  try {
    const user = await watchUser(req);
    if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
    const data = await fn(user);
    return Response.json(data ?? { ok: true }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    if (e instanceof WatchError) return Response.json({ error: e.message }, { status: e.status });
    console.error("watch api", e);
    return Response.json({ error: "server error" }, { status: 500 });
  }
}

/** Parses a JSON body; a malformed one is a 400, not a 500. */
export async function jsonBody(req: Request): Promise<Record<string, unknown>> {
  try {
    const body = await req.json();
    if (body && typeof body === "object" && !Array.isArray(body)) return body as Record<string, unknown>;
  } catch {}
  throw new WatchError(400, "invalid JSON body");
}

/** Positive integer from a route param or body field, else a 400. */
export function intParam(v: unknown, name: string) {
  const n = typeof v === "string" ? Number(v) : v;
  if (typeof n !== "number" || !Number.isInteger(n) || n <= 0) throw new WatchError(400, `invalid ${name}`);
  return n;
}
