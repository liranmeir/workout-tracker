import { handleWatch, intParam } from "@/lib/watchRoute";
import { watchFinish } from "@/lib/watch";

export const dynamic = "force-dynamic";

/** POST /api/watch/sessions/:id/finish */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return handleWatch(req, (u) => watchFinish(u.id, intParam(id, "session id")));
}
