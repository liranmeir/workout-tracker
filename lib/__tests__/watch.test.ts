import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeDb } from "./helpers/fakeDb";

let fake = createFakeDb();
vi.mock("../db", () => ({ db: () => fake.db }));

import { WatchError, watchFinish, watchHome, watchSession, watchSetDone, watchStart, watchUser, watchWeight } from "../watch";

const SECRET = "liran-watch-secret-0123456789";

beforeEach(() => {
  fake = createFakeDb();
  vi.stubEnv("WATCH_SECRET_LIRAN", SECRET);
});

const req = (auth?: string) => new Request("https://x/api/watch/home", { headers: auth ? { authorization: auth } : {} });

describe("watchUser", () => {
  it("finds the user by bearer token", async () => {
    fake.queue("select", [{ id: 1, username: "liran", name: "לירן" }]);
    expect((await watchUser(req(`Bearer ${SECRET}`)))?.id).toBe(1);
  });
  it("rejects a wrong or missing token without loading users", async () => {
    expect(await watchUser(req())).toBeUndefined();
    expect(await watchUser(req(SECRET))).toBeUndefined();
    expect(fake.calls).toHaveLength(0);
    fake.queue("select", [{ id: 1, username: "liran", name: "לירן" }]);
    expect(await watchUser(req("Bearer nope-nope-nope-nope-nope-nope"))).toBeUndefined();
  });
});

describe("watchHome", () => {
  it("puts today's workout first and returns the open session", async () => {
    const tuesday = new Date("2026-12-01T06:00:00Z");
    fake.queue(
      "select",
      [
        { id: 2, name: "בית – ראשון", dayOfWeek: 0 },
        { id: 1, name: "כוח – שלישי", dayOfWeek: 2 },
        { id: 3, name: "חופשי", dayOfWeek: null },
      ],
      [],
      [{ id: 9, workoutId: 1, name: "כוח – שלישי", startedAt: new Date("2026-12-01T05:30:00Z") }],
    );
    const home = await watchHome(1, tuesday);
    expect(home.workouts[0]).toEqual({ id: 1, name: "כוח – שלישי", day: "שלישי", today: true });
    expect(home.workouts.find((w) => w.id === 3)?.day).toBeNull();
    expect(home.openSession).toEqual({ id: 9, workoutId: 1, name: "כוח – שלישי", startedAt: "2026-12-01T05:30:00.000Z" });
  });
  it("counts one-off moves: moved to today shows as today, moved away doesn't", async () => {
    const friday = new Date("2026-12-25T06:00:00Z");
    fake.queue(
      "select",
      [
        { id: 3, name: "כוח – שישי", dayOfWeek: 5 },
        { id: 4, name: "כוח – ראשון", dayOfWeek: 0 },
      ],
      [
        { id: 1, workoutId: 3, fromDate: "2026-12-25", toDate: "2026-12-26" },
        { id: 2, workoutId: 4, fromDate: "2026-12-27", toDate: "2026-12-25" },
      ],
      [],
    );
    const home = await watchHome(1, friday);
    expect(home.workouts.map((w) => [w.id, w.today])).toEqual([
      [4, true],
      [3, false],
    ]);
  });
  it("returns no open session when there is none", async () => {
    fake.queue("select", [], []);
    expect((await watchHome(1)).openSession).toBeNull();
  });
});

describe("watchStart", () => {
  it("refuses a workout the user doesn't own", async () => {
    fake.queue("select", []);
    await expect(watchStart(1, 5)).rejects.toMatchObject({ status: 404 });
    expect(fake.of("insert")).toHaveLength(0);
  });
  it("opens or resumes a session", async () => {
    fake.queue("select", [{ id: 5 }], [{ id: 12 }]);
    expect(await watchStart(1, 5)).toEqual({ sessionId: 12 });
  });
});

