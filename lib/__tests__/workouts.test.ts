import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeDb } from "./helpers/fakeDb";

let fake = createFakeDb();
vi.mock("../db", () => ({ db: () => fake.db }));

type Entry = { id: number; userId: number; name: string; tip: string | null; mediaId: string | null; shortUrl: string | null; createdAt: Date };
const lib = vi.hoisted(() => ({
  entries: new Map<string, Entry>(),
  changed: new Set<string>(),
  synced: [] as Entry[][],
}));
vi.mock("../library", async (orig) => {
  const real = await orig<typeof import("../library")>();
  return {
    ...real,
    ensureLibrary: vi.fn(async () => new Map([...lib.entries.values()].map((e) => [e.id, e]))),
    entryFor: vi.fn(async (_u: number, _by: unknown, name: string, patch: Partial<Entry>) => {
      const found = lib.entries.get(name);
      const entry = { id: found?.id ?? 900 + lib.entries.size, userId: 1, name, tip: null, mediaId: null, shortUrl: null, createdAt: new Date(0), ...found, ...patch };
      lib.entries.set(name, entry);
      return { entry, changed: lib.changed.has(name) };
    }),
    syncLegacy: vi.fn(async (entries: Entry[]) => void lib.synced.push(entries)),
    sharedLibrary: vi.fn(async () => new Map()),
    linkShared: vi.fn(async () => {}),
  };
});

import { upsertWorkout, type ExerciseInput } from "../workouts";

const ex = (o: Partial<ExerciseInput> = {}): ExerciseInput => ({
  section: "חלק עיקרי",
  name: "סקוואט",
  kind: "sets",
  sets: 3,
  reps: "8",
  pair: "",
  tip: "",
  defaultWeight: "",
  mediaId: "",
  ...o,
});
const input = (o: Partial<Parameters<typeof upsertWorkout>[0]> = {}) => ({
  name: "רגליים",
  dayOfWeek: 1,
  note: "",
  exercises: [ex()],
  ...o,
});

beforeEach(() => {
  fake = createFakeDb();
  lib.entries.clear();
  lib.changed.clear();
  lib.synced.length = 0;
});

describe("upsertWorkout validation", () => {
  it("rejects an empty name without touching the db", async () => {
    expect(await upsertWorkout(input({ name: "   " }), 1)).toEqual({ error: "צריך שם לאימון" });
    expect(fake.calls).toHaveLength(0);
  });
  it("rejects a workout with no named exercises", async () => {
    expect(await upsertWorkout(input({ exercises: [ex({ name: " " })] }), 1)).toEqual({ error: "צריך לפחות תרגיל אחד" });
    expect(fake.calls).toHaveLength(0);
  });
  it("returns an error when updating a missing workout", async () => {
    fake.queue("select", []);
    expect(await upsertWorkout(input({ id: 99 }), 1)).toEqual({ error: "workout 99 not found" });
  });
});

describe("upsertWorkout creating", () => {
  beforeEach(() => {
    fake.queue("insert", [{ id: 7 }], [{ id: 70 }]);
    fake.queue("select", []);
  });

  it("returns the new id and trims/normalises the workout", async () => {
    const res = await upsertWorkout(input({ name: "  רגליים ", note: "  ", dayOfWeek: 9 }), 1);
    expect(res).toEqual({ id: 7 });
    expect(fake.of("insert")[0].values).toEqual({ userId: 1, name: "רגליים", dayOfWeek: null, note: null });
  });

  it("sanitises exercise fields", async () => {
    await upsertWorkout(
      input({ exercises: [ex({ sets: 99, defaultWeight: "22,5", mediaId: "bad id!", pair: " ", tip: " tip " })] }),
      1,
    );
    expect(fake.of("insert")[1].values).toMatchObject({
      workoutId: 7,
      sets: 12,
      defaultWeight: "22.5",
      mediaId: null,
      pair: null,
      tip: "tip",
      position: 0,
    });
  });

  it("forces check items to a single set and drops non-numeric weights", async () => {
    await upsertWorkout(input({ exercises: [ex({ kind: "check", sets: 5, defaultWeight: "abc" })] }), 1);
    expect(fake.of("insert")[1].values).toMatchObject({ kind: "check", sets: 1, defaultWeight: null });
  });

  it("keeps a demo on check items (stretches, warm-ups)", async () => {
    await upsertWorkout(input({ exercises: [ex({ kind: "check", name: "תאומים", mediaId: "Calf_Stretch_Hands_Against_Wall" })] }), 1);
    expect(fake.of("insert")[1].values).toMatchObject({ kind: "check", mediaId: "Calf_Stretch_Hands_Against_Wall" });
  });

  it("archives rows that were removed instead of deleting them", async () => {
    await upsertWorkout(input(), 1);
    expect(fake.of("delete")).toHaveLength(0);
    expect(fake.of("update").at(-1)?.set).toEqual({ archived: true });
  });
});

