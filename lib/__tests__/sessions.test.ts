import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeDb } from "./helpers/fakeDb";

let fake = createFakeDb();
vi.mock("../db", () => ({ db: () => fake.db }));

import { restartSessionClock } from "../sessions";

beforeEach(() => {
  fake = createFakeDb();
});

describe("restartSessionClock", () => {
  it("sets started_at to now and returns it", async () => {
    const now = new Date("2026-11-20T05:55:00Z");
    fake.queue("update", [{ startedAt: now }]);
    expect(await restartSessionClock(2, now)).toEqual({ startedAt: now.toISOString() });
    expect(fake.of("update")[0].set).toEqual({ startedAt: now });
  });

  it("only touches started_at, keeping logged sets", async () => {
    fake.queue("update", [{ startedAt: new Date() }]);
    await restartSessionClock(2);
    expect(Object.keys(fake.of("update")[0].set as object)).toEqual(["startedAt"]);
    expect(fake.of("delete")).toHaveLength(0);
  });

  it("returns an error for a missing session", async () => {
    fake.queue("update", []);
    expect(await restartSessionClock(99)).toEqual({ error: "session 99 not found" });
  });

  it("rejects an invalid id without touching the db", async () => {
    expect(await restartSessionClock(0)).toEqual({ error: "invalid session" });
    expect(await restartSessionClock(1.5)).toEqual({ error: "invalid session" });
    expect(fake.calls).toHaveLength(0);
  });
});

import { findOrCreateSession, finishSessionAt, parseWeight, setSessionWeight, setSetDone } from "../sessions";

describe("parseWeight", () => {
  it("accepts numbers, decimal commas and zero", () => {
    expect(parseWeight("47,5")).toBe(47.5);
    expect(parseWeight(10)).toBe(10);
    expect(parseWeight("0")).toBe(0);
  });
  it("treats empty, negative and junk as no weight", () => {
    for (const v of ["", "  ", "-5", "abc", null, undefined, Number.NaN]) expect(parseWeight(v as never)).toBeNull();
  });
});

describe("findOrCreateSession", () => {
  it("resumes an open session", async () => {
    fake.queue("select", [{ id: 7 }]);
    expect(await findOrCreateSession(1)).toBe(7);
    expect(fake.of("insert")).toHaveLength(0);
  });
  it("creates a session when none is open", async () => {
    fake.queue("select", []);
    fake.queue("insert", [{ id: 8 }]);
    expect(await findOrCreateSession(1)).toBe(8);
    expect(fake.of("insert")[0].values).toEqual({ workoutId: 1 });
  });
});

describe("set and weight writes", () => {
  it("marks and unmarks a set", async () => {
    await setSetDone(3, 4, 1, true);
    expect(fake.of("insert")[0].values).toEqual({ sessionId: 3, exerciseId: 4, setIndex: 1 });
    await setSetDone(3, 4, 1, false);
    expect(fake.of("delete")).toHaveLength(1);
  });
  it("stores a parsed weight and returns it", async () => {
    expect(await setSessionWeight(3, 4, "12,5")).toBe(12.5);
    expect(fake.of("insert")[0].values).toEqual({ sessionId: 3, exerciseId: 4, weight: "12.5" });
  });
  it("clears the weight for empty input", async () => {
    expect(await setSessionWeight(3, 4, "")).toBeNull();
    expect(fake.of("delete")).toHaveLength(1);
    expect(fake.of("insert")).toHaveLength(0);
  });
  it("finishes at the given time", async () => {
    const now = new Date("2026-12-01T08:00:00Z");
    await finishSessionAt(3, now);
    expect(fake.of("update")[0].set).toEqual({ finishedAt: now });
  });
});