describe("watchSession", () => {
  const exRow = (p: Record<string, unknown>) => ({
    section: "חלק עיקרי",
    kind: "sets",
    sets: 2,
    reps: "10",
    pair: null,
    tip: null,
    defaultWeight: null,
    mediaId: null,
    position: 0,
    archived: false,
    workoutId: 1,
    ...p,
  });

  it("builds steps with done flags and the logged, previous or default weight", async () => {
    fake.queue(
      "select",
      [{ id: 9, workoutId: 1, name: "כוח – שלישי", startedAt: new Date("2026-12-01T06:00:00Z"), finishedAt: null }],
      [
        exRow({ id: 10, name: "חימום", kind: "check", sets: 1 }),
        exRow({ id: 11, name: "לחיצת חזה", defaultWeight: "47.5" }),
        exRow({ id: 12, name: "חתירה", defaultWeight: "15" }),
        exRow({ id: 13, name: "פולי", defaultWeight: "35" }),
      ],
      [{ sessionId: 9, exerciseId: 10, setIndex: 0 }, { sessionId: 9, exerciseId: 11, setIndex: 0 }],
      [{ sessionId: 9, exerciseId: 11, weight: "45" }],
      [{ exerciseId: 12, weight: "17.5" }, { exerciseId: 12, weight: "15" }],
    );
    const s = await watchSession(1, 9);
    expect(s.session).toMatchObject({ id: 9, name: "כוח – שלישי", finishedAt: null });
    expect(s.steps.map((x) => x.key)).toEqual(["10-0", "11-0", "11-1", "12-0", "12-1", "13-0", "13-1"]);
    expect(s.nextIndex).toBe(2);
    expect(s.doneCount).toBe(2);
    const w = (k: string) => s.steps.find((x) => x.key === k);
    expect(w("10-0")).toMatchObject({ weight: null, done: true });
    expect(w("11-1")).toMatchObject({ weight: 45, weightLogged: true }); // logged this session
    expect(w("12-0")).toMatchObject({ weight: 17.5, weightLogged: false }); // newest previous session
    expect(w("13-0")).toMatchObject({ weight: 35 }); // plan default
  });

  it("shows the library's shared cues plus the workout's note, without video lines", async () => {
    fake.queue(
      "select",
      [{ id: 9, workoutId: 1, name: "כוח – שישי", startedAt: new Date("2026-12-01T06:00:00Z"), finishedAt: null }],
      [
        exRow({ id: 20, name: "ירך אחורית", kind: "check", sets: 1, tip: "old\nסרטון הדגמה: https://youtube.com/shorts/HhkHXsNL2qs", libraryId: 4, note: "רק בשישי" }),
        exRow({ id: 21, name: "לא מקושר", tip: "גב ישר\nסרטון הדגמה: https://youtube.com/shorts/HhkHXsNL2qs", libraryId: null }),
      ],
      [],
      [],
      [],
      [{ id: 4, userId: 1, name: "ירך אחורית", tip: "גב ישר", mediaId: null, shortUrl: "https://youtube.com/shorts/HhkHXsNL2qs" }],
    );
    const s = await watchSession(1, 9);
    expect(s.steps.find((x) => x.exerciseId === 20)?.cues).toEqual(["גב ישר", "רק בשישי"]);
    expect(s.steps.find((x) => x.exerciseId === 21)?.cues).toEqual(["גב ישר"]);
  });

  it("is a 404 for another user's session", async () => {
    fake.queue("select", []);
    await expect(watchSession(2, 9)).rejects.toBeInstanceOf(WatchError);
  });
});

describe("writes", () => {
  it("marks a set after checking the session and the exercise", async () => {
    fake.queue("select", [{ id: 9 }], [{ id: 11 }]);
    await watchSetDone(1, 9, 11, 1, true);
    expect(fake.of("insert")[0].values).toEqual({ sessionId: 9, exerciseId: 11, setIndex: 1 });
  });
  it("refuses an exercise from another workout", async () => {
    fake.queue("select", [{ id: 9 }], []);
    await expect(watchSetDone(1, 9, 99, 0, true)).rejects.toMatchObject({ status: 404 });
    expect(fake.of("insert")).toHaveLength(0);
  });
  it("refuses an out-of-range set index", async () => {
    fake.queue("select", [{ id: 9 }], [{ id: 11 }]);
    await expect(watchSetDone(1, 9, 11, -1, true)).rejects.toMatchObject({ status: 400 });
  });
  it("refuses another user's session", async () => {
    fake.queue("select", []);
    await expect(watchWeight(2, 9, 11, 50)).rejects.toMatchObject({ status: 404 });
    fake.queue("select", []);
    await expect(watchFinish(2, 9)).rejects.toMatchObject({ status: 404 });
    expect(fake.of("insert")).toHaveLength(0);
    expect(fake.of("update")).toHaveLength(0);
  });
  it("saves a weight and finishes", async () => {
    fake.queue("select", [{ id: 9 }], [{ id: 11 }], [{ id: 9 }]);
    expect(await watchWeight(1, 9, 11, "47,5")).toEqual({ weight: 47.5 });
    await watchFinish(1, 9);
    expect(fake.of("update")).toHaveLength(1);
  });
});