describe("upsertWorkout updating", () => {
  it("refuses to update a workout owned by another user", async () => {
    fake.queue("select", []); // scoped lookup by (id, userId) finds nothing
    expect(await upsertWorkout(input({ id: 5 }), 2)).toEqual({ error: "workout 5 not found" });
    expect(fake.of("update")).toHaveLength(0);
    expect(fake.of("insert")).toHaveLength(0);
  });

  it("reuses an existing exercise with the same name so history stays linked", async () => {
    fake.queue("select", [{ id: 5 }], [{ id: 50, name: "סקוואט" }]);
    expect(await upsertWorkout(input({ id: 5 }), 1)).toEqual({ id: 5 });
    expect(fake.of("insert")).toHaveLength(0);
    expect(fake.of("update").some((c) => (c.set as { name?: string })?.name === "סקוואט")).toBe(true);
  });
});

describe("upsertWorkout and the exercise library", () => {
  it("rejects a Shorts link that isn't YouTube before touching the db", async () => {
    const res = await upsertWorkout(input({ exercises: [ex({ shortUrl: "https://example.com/x" })] }), 1);
    expect(res).toEqual({ error: expect.stringContaining("קישור Shorts לא תקין") });
    expect(fake.calls).toHaveLength(0);
  });

  it("links the row to its library entry and writes the legacy tip with the video", async () => {
    fake.queue("insert", [{ id: 7 }], [{ id: 70 }]);
    await upsertWorkout(
      input({ exercises: [ex({ name: "ירך אחורית", tip: "גב ישר\nסרטון הדגמה: https://youtube.com/shorts/HhkHXsNL2qs", note: "רק בשישי" })] }),
      1,
    );
    expect(lib.entries.get("ירך אחורית")).toMatchObject({ tip: "גב ישר", shortUrl: "https://youtube.com/shorts/HhkHXsNL2qs" });
    expect(fake.of("insert")[1].values).toMatchObject({
      libraryId: 900,
      note: "רק בשישי",
      tip: "גב ישר\nרק בשישי\nסרטון הדגמה: https://youtube.com/shorts/HhkHXsNL2qs",
    });
  });

  it("takes the demo and video from the library when the input leaves them out (MCP)", async () => {
    lib.entries.set("תאומים", { id: 5, userId: 1, name: "תאומים", tip: "עקב על הרצפה", mediaId: "Calf_Stretch", shortUrl: "https://youtube.com/shorts/abcdefghijk", createdAt: new Date(0) });
    fake.queue("insert", [{ id: 7 }], [{ id: 70 }]);
    await upsertWorkout(input({ exercises: [ex({ name: "תאומים", tip: undefined, mediaId: undefined })] }), 1);
    expect(fake.of("insert")[1].values).toMatchObject({
      libraryId: 5,
      mediaId: "Calf_Stretch",
      tip: "עקב על הרצפה\nסרטון הדגמה: https://youtube.com/shorts/abcdefghijk",
    });
  });

  it("keeps a row's own note when the input doesn't send one", async () => {
    fake.queue("select", [{ id: 5 }], [{ id: 50, name: "סקוואט", note: "מול אבא" }]);
    await upsertWorkout(input({ id: 5, exercises: [ex({ note: undefined })] }), 1);
    const set = fake.of("update").find((c) => (c.set as { name?: string })?.name === "סקוואט")?.set;
    expect(set).toMatchObject({ note: "מול אבא" });
  });

  it("refreshes other workouts' copies of an edited library entry", async () => {
    lib.changed.add("סקוואט");
    fake.queue("insert", [{ id: 7 }], [{ id: 70 }]);
    await upsertWorkout(input({ exercises: [ex({ tip: "חזה למעלה" })] }), 1);
    expect(lib.synced.at(-1)?.map((e) => e.name)).toEqual(["סקוואט"]);
  });
});
