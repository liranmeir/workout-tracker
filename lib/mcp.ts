import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { and, asc, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { db } from "./db";
import { exercises, sessions, setLogs, weightLogs, workouts } from "./schema";
import { upsertWorkout } from "./workouts";
import { effectiveLibrary, libraryLookup, listLibrary, missingDemos, resolveExercise, setSuggestion, updateLibraryEntry } from "./library";
import { DAYS, addDays, israelDateKey, nextDue, weekdayOf } from "./days";
import { cancelMove, loadMoves, moveWorkout, movesByWorkout } from "./moves";
import catalog from "./exercise-catalog.json";

const json = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] });
const fail = (msg: string) => ({ content: [{ type: "text" as const, text: msg }], isError: true });

const tz = "Asia/Jerusalem";
const fmtDate = (d: Date) =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: tz, dateStyle: "short", timeStyle: "short" }).format(d);
const dayLabel = (d: number | null) => (d == null ? null : DAYS[d]);

const exerciseSchema = z.object({
  id: z.number().int().optional().describe("Existing exercise id (from list_workouts). Omit for new exercises; a row with the same name is matched automatically."),
  name: z.string().min(1).describe("Exercise name (Hebrew is fine)"),
  section: z.string().optional().describe("Section, e.g. חימום / חלק עיקרי / ליבה / סיום ומתיחות"),
  kind: z.enum(["sets", "check"]).optional().describe("'sets' = numbered sets with weight; 'check' = single checklist item (warm-up, stretch)"),
  sets: z.number().int().min(1).max(12).optional(),
  reps: z.string().optional().describe("Reps or time, e.g. '8–10', '40 שנ׳', '10 לכל צד'"),
  pair: z.string().optional().describe("Superset letter (A/B/C). Two consecutive exercises with the same letter are done alternately."),
  default_weight: z.number().min(0).optional().describe("Starting weight in kg"),
  tip: z
    .string()
    .optional()
    .describe("SHARED cues, one per line, saved in the exercise library and shown in every workout with this exercise name. Omit to keep the library's cues; '' clears them. For cues that belong to this workout only, use note."),
  media_id: z.string().optional().describe("SHARED animated demo (GIF) id from search_exercise_demos. Omit to keep the library's; '' clears it."),
  short_url: z.string().optional().describe("SHARED YouTube Shorts demo link. Omit to keep the library's; '' clears it."),
  note: z.string().optional().describe("Extra cues for this workout only, shown after the shared cues. Omit to keep the current note."),
});

async function loadWorkouts(userId: number, ids?: number[]) {
  const ws = await db()
    .select()
    .from(workouts)
    .where(and(eq(workouts.userId, userId), ids ? inArray(workouts.id, ids) : eq(workouts.archived, false)))
    .orderBy(sql`${workouts.dayOfWeek} is null`, asc(workouts.dayOfWeek), asc(workouts.id));
  if (!ws.length) return [];
  const find = libraryLookup(await effectiveLibrary(userId));
  const exs = await db()
    .select()
    .from(exercises)
    .where(and(inArray(exercises.workoutId, ws.map((w) => w.id)), eq(exercises.archived, false)))
    .orderBy(asc(exercises.position));
  return ws.map((w) => ({
    id: w.id,
    name: w.name,
    day_of_week: w.dayOfWeek,
    day: dayLabel(w.dayOfWeek),
    note: w.note,
    exercises: exs
      .filter((e) => e.workoutId === w.id)
      .map((e) => {
        const entry = find(e);
        const r = resolveExercise(e, entry);
        return {
          id: e.id,
          library_id: entry?.id ?? null,
          section: e.section,
          name: e.name,
          kind: e.kind,
          sets: e.sets,
          reps: e.reps,
          pair: e.pair,
          default_weight: e.defaultWeight == null ? null : Number(e.defaultWeight),
          tip: r.sharedTip,
          note: r.note,
          media_id: r.mediaId,
          short_url: r.shortUrl,
        };
      }),
  }));
}

export type McpUser = { id: number; name: string };

