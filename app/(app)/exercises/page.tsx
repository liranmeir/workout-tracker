import { requireUser } from "@/lib/auth";
import { listLibrary, missingDemos } from "@/lib/library";
import ExerciseLibrary, { type LibraryItem } from "@/components/ExerciseLibrary";

export const dynamic = "force-dynamic";

export default async function ExercisesPage() {
  const userId = await requireUser();
  const list = await listLibrary(userId);
  const items: LibraryItem[] = list.map((e) => ({
    id: e.id,
    name: e.name,
    tip: e.tip ?? "",
    mediaId: e.mediaId ?? "",
    shortUrl: e.shortUrl ?? "",
    suggestedShortUrl: e.suggestedShortUrl ?? "",
    workouts: [...new Set(e.usedIn.map((u) => u.workout))],
    missing: missingDemos(e),
  }));
  return <ExerciseLibrary items={items} />;
}
