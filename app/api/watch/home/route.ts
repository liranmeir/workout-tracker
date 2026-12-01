import { handleWatch } from "@/lib/watchRoute";
import { watchHome } from "@/lib/watch";

export const dynamic = "force-dynamic";

/** GET /api/watch/home → workouts (today's first) and an unfinished session to resume. */
export async function GET(req: Request) {
  return handleWatch(req, (u) => watchHome(u.id));
}
