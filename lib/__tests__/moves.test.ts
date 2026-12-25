import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeDb } from "./helpers/fakeDb";

let fake = createFakeDb();
vi.mock("../db", () => ({ db: () => fake.db }));

import { cancelMove, defaultFromDate, loadMoves, moveWorkout, movesByWorkout } from "../moves";

// Friday 25.12.2026, 07:30 in Israel
const NOW = new Date("2026-12-25T05:30:00Z");
const FRIDAY_WORKOUT = { id: 3, name: "כוח – שישי", dayOfWeek: 5 };

beforeEach(() => {
  fake = createFakeDb();
});

describe("defaultFromDate", () => {
  it("takes the next regular date from today on", () => {
    expect(defaultFromDate(5, "2026-12-25", [], [])).toBe("2026-12-25");
    expect(defaultFromDate(0, "2026-12-25", [], [])).toBe("2026-12-27");
  });
  it("skips a date already moved or already done", () => {
    expect(defaultFromDate(5, "2026-12-25", ["2026-12-25"], [])).toBe("2027-01-01");
    expect(defaultFromDate(5, "2026-12-25", [], ["2026-12-25"])).toBe("2027-01-01");
  });
});

describe("loadMoves / movesByWorkout", () => {
  it("skips the query with no workouts", async () => {
    expect(await loadMoves([], "2026-12-25")).toEqual([]);
    expect(fake.calls).toHaveLength(0);
  });
  it("groups rows by workout", () => {
    const by = movesByWorkout([
      { id: 1, workoutId: 3, fromDate: "2026-12-25", toDate: "2026-12-26" },
      { id: 2, workoutId: 4, fromDate: null, toDate: "2026-12-28" },
      { id: 3, workoutId: 3, fromDate: "2027-01-01", toDate: "2027-01-02" },
    ]);
    expect(by.get(3)?.map((m) => m.id)).toEqual([1, 3]);
    expect(by.get(4)?.map((m) => m.id)).toEqual([2]);
  });
});

describe("moveWorkout", () => {
  it("moves today's session to tomorrow by default and upserts by from_date", async () => {
    fake.queue("select", [FRIDAY_WORKOUT], [], []);
    fake.queue("insert", [{ id: 7 }]);
    const r = await moveWorkout(1, { workoutId: 3, toDate: "2026-12-26" }, NOW);
    expect(r).toEqual({ moved: true, workout: "כוח – שישי", move: { id: 7, workoutId: 3, fromDate: "2026-12-25", toDate: "2026-12-26" } });
    expect(fake.of("insert")[0].values).toEqual({ workoutId: 3, fromDate: "2026-12-25", toDate: "2026-12-26" });
  });
  it("moves next week's session when today's is already done", async () => {
    fake.queue("select", [FRIDAY_WORKOUT], [], [{ startedAt: new Date("2026-12-25T04:30:00Z") }]);
    fake.queue("insert", [{ id: 8 }]);
    const r = await moveWorkout(1, { workoutId: 3, toDate: "2026-12-31" }, NOW);
    expect(r).toMatchObject({ moved: true, move: { fromDate: "2027-01-01", toDate: "2026-12-31" } });
  });
  it("accepts an explicit from_date, including a missed one from earlier this week", async () => {
    fake.queue("select", [{ id: 5, name: "כוח – שלישי", dayOfWeek: 2 }]);
    fake.queue("insert", [{ id: 9 }]);
    const r = await moveWorkout(1, { workoutId: 5, toDate: "2026-12-26", fromDate: "2026-12-22" }, NOW);
    expect(r).toMatchObject({ moved: true, move: { fromDate: "2026-12-22", toDate: "2026-12-26" } });
  });
  it("adds a one-off date for a workout with no weekday", async () => {
    fake.queue("select", [{ id: 6, name: "חופשי", dayOfWeek: null }]);
    fake.queue("insert", [{ id: 10 }]);
    const r = await moveWorkout(1, { workoutId: 6, toDate: "2026-12-28" }, NOW);
    expect(r).toMatchObject({ moved: true, move: { fromDate: null, toDate: "2026-12-28" } });
  });
  it("moving a date back onto itself clears the move", async () => {
    fake.queue("select", [FRIDAY_WORKOUT]);
    const r = await moveWorkout(1, { workoutId: 3, toDate: "2026-12-25", fromDate: "2026-12-25" }, NOW);
    expect(r).toEqual({ cleared: true, workout: "כוח – שישי", from_date: "2026-12-25" });
    expect(fake.of("delete")).toHaveLength(1);
    expect(fake.of("insert")).toHaveLength(0);
  });
  it("rejects bad dates before touching the database", async () => {
    for (const [input, msg] of [
      [{ toDate: "26/12/2026" }, "to_date must be a date"],
      [{ toDate: "2026-12-26", fromDate: "x" }, "from_date must be a date"],
      [{ toDate: "2026-12-24" }, "in the past"],
      [{ toDate: "2027-06-01" }, "at most 60 days"],
    ] as const) {
      const r = await moveWorkout(1, { workoutId: 3, ...input }, NOW);
      expect("error" in r && r.error).toContain(msg);
    }
    expect(fake.calls).toHaveLength(0);
  });
  it("rejects a from_date that isn't the workout's weekday, too old, or for a no-day workout", async () => {
    fake.queue("select", [FRIDAY_WORKOUT]);
    expect(await moveWorkout(1, { workoutId: 3, toDate: "2026-12-26", fromDate: "2026-12-24" }, NOW)).toEqual({
      error: "2026-12-24 is not a שישי (the regular day of כוח – שישי)",
    });
    fake.queue("select", [FRIDAY_WORKOUT]);
    expect(await moveWorkout(1, { workoutId: 3, toDate: "2026-12-26", fromDate: "2026-12-11" }, NOW)).toMatchObject({
      error: expect.stringContaining("days back"),
    });
    fake.queue("select", [{ id: 6, name: "חופשי", dayOfWeek: null }]);
    expect(await moveWorkout(1, { workoutId: 6, toDate: "2026-12-26", fromDate: "2026-12-25" }, NOW)).toMatchObject({
      error: expect.stringContaining("no fixed weekday"),
    });
    expect(fake.of("insert")).toHaveLength(0);
  });
  it("reports another user's or a missing workout as not found", async () => {
    fake.queue("select", []);
    expect(await moveWorkout(2, { workoutId: 3, toDate: "2026-12-26" }, NOW)).toEqual({ error: "workout 3 not found" });
  });
});

describe("cancelMove", () => {
  it("deletes the move and says what it was", async () => {
    fake.queue("select", [{ id: 7, fromDate: "2026-12-25", toDate: "2026-12-26", name: "כוח – שישי" }]);
    expect(await cancelMove(1, 7)).toEqual({ cancelled: true, workout: "כוח – שישי", from_date: "2026-12-25", to_date: "2026-12-26" });
    expect(fake.of("delete")).toHaveLength(1);
  });
  it("does nothing for a move that isn't the user's", async () => {
    fake.queue("select", []);
    expect(await cancelMove(2, 7)).toEqual({ error: "move 7 not found" });
    expect(fake.of("delete")).toHaveLength(0);
  });
});
