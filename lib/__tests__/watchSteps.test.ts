import { describe, expect, it } from "vitest";
import { DEFAULT_REST_SEC, buildSteps, nextStepIndex, type StepExercise } from "../watchSteps";

let nextId = 1;
const ex = (p: Partial<StepExercise>): StepExercise => ({
  id: nextId++,
  section: "חלק עיקרי",
  name: "x",
  kind: "sets",
  sets: 3,
  reps: "10",
  pair: null,
  tip: null,
  ...p,
});

describe("buildSteps", () => {
  it("runs straight sets in order with rest between them and none after the last", () => {
    const a = ex({ name: "לחיצת חזה", sets: 2 });
    const steps = buildSteps([a]);
    expect(steps.map((s) => s.key)).toEqual([`${a.id}-0`, `${a.id}-1`]);
    expect(steps.map((s) => [s.setNumber, s.totalSets])).toEqual([[1, 2], [2, 2]]);
    expect(steps.map((s) => s.restSec)).toEqual([DEFAULT_REST_SEC, 0]);
  });

  it("alternates a superset set by set, resting only after each round", () => {
    const a = ex({ name: "A1", pair: "A", sets: 2 });
    const b = ex({ name: "A2", pair: "A", sets: 2 });
    const steps = buildSteps([a, b]);
    expect(steps.map((s) => `${s.name}:${s.setNumber}`)).toEqual(["A1:1", "A2:1", "A1:2", "A2:2"]);
    expect(steps.map((s) => s.restSec)).toEqual([0, DEFAULT_REST_SEC, 0, 0]);
  });

  it("drops a superset partner with fewer sets out of the later rounds", () => {
    const a = ex({ name: "A1", pair: "C", sets: 3 });
    const b = ex({ name: "A2", pair: "C", sets: 2 });
    expect(buildSteps([a, b]).map((s) => `${s.name}:${s.setNumber}`)).toEqual(["A1:1", "A2:1", "A1:2", "A2:2", "A1:3"]);
  });

  it("does not pair exercises with the same letter that aren't consecutive", () => {
    const a = ex({ name: "a", pair: "A", sets: 1 });
    const m = ex({ name: "m", sets: 1 });
    const b = ex({ name: "b", pair: "A", sets: 1 });
    expect(buildSteps([a, m, b]).map((s) => s.name)).toEqual(["a", "m", "b"]);
  });

  it("treats checklist items as one step with no rest", () => {
    const w = ex({ name: "חימום", kind: "check", sets: 3 });
    const a = ex({ name: "a", sets: 1 });
    const steps = buildSteps([w, a]);
    expect(steps[0]).toMatchObject({ key: `${w.id}-0`, kind: "check", totalSets: 1, restSec: 0 });
  });

  it("reads timed targets and cues", () => {
    const p = ex({ name: "פלאנק צידי", reps: "30 שנ׳ לכל צד", sets: 1, tip: "קו ישר\nאגן לא צונח" });
    expect(buildSteps([p])[0]).toMatchObject({ timedSeconds: 30, timedRounds: 2, cues: ["קו ישר", "אגן לא צונח"] });
    expect(buildSteps([ex({ reps: "8–10", sets: 1 })])[0]).toMatchObject({ timedSeconds: null, timedRounds: 1 });
  });

  it("uses a custom rest", () => expect(buildSteps([ex({ sets: 2 })], 90)[0].restSec).toBe(90));
  it("handles an empty workout", () => expect(buildSteps([])).toEqual([]));
});

describe("nextStepIndex", () => {
  const steps = [{ key: "1-0" }, { key: "1-1" }, { key: "2-0" }];
  it("finds the first undone step, even after a skipped one", () =>
    expect(nextStepIndex(steps, new Set(["1-0", "2-0"]))).toBe(1));
  it("returns -1 when all are done", () => expect(nextStepIndex(steps, new Set(["1-0", "1-1", "2-0"]))).toBe(-1));
});
