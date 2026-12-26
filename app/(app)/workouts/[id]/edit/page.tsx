import { notFound } from "next/navigation";
import { and, asc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { exercises, workouts } from "@/lib/schema";
import { requireUser } from "@/lib/auth";
import WorkoutEditor from "@/components/WorkoutEditor";
import { fmtWeight } from "@/lib/days";
import { effectiveLibrary, libraryLookup, resolveExercise } from "@/lib/library";

export const dynamic = "force-dynamic";

export default async function EditWorkout({ params }: { params: Promise<{ id: string }> }) {
  const userId = await requireUser();
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const [w] = await db().select().from(workouts).where(and(eq(workouts.id, id), eq(workouts.userId, userId)));
  if (!w || w.archived) notFound();
  const lib = await effectiveLibrary(userId);
  const find = libraryLookup(lib);
  const exs = await db()
    .select()
    .from(exercises)
    .where(and(eq(exercises.workoutId, id), eq(exercises.archived, false)))
    .orderBy(asc(exercises.position));

  return (
    <WorkoutEditor
      sharedNames={[...lib.values()].filter((l) => l.shared).map((l) => l.name)}
      initial={{
        id: w.id,
        name: w.name,
        dayOfWeek: w.dayOfWeek,
        note: w.note ?? "",
        exercises: exs.map((e) => {
          const r = resolveExercise(e, find(e));
          return {
          id: e.id,
          section: e.section,
          name: e.name,
          kind: e.kind === "check" ? "check" : "sets",
          sets: e.sets,
          reps: e.reps,
          pair: e.pair ?? "",
          defaultWeight: fmtWeight(e.defaultWeight) ?? "",
          tip: r.sharedTip ?? "",
          mediaId: r.mediaId ?? "",
          shortUrl: r.shortUrl ?? "",
          note: r.note ?? "",
          };
        }),
      }}
    />
  );
}
