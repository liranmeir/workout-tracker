import { handleWatch, intParam, jsonBody } from "@/lib/watchRoute";
import { watchStart } from "@/lib/watch";

export const dynamic = "force-dynamic";

/** POST /api/watch/sessions { workoutId } → { sessionId } (resumes an open session from the last 12 h). */
export async function POST(req: Request) {
  return handleWatch(req, async (u) => watchStart(u.id, intParam((await jsonBody(req)).workoutId, "workoutId")));
}
