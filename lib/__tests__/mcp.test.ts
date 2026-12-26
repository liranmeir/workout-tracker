import { beforeEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createFakeDb } from "./helpers/fakeDb";

let fake = createFakeDb();
vi.mock("../db", () => ({ db: () => fake.db }));

import { buildMcpServer } from "../mcp";

async function connect() {
  const server = buildMcpServer({ id: 1, name: "לירן" });
  const client = new Client({ name: "test", version: "1.0.0" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  return client;
}
const call = async (name: string, args: Record<string, unknown> = {}) => {
  const res = (await (await connect()).callTool({ name, arguments: args })) as {
    isError?: boolean;
    content: { text: string }[];
  };
  return { isError: !!res.isError, text: res.content[0].text };
};

beforeEach(() => {
  fake = createFakeDb();
});

describe("mcp server", () => {
  it("exposes the expected tools", async () => {
    const { tools } = await (await connect()).listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(
      [
        "cancel_reschedule",
        "delete_workout",
        "get_history",
        "get_progress",
        "list_exercises",
        "list_workouts",
        "log_workout",
        "reschedule_workout",
        "save_workout",
        "search_exercise_demos",
        "set_workout_day",
        "suggest_short",
        "update_exercise",
      ].sort(),
    );
  });

  it("names the user in the tool descriptions", async () => {
    const { tools } = await (await connect()).listTools();
    expect(tools.find((t) => t.name === "list_workouts")?.description).toContain("לירן's workout plans");
    expect(tools.find((t) => t.name === "get_history")?.description).toContain("Sessions לירן actually did");
  });

  it("list_workouts returns an empty list when there are no workouts", async () => {
    fake.queue("select", []);
    expect(JSON.parse((await call("list_workouts")).text)).toEqual([]);
  });

  it("list_workouts maps rows to the public shape", async () => {
    fake.queue(
      "select",
      [{ id: 1, name: "A", dayOfWeek: 0, note: null }],
      [], // library
      [], // rows to link
      [], // shared library admin (none)
      [{ id: 10, workoutId: 1, section: "s", name: "Squat", kind: "sets", sets: 3, reps: "8", pair: null, tip: null, defaultWeight: "20.00", mediaId: null }],
    );
    const [w] = JSON.parse((await call("list_workouts")).text);
    expect(w).toMatchObject({ id: 1, day: "ראשון", day_of_week: 0 });
    expect(w.exercises[0]).toMatchObject({ id: 10, default_weight: 20 });
  });

  it("list_workouts adds the next date and upcoming one-off moves", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-25T05:30:00Z")); // Friday morning in Israel
    try {
      fake.queue(
        "select",
        [{ id: 3, name: "כוח – שישי", dayOfWeek: 5, note: null }],
        [],
        [],
        [],
        [],
        [{ id: 7, workoutId: 3, fromDate: "2026-12-25", toDate: "2026-12-26" }],
      );
      const [w] = JSON.parse((await call("list_workouts")).text);
      expect(w).toMatchObject({
        day: "שישי",
        next_date: "2026-12-26",
        next_day: "שבת",
        moves: [{ move_id: 7, from_date: "2026-12-25", to_date: "2026-12-26" }],
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("reschedule_workout moves one session and names both days", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-25T05:30:00Z"));
    try {
      fake.queue("select", [{ id: 3, name: "כוח – שישי", dayOfWeek: 5 }], [], []);
      fake.queue("insert", [{ id: 7 }]);
      const out = JSON.parse((await call("reschedule_workout", { workout_id: 3, to_date: "2026-12-26" })).text);
      expect(out).toEqual({ moved: true, move_id: 7, workout: "כוח – שישי", from_date: "2026-12-25", from_day: "שישי", to_date: "2026-12-26", to_day: "שבת" });
      // the weekly day itself is untouched
      expect(fake.of("update")).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("reschedule_workout passes validation errors through", async () => {
    const r = await call("reschedule_workout", { workout_id: 3, to_date: "tomorrow" });
    expect(r).toEqual({ isError: true, text: "to_date must be a date like 2026-12-26" });
  });

  it("cancel_reschedule reports a missing move as an error", async () => {
    fake.queue("select", []);
    expect(await call("cancel_reschedule", { move_id: 7 })).toEqual({ isError: true, text: "move 7 not found" });
  });

  it("set_workout_day reports a missing workout as an error", async () => {
    fake.queue("update", []);
    const r = await call("set_workout_day", { workout_id: 5, day_of_week: 2 });
    expect(r).toEqual({ isError: true, text: "workout 5 not found" });
  });

  it("set_workout_day rejects an out-of-range day via the schema", async () => {
    const r = await call("set_workout_day", { workout_id: 5, day_of_week: 9 });
    expect(r.isError).toBe(true);
    expect(fake.calls).toHaveLength(0);
  });

  it("delete_workout archives and returns the name", async () => {
    fake.queue("update", [{ name: "A" }]);
    expect(JSON.parse((await call("delete_workout", { workout_id: 1 })).text)).toEqual({ deleted: "A" });
    expect(fake.of("update")[0].set).toEqual({ archived: true });
  });

  it("log_workout rejects an invalid date", async () => {
    fake.queue("select", [{ id: 1, name: "A", dayOfWeek: 0, note: null }], []);
    const r = await call("log_workout", { workout_id: 1, date: "not-a-date" });
    expect(r).toEqual({ isError: true, text: "invalid date" });
  });

  it("log_workout with all_done logs every planned set", async () => {
    fake.queue(
      "select",
      [{ id: 1, name: "A", dayOfWeek: null, note: null }],
      [],
      [],
      [],
      [{ id: 10, workoutId: 1, section: "s", name: "Squat", kind: "sets", sets: 3, reps: "", pair: null, tip: null, defaultWeight: null, mediaId: null }],
    );
    fake.queue("insert", [{ id: 99 }]);
    const out = JSON.parse((await call("log_workout", { workout_id: 1, all_done: true })).text);
    expect(out).toMatchObject({ logged: true, session_id: 99, sets_logged: 3, unknown_exercise_ids: [] });
  });

  it("list_workouts shows the shared tip, GIF and Short from the library, and the workout's note", async () => {
    const lib = { id: 4, userId: 1, name: "ירך אחורית", tip: "גב ישר", mediaId: "Hamstring_Stretch", shortUrl: "https://youtube.com/shorts/HhkHXsNL2qs", createdAt: new Date(0) };
    fake.queue(
      "select",
      [{ id: 3, name: "כוח – שישי", dayOfWeek: 5, note: null }],
      [lib],
      [{ id: 49, name: "ירך אחורית", tip: "x", mediaId: null, libraryId: 4 }],
      [],
      [{ id: 49, workoutId: 3, section: "סיום", name: "ירך אחורית", kind: "check", sets: 1, reps: "", pair: null, tip: "x", defaultWeight: null, mediaId: null, libraryId: 4, note: "רק בשישי" }],
    );
    const [w] = JSON.parse((await call("list_workouts")).text);
    expect(w.exercises[0]).toMatchObject({
      library_id: 4,
      tip: "גב ישר",
      note: "רק בשישי",
      media_id: "Hamstring_Stretch",
      short_url: "https://youtube.com/shorts/HhkHXsNL2qs",
    });
  });

  it("list_exercises lists library entries in use with what they're missing", async () => {
    fake.queue(
      "select",
      [
        { id: 4, userId: 1, name: "תאומים", tip: null, mediaId: null, shortUrl: null, createdAt: new Date(0) },
        { id: 5, userId: 1, name: "ירך אחורית", tip: null, mediaId: "M", shortUrl: "https://youtube.com/shorts/HhkHXsNL2qs", createdAt: new Date(0) },
        { id: 6, userId: 1, name: "לא בשימוש", tip: null, mediaId: null, shortUrl: null, createdAt: new Date(0) },
      ],
      [],
      [],
      [
        { exerciseId: 51, libraryId: 4, workoutId: 3, workout: "כוח – שישי", note: null },
        { exerciseId: 109, libraryId: 4, workoutId: 1, workout: "כוח – שלישי", note: null },
        { exerciseId: 49, libraryId: 5, workoutId: 3, workout: "כוח – שישי", note: null },
      ],
    );
    const list = JSON.parse((await call("list_exercises", { missing_only: true })).text);
    expect(list).toEqual([
      {
        library_id: 4,
        name: "תאומים",
        tip: null,
        media_id: null,
        short_url: null,
        suggested_short_url: undefined,
        missing: ["gif", "short"],
        shared: false,
        overrides: [],
        used_in: [
          { workout_id: 3, workout: "כוח – שישי", exercise_id: 51, note: null },
          { workout_id: 1, workout: "כוח – שלישי", exercise_id: 109, note: null },
        ],
      },
    ]);
  });

  it("update_exercise needs an id or a name and validates the link", async () => {
    expect(await call("update_exercise", { tip: "x" })).toEqual({ isError: true, text: "pass library_id or name" });
    expect((await call("update_exercise", { library_id: 1, short_url: "https://example.com" })).isError).toBe(true);
    expect(fake.calls).toHaveLength(0);
  });

  it("update_exercise saves a Short once for every workout", async () => {
    fake.queue("select", [{ id: 4, userId: 1, name: "תאומים", tip: null, mediaId: null, shortUrl: null, createdAt: new Date(0) }], [], [], [], [
      { id: 51, libraryId: 4, note: null },
      { id: 109, libraryId: 4, note: null },
    ]);
    const out = JSON.parse((await call("update_exercise", { name: "תאומים", short_url: "https://www.youtube.com/shorts/qM5jviFhw9U" })).text);
    expect(out).toMatchObject({ saved: true, library_id: 4, short_url: "https://youtube.com/shorts/qM5jviFhw9U", missing: ["gif"] });
    expect(fake.of("update")).toHaveLength(3);
  });

  it("suggest_short stores a suggestion, not the Short", async () => {
    fake.queue("select", [{ id: 4, userId: 1, name: "תאומים", tip: null, mediaId: null, shortUrl: null, suggestedShortUrl: null, sharedId: null, createdAt: new Date(0) }], []);
    const out = JSON.parse((await call("suggest_short", { name: "תאומים", short_url: "https://www.youtube.com/shorts/cc0k8cQxeEU" })).text);
    expect(out).toEqual({ suggested: true, library_id: 4, name: "תאומים", suggested_short_url: "https://youtube.com/shorts/cc0k8cQxeEU", current_short_url: null });
    expect(fake.of("update").map((c) => c.set)).toEqual([{ suggestedShortUrl: "https://youtube.com/shorts/cc0k8cQxeEU" }]);
  });

  it("search_exercise_demos matches all words and requires 2+ chars", async () => {
    const hits = JSON.parse((await call("search_exercise_demos", { query: "dumbbell row" })).text);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.length).toBeLessThanOrEqual(15);
    expect(hits[0]).toHaveProperty("media_id");
    expect(JSON.parse((await call("search_exercise_demos", { query: "zzzzqqq" })).text)).toEqual([]);
    expect((await call("search_exercise_demos", { query: "a" })).isError).toBe(true);
  });
});
