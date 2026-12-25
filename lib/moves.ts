import { and, desc, eq, gte, inArray, isNotNull, or } from "drizzle-orm";
import { db } from "./db";
import { sessions, workoutMoves, workouts } from "./schema";
import { DAYS, MOVE_HORIZON_DAYS, addDays, daysBetween, isDateKey, israelDateKey, weekdayOf, type Move } from "./days";

/* One-off reschedules ("move Friday's workout to Saturday, just this week"). The weekly day stays as it is. */

export type MoveRow = Move & { id: number; workoutId: number };

/** Moves that can still matter: they move away a date from today on, or move to a date from today on. */
export async function loadMoves(workoutIds: number[], todayKey: string): Promise<MoveRow[]> {
  if (!workoutIds.length) return [];
  return db()
    .select({ id: workoutMoves.id, workoutId: workoutMoves.workoutId, fromDate: workoutMoves.fromDate, toDate: workoutMoves.toDate })
    .from(workoutMoves)
    .where(
      and(
        inArray(workoutMoves.workoutId, workoutIds),
        or(gte(workoutMoves.toDate, todayKey), and(isNotNull(workoutMoves.fromDate), gte(workoutMoves.fromDate, todayKey))),
      ),
    )
    .orderBy(workoutMoves.toDate);
}

/** Groups moves by workout id, for `planUpcoming`. */
export function movesByWorkout(rows: readonly MoveRow[]) {
  const by = new Map<number, MoveRow[]>();
  for (const r of rows) by.set(r.workoutId, [...(by.get(r.workoutId) ?? []), r]);
  return by;
}

/** Oldest occurrence that may still be moved, so a missed session from earlier this week can be made up. */
export const MOVE_LOOKBACK_DAYS = 7;

/**
 * The regular date to move when none is given: the next weekday slot from today on that is not moved already
 * and was not done already (a session finished on that date counts as done).
 */
export function defaultFromDate(dayOfWeek: number, todayKey: string, movedFrom: readonly string[], doneDates: readonly string[]) {
  for (let offset = 0; offset < 7 * 8; offset++) {
    const key = addDays(todayKey, offset);
    if (weekdayOf(key) === dayOfWeek && !movedFrom.includes(key) && !doneDates.includes(key)) return key;
  }
  return null;
}

type Result =
  | { moved: true; move: MoveRow; workout: string }
  | { cleared: true; workout: string; from_date: string }
  | { error: string };

/**
 * Move one occurrence of a workout to `toDate`, once. `fromDate` is the regular date it moves away from
 * (default: its next one). A workout with no weekday gets a one-off extra date instead.
 * Moving a date back onto itself clears the move. Moving the same date again replaces the earlier move.
 */
export async function moveWorkout(
  userId: number,
  input: { workoutId: number; toDate: string; fromDate?: string | null },
  now: Date = new Date(),
): Promise<Result> {
  const today = israelDateKey(now);
  const { workoutId, toDate } = input;
  if (!isDateKey(toDate)) return { error: "to_date must be a date like 2026-12-26" };
  if (input.fromDate != null && !isDateKey(input.fromDate)) return { error: "from_date must be a date like 2026-12-25" };
  if (daysBetween(today, toDate) < 0) return { error: `to_date ${toDate} is in the past (today is ${today})` };
  if (daysBetween(today, toDate) > MOVE_HORIZON_DAYS) return { error: `to_date can be at most ${MOVE_HORIZON_DAYS} days ahead` };

  const [w] = await db()
    .select({ id: workouts.id, name: workouts.name, dayOfWeek: workouts.dayOfWeek })
    .from(workouts)
    .where(and(eq(workouts.id, workoutId), eq(workouts.userId, userId), eq(workouts.archived, false)));
  if (!w) return { error: `workout ${workoutId} not found` };

  let fromDate: string | null = null;
  if (w.dayOfWeek == null) {
    if (input.fromDate) return { error: `${w.name} has no fixed weekday, so there is no from_date to move; omit it to add a one-off date` };
  } else if (input.fromDate) {
    fromDate = input.fromDate;
    if (weekdayOf(fromDate) !== w.dayOfWeek)
      return { error: `${fromDate} is not a ${DAYS[w.dayOfWeek]} (the regular day of ${w.name})` };
    if (daysBetween(fromDate, today) > MOVE_LOOKBACK_DAYS) return { error: `from_date can be at most ${MOVE_LOOKBACK_DAYS} days back` };
  } else {
    const existing = await loadMoves([w.id], today);
    const done = await db()
      .select({ startedAt: sessions.startedAt })
      .from(sessions)
      .where(and(eq(sessions.workoutId, w.id), isNotNull(sessions.finishedAt), gte(sessions.startedAt, new Date(now.getTime() - 86_400_000))))
      .orderBy(desc(sessions.startedAt));
    fromDate = defaultFromDate(
      w.dayOfWeek,
      today,
      existing.flatMap((m) => (m.fromDate ? [m.fromDate] : [])),
      done.map((s) => israelDateKey(s.startedAt)),
    );
    if (!fromDate) return { error: "no upcoming date to move" };
  }

  if (fromDate === toDate) {
    await db().delete(workoutMoves).where(and(eq(workoutMoves.workoutId, w.id), eq(workoutMoves.fromDate, fromDate)));
    return { cleared: true, workout: w.name, from_date: fromDate };
  }

  const values = { workoutId: w.id, fromDate, toDate };
  const [row] = fromDate
    ? await db()
        .insert(workoutMoves)
        .values(values)
        .onConflictDoUpdate({ target: [workoutMoves.workoutId, workoutMoves.fromDate], set: { toDate, createdAt: now } })
        .returning({ id: workoutMoves.id })
    : await db().insert(workoutMoves).values(values).returning({ id: workoutMoves.id });
  return { moved: true, move: { id: row.id, ...values }, workout: w.name };
}

/** Undo a move: the workout is due on its regular date again. */
export async function cancelMove(
  userId: number,
  moveId: number,
): Promise<{ error: string } | { cancelled: true; workout: string; from_date: string | null; to_date: string }> {
  const [m] = await db()
    .select({ id: workoutMoves.id, fromDate: workoutMoves.fromDate, toDate: workoutMoves.toDate, name: workouts.name })
    .from(workoutMoves)
    .innerJoin(workouts, eq(workouts.id, workoutMoves.workoutId))
    .where(and(eq(workoutMoves.id, moveId), eq(workouts.userId, userId)));
  if (!m) return { error: `move ${moveId} not found` };
  await db().delete(workoutMoves).where(eq(workoutMoves.id, m.id));
  return { cancelled: true, workout: m.name, from_date: m.fromDate, to_date: m.toDate };
}
