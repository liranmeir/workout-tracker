import { handleWatch, intParam } from "@/lib/watchRoute";
import { watchSession } from "@/lib/watch";

export const dynamic = "force-dynamic";

/** GET /api/watch/sessions/:id → session, ordered steps (sets/check items) with done + weight. */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return handleWatch(req, (u) => watchSession(u.id, intParam(id, "session id")));
}
