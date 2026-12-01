import { handleWatch, intParam, jsonBody } from "@/lib/watchRoute";
import { WatchError, watchSetDone } from "@/lib/watch";

export const dynamic = "force-dynamic";

/** POST /api/watch/sessions/:id/sets { exerciseId, setIndex, done } */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return handleWatch(req, async (u) => {
    const b = await jsonBody(req);
    const setIndex = b.setIndex;
    if (typeof setIndex !== "number") throw new WatchError(400, "invalid setIndex");
    await watchSetDone(u.id, intParam(id, "session id"), intParam(b.exerciseId, "exerciseId"), setIndex, b.done !== false);
  });
}
