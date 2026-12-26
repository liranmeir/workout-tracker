import { requireUser } from "@/lib/auth";
import { curatorId, listLibrary, missingDemos } from "@/lib/library";
import ExerciseLibrary, { type LibraryItem } from "@/components/ExerciseLibrary";

export const dynamic = "force-dynamic";

export default async function ExercisesPage() {
  const userId = await requireUser();
  const [list, curator] = await Promise.all([listLibrary(userId), curatorId()]);
  const items: LibraryItem[] = list.map((e) => ({
    id: e.id,
    name: e.name,
    tip: e.tip ?? "",
    mediaId: e.mediaId ?? "",
    shortUrl: e.shortUrl ?? "",
    suggestedShortUrl: e.suggestedShortUrl ?? "",
    workouts: [...new Set(e.usedIn.map((u) => u.workout))],
    missing: missingDemos(e),
    shared: e.shared,
    overrides: e.overrides,
    sharedFields: e.sharedFields && { tip: e.sharedFields.tip ?? "", mediaId: e.sharedFields.mediaId ?? "", shortUrl: e.sharedFields.shortUrl ?? "" },
  }));
  return <ExerciseLibrary items={items} curator={curator === userId} />;
}
