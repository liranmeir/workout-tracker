import { handleWatch, intParam, jsonBody } from "@/lib/watchRoute";
import { WatchError, watchWeight } from "@/lib/watch";

export const dynamic = "force-dynamic";

/** PUT /api/watch/sessions/:id/weight { exerciseId, weight } — weight null/"" clears it. */
export async function PUT(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  return handleWatch(req, async (u) => {
    const b = await jsonBody(req);
    const w = b.weight;
    if (w != null && typeof w !== "number" && typeof w !== "string") throw new WatchError(400, "invalid weight");
    return watchWeight(u.id, intParam(id, "session id"), intParam(b.exerciseId, "exerciseId"), w ?? null);
  });
}