/** An MCP server scoped to one user: every tool reads and writes only that user's data. */
export function buildMcpServer(user: McpUser) {
  const userId = user.id;
  const server = new McpServer({ name: "workout-tracker", version: "1.0.0" });

  server.registerTool(
    "list_workouts",
    {
      title: "List workouts",
      description:
        `List ${user.name}'s workout plans (the weekly schedule): each workout's id, name, weekday (0=Sunday … 6=Saturday, null = no fixed day), note, full exercise list, next_date (Israel date it's next due, counting one-off moves) and its upcoming one-off moves (move_id, from_date, to_date). Call this before editing a workout.`,
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => {
      const list = await loadWorkouts(userId);
      if (!list.length) return json([]);
      const today = israelDateKey(new Date());
      const by = movesByWorkout(await loadMoves(list.map((w) => w.id), today));
      return json(
        list.map((w) => {
          const moves = by.get(w.id) ?? [];
          const { offset } = nextDue(w.day_of_week, moves, today);
          const next = offset == null ? null : addDays(today, offset);
          return {
            ...w,
            next_date: next,
            next_day: next == null ? null : DAYS[weekdayOf(next)],
            moves: moves.map((m) => ({ move_id: m.id, from_date: m.fromDate, to_date: m.toDate })),
          };
        }),
      );
    },
  );

  server.registerTool(
    "save_workout",
    {
      title: "Create or update a workout",
      description:
        "Create a new workout (omit id) or replace an existing one (pass id). The exercises list is the complete, ordered list: exercises left out are removed from the plan (their history is kept). When editing, start from list_workouts and keep exercise ids. Weekday: 0=Sunday … 6=Saturday. tip, media_id and short_url are shared through the exercise library by exercise name (omit them to keep what's saved); sets, reps, pair, weight, section and note belong to this workout. To change only an exercise's shared tip/demo/Short, use update_exercise.",
      inputSchema: {
        id: z.number().int().optional().describe("Workout id to update; omit to create"),
        name: z.string().min(1),
        day_of_week: z.number().int().min(0).max(6).nullable().optional(),
        note: z.string().optional(),
        exercises: z.array(exerciseSchema).min(1),
      },
    },
    async (a) => {
      const res = await upsertWorkout(
        {
        id: a.id,
        name: a.name,
        dayOfWeek: a.day_of_week ?? null,
        note: a.note ?? "",
        exercises: a.exercises.map((e) => ({
          id: e.id,
          name: e.name,
          section: e.section ?? "חלק עיקרי",
          kind: e.kind ?? "sets",
          sets: e.sets ?? 3,
          reps: e.reps ?? "",
          pair: e.pair ?? "",
          defaultWeight: e.default_weight == null ? "" : String(e.default_weight),
          tip: e.tip,
          mediaId: e.media_id,
          shortUrl: e.short_url,
          note: e.note,
        })),
        },
        userId,
      );
      if ("error" in res) return fail(res.error);
      return json({ saved: true, workout: (await loadWorkouts(userId, [res.id]))[0] });
    },
  );

  server.registerTool(
    "list_exercises",
    {
      title: "Exercise library",
      description:
        `${user.name}'s exercise library: one entry per exercise name, shared by every workout that uses it. Each has library_id, name, tip (shared cues), media_id (animated GIF demo), short_url (YouTube Shorts), suggested_short_url (a proposed Short waiting for the user's review), missing (["gif","short"] for what it lacks), shared (true when it follows the admin's shared library), overrides (fields this user changed from the shared value, for them only) and used_in (workout, exercise_id, per-workout note).`,
      inputSchema: { missing_only: z.boolean().optional().describe("Only exercises still missing a GIF or a Short") },
      annotations: { readOnlyHint: true },
    },
    async ({ missing_only }) => {
      const list = (await listLibrary(userId)).map((e) => ({
        library_id: e.id,
        name: e.name,
        tip: e.tip,
        media_id: e.mediaId,
        short_url: e.shortUrl,
        suggested_short_url: e.suggestedShortUrl,
        missing: missingDemos(e),
        shared: e.shared,
        overrides: e.overrides,
        used_in: e.usedIn.map((u) => ({ workout_id: u.workoutId, workout: u.workout, exercise_id: u.exerciseId, note: u.note })),
      }));
      return json(missing_only ? list.filter((e) => e.missing.length) : list);
    },
  );

  server.registerTool(
    "update_exercise",
    {
      title: "Edit an exercise in the library",
      description:
        "Change an exercise's shared cues, GIF demo or YouTube Shorts link once; every workout that has it shows the change. The admin's library is shared with every user: when the admin edits, everyone who hasn't overridden that field sees it; when another user edits an exercise that follows the shared library, the change is theirs only, and '' brings back the shared value. Identify it by library_id (from list_exercises / list_workouts) or exact name. Omitted fields stay as they are; '' clears a field. Per-workout sets/reps/weight and notes are edited with save_workout.",
      inputSchema: {
        library_id: z.number().int().optional(),
        name: z.string().optional().describe("Exact exercise name, if no library_id"),
        tip: z.string().optional().describe("Shared cues, one per line"),
        media_id: z.string().optional().describe("Animated demo id from search_exercise_demos"),
        short_url: z.string().optional().describe("YouTube Shorts link, e.g. https://youtube.com/shorts/<id>"),
      },
      annotations: { idempotentHint: true },
    },
    async (a) => {
      if (a.library_id == null && !a.name?.trim()) return fail("pass library_id or name");
      const r = await updateLibraryEntry(userId, { id: a.library_id, name: a.name }, { tip: a.tip, mediaId: a.media_id, shortUrl: a.short_url });
      if ("error" in r) return fail(r.error);
      const e = r.entry;
      return json({ saved: true, library_id: e.id, name: e.name, tip: e.tip, media_id: e.mediaId, short_url: e.shortUrl, missing: missingDemos(e), shared: e.shared, overrides: e.overrides });
    },
  );

  server.registerTool(
    "suggest_short",
    {
      title: "Suggest a YouTube Short for review",
      description:
        `Propose a YouTube Shorts demo for a library exercise without saving it: it appears in the app's "הצעות לסקירה" list, where ${user.name} watches it and taps accept, replace or skip. Use this instead of update_exercise when ${user.name} hasn't approved the link yet. Pass short_url '' to withdraw a suggestion.`,
      inputSchema: {
        library_id: z.number().int().optional(),
        name: z.string().optional().describe("Exact exercise name, if no library_id"),
        short_url: z.string().describe("YouTube Shorts link"),
      },
      annotations: { idempotentHint: true },
    },
    async (a) => {
      if (a.library_id == null && !a.name?.trim()) return fail("pass library_id or name");
      const r = await setSuggestion(userId, { id: a.library_id, name: a.name }, a.short_url);
      if ("error" in r) return fail(r.error);
      return json({ suggested: true, library_id: r.entry.id, name: r.entry.name, suggested_short_url: r.entry.suggestedShortUrl, current_short_url: r.entry.shortUrl });
    },
  );

  server.registerTool(
    "set_workout_day",
    {
      title: "Schedule a workout on a weekday",
      description: "Permanently move a workout to a weekday (0=Sunday … 6=Saturday), every week from now on, or pass null to unschedule it. Does not change its exercises. To move a single session to another date just once, use reschedule_workout instead.",
      inputSchema: {
        workout_id: z.number().int(),
        day_of_week: z.number().int().min(0).max(6).nullable(),
      },
      annotations: { idempotentHint: true },
    },
    async ({ workout_id, day_of_week }) => {
      const r = await db().update(workouts).set({ dayOfWeek: day_of_week }).where(and(eq(workouts.id, workout_id), eq(workouts.userId, userId))).returning({ id: workouts.id });
      if (!r.length) return fail(`workout ${workout_id} not found`);
      return json({ workout_id, day_of_week, day: dayLabel(day_of_week) });
    },
  );

  server.registerTool(
    "reschedule_workout",
    {
      title: "Move one session to another date",
      description:
        "Move a single occurrence of a workout to another date, just once (e.g. 'move today's workout to tomorrow morning'). The workout keeps its regular weekday for all other weeks, and the app shows it on to_date instead of from_date. Dates are Israel calendar dates, YYYY-MM-DD. from_date is the regular date being moved; omit it to move the next upcoming one. For a workout with no fixed weekday, omit from_date to add a one-off date. Rescheduling the same from_date again replaces the earlier move; a to_date equal to from_date clears it. To swap two workouts, call this once for each. Undo with cancel_reschedule.",
      inputSchema: {
        workout_id: z.number().int(),
        to_date: z.string().describe("New date, YYYY-MM-DD (Israel). From today up to 60 days ahead."),
        from_date: z.string().optional().describe("The regular date being moved, YYYY-MM-DD; must fall on the workout's weekday. Default: its next upcoming date."),
      },
    },
    async ({ workout_id, to_date, from_date }) => {
      const r = await moveWorkout(userId, { workoutId: workout_id, toDate: to_date, fromDate: from_date });
      if ("error" in r) return fail(r.error);
      if ("cleared" in r) return json({ cleared: true, workout: r.workout, back_on: r.from_date, day: DAYS[weekdayOf(r.from_date)] });
      const { move } = r;
      return json({
        moved: true,
        move_id: move.id,
        workout: r.workout,
        from_date: move.fromDate,
        from_day: move.fromDate ? DAYS[weekdayOf(move.fromDate)] : null,
        to_date: move.toDate,
        to_day: DAYS[weekdayOf(move.toDate)],
      });
    },
  );

  server.registerTool(
    "cancel_reschedule",
    {
      title: "Undo a one-off move",
      description: "Cancel a move made with reschedule_workout, so the session is due on its regular date again. move_id comes from list_workouts or reschedule_workout.",
      inputSchema: { move_id: z.number().int() },
      annotations: { idempotentHint: true },
    },
    async ({ move_id }) => {
      const r = await cancelMove(userId, move_id);
      if ("error" in r) return fail(r.error);
      return json(r);
    },
  );

  server.registerTool(
    "delete_workout",
    {
      title: "Delete a workout",
      description: "Remove a workout from the plan. Its past sessions stay in the history.",
      inputSchema: { workout_id: z.number().int() },
      annotations: { destructiveHint: true },
    },
    async ({ workout_id }) => {
      const r = await db().update(workouts).set({ archived: true }).where(and(eq(workouts.id, workout_id), eq(workouts.userId, userId))).returning({ name: workouts.name });
      if (!r.length) return fail(`workout ${workout_id} not found`);
      return json({ deleted: r[0].name });
    },
  );

  server.registerTool(
    "get_history",
    {
      title: "Workout history",
      description:
        `Sessions ${user.name} actually did, newest first: date (Israel time), duration, completion, and per exercise the sets done and the weight used.`,
      inputSchema: {
        days: z.number().int().min(1).max(730).optional().describe("Look-back window in days (default 30)"),
        workout_id: z.number().int().optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ days = 30, workout_id }) => {
      const since = new Date(Date.now() - days * 86400_000);
      const ss = await db()
        .select({ id: sessions.id, workoutId: sessions.workoutId, startedAt: sessions.startedAt, finishedAt: sessions.finishedAt, name: workouts.name })
        .from(sessions)
        .innerJoin(workouts, eq(workouts.id, sessions.workoutId))
        .where(and(eq(workouts.userId, userId), gte(sessions.startedAt, since), workout_id ? eq(sessions.workoutId, workout_id) : undefined))
        .orderBy(desc(sessions.startedAt));
      if (!ss.length) return json({ days, sessions: [] });

      const ids = ss.map((s) => s.id);
      const [logs, weights, exs] = await Promise.all([
        db().select().from(setLogs).where(inArray(setLogs.sessionId, ids)),
        db().select().from(weightLogs).where(inArray(weightLogs.sessionId, ids)),
        db().select().from(exercises).where(inArray(exercises.workoutId, [...new Set(ss.map((s) => s.workoutId))])).orderBy(asc(exercises.position)),
      ]);

      return json({
        days,
        sessions: ss.map((s) => {
          const list = exs.filter((e) => e.workoutId === s.workoutId);
          const rows = list
            .map((e) => {
              const done = logs.filter((l) => l.sessionId === s.id && l.exerciseId === e.id).length;
              const w = weights.find((x) => x.sessionId === s.id && x.exerciseId === e.id);
              return { name: e.name, kind: e.kind, sets_done: done, sets_planned: e.kind === "check" ? 1 : e.sets, weight_kg: w ? Number(w.weight) : null, archived: e.archived };
            })
            .filter((r) => !r.archived || r.sets_done > 0)
            .map(({ archived, ...r }) => r);
          const done = rows.reduce((n, r) => n + r.sets_done, 0);
          const planned = rows.reduce((n, r) => n + r.sets_planned, 0);
          return {
            session_id: s.id,
            workout: s.name,
            date: fmtDate(s.startedAt),
            finished: !!s.finishedAt,
            duration_min: s.finishedAt ? Math.round((s.finishedAt.getTime() - s.startedAt.getTime()) / 60000) : null,
            completion: `${done}/${planned}`,
            exercises: rows,
          };
        }),
      });
    },
  );

  server.registerTool(
    "get_progress",
    {
      title: "Weight progress",
      description: "Weight used per exercise over time (oldest first). Optionally filter by part of an exercise name.",
      inputSchema: { exercise: z.string().optional().describe("Part of the exercise name, e.g. 'סקוואט'") },
      annotations: { readOnlyHint: true },
    },
    async ({ exercise }) => {
      const rows = await db()
        .select({ name: exercises.name, weight: weightLogs.weight, at: sessions.startedAt })
        .from(weightLogs)
        .innerJoin(exercises, eq(exercises.id, weightLogs.exerciseId))
        .innerJoin(sessions, eq(sessions.id, weightLogs.sessionId))
        .innerJoin(workouts, eq(workouts.id, sessions.workoutId))
        .where(and(eq(workouts.userId, userId), exercise ? sql`${exercises.name} ilike ${"%" + exercise + "%"}` : undefined))
        .orderBy(asc(sessions.startedAt));
      const by = new Map<string, { date: string; weight_kg: number }[]>();
      for (const r of rows) by.set(r.name, [...(by.get(r.name) ?? []), { date: fmtDate(r.at).slice(0, 10), weight_kg: Number(r.weight) }]);
      return json([...by.entries()].map(([name, points]) => ({ exercise: name, first: points[0].weight_kg, latest: points.at(-1)!.weight_kg, points })));
    },
  );

  server.registerTool(
    "log_workout",
    {
      title: "Log a completed workout",
      description:
        "Record a workout that was done outside the app (e.g. 'I did Tuesday's workout yesterday'). Pass the exercises done with sets and weight; exercise ids come from list_workouts. If all_done is true every exercise is marked fully done.",
      inputSchema: {
        workout_id: z.number().int(),
        date: z.string().optional().describe("ISO date/time when it started; default now"),
        duration_minutes: z.number().int().min(1).max(300).optional(),
        all_done: z.boolean().optional(),
        exercises: z
          .array(z.object({ exercise_id: z.number().int(), sets_done: z.number().int().min(0).max(12).optional(), weight_kg: z.number().min(0).optional() }))
          .optional(),
      },
    },
    async (a) => {
      const [plan] = await loadWorkouts(userId, [a.workout_id]);
      if (!plan) return fail(`workout ${a.workout_id} not found`);
      const start = a.date ? new Date(a.date) : new Date();
      if (Number.isNaN(start.getTime())) return fail("invalid date");
      const end = new Date(start.getTime() + (a.duration_minutes ?? 60) * 60000);
      const [s] = await db().insert(sessions).values({ workoutId: a.workout_id, startedAt: start, finishedAt: end }).returning({ id: sessions.id });

      const given = new Map((a.exercises ?? []).map((e) => [e.exercise_id, e]));
      const sets: { sessionId: number; exerciseId: number; setIndex: number; doneAt: Date }[] = [];
      const ws: { sessionId: number; exerciseId: number; weight: string }[] = [];
      for (const e of plan.exercises) {
        const g = given.get(e.id);
        const n = g?.sets_done ?? (a.all_done || (g && g.sets_done == null) ? e.sets : 0);
        for (let i = 0; i < Math.min(n, e.sets); i++) sets.push({ sessionId: s.id, exerciseId: e.id, setIndex: i, doneAt: end });
        if (g?.weight_kg != null) ws.push({ sessionId: s.id, exerciseId: e.id, weight: String(g.weight_kg) });
      }
      const unknown = [...given.keys()].filter((id) => !plan.exercises.some((e) => e.id === id));
      if (sets.length) await db().insert(setLogs).values(sets);
      if (ws.length) await db().insert(weightLogs).values(ws);
      return json({ logged: true, session_id: s.id, workout: plan.name, date: fmtDate(start), sets_logged: sets.length, weights_logged: ws.length, unknown_exercise_ids: unknown });
    },
  );

  server.registerTool(
    "search_exercise_demos",
    {
      title: "Search exercise demos",
      description: "Search the demo catalog (English names, ~870 exercises) to get a media_id for save_workout.",
      inputSchema: { query: z.string().min(2).describe("English words, e.g. 'dumbbell row'") },
      annotations: { readOnlyHint: true },
    },
    async ({ query }) => {
      const words = query.toLowerCase().split(/\s+/).filter(Boolean);
      const hits = (catalog as { id: string; n: string; m: string; q: string }[])
        .filter((it) => words.every((w) => `${it.n} ${it.m} ${it.q}`.toLowerCase().includes(w)))
        .slice(0, 15)
        .map((it) => ({ media_id: it.id, name: it.n, equipment: it.q, muscle: it.m }));
      return json(hits);
    },
  );

  return server;
}
