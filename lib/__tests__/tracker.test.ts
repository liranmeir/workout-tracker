import { describe, expect, it } from "vitest";
import { fmtClock, groupBlocks, nextSet, parseCues, parseTimed, progress, restAfter, setOrder, stepWeight, supersetRound } from "../tracker";

describe("fmtClock", () => {
  it("formats minutes and zero-padded seconds", () => {
    expect(fmtClock(0)).toBe("0:00");
    expect(fmtClock(65)).toBe("1:05");
    expect(fmtClock(21 * 60 + 24)).toBe("21:24");
  });
  it("keeps counting minutes past an hour", () => {
    expect(fmtClock(582 * 60 + 52)).toBe("582:52");
  });
  it("clamps negatives and drops fractions", () => {
    expect(fmtClock(-5)).toBe("0:00");
    expect(fmtClock(9.9)).toBe("0:09");
  });
});

describe("progress", () => {
  it("counts only planned keys that are done", () => {
    const keys = ["1-0", "1-1", "2-0", "3-0"];
    expect(progress(keys, new Set(["1-0", "2-0", "9-9"]))).toEqual({ count: 2, total: 4, pct: 50 });
  });
  it("rounds the percentage", () => {
    const keys = Array.from({ length: 26 }, (_, i) => `x-${i}`);
    expect(progress(keys, new Set(keys.slice(0, 7))).pct).toBe(27);
  });
  it("handles an empty plan", () => {
    expect(progress([], new Set())).toEqual({ count: 0, total: 0, pct: 0 });
  });
});

describe("parseCues", () => {
  it("splits on new lines and semicolons and trims", () => {
    expect(parseCues("  גב ישר \nירידה איטית;  נושפים בדחיפה ")).toEqual(["גב ישר", "ירידה איטית", "נושפים בדחיפה"]);
  });
  it("keeps commas inside a cue", () => {
    expect(parseCues("חזה פתוח, מושכים לבטן")).toEqual(["חזה פתוח, מושכים לבטן"]);
  });
  it("drops blank lines and handles empty tips", () => {
    expect(parseCues("א\n\n \nב")).toEqual(["א", "ב"]);
    expect(parseCues("")).toEqual([]);
    expect(parseCues(null)).toEqual([]);
    expect(parseCues(undefined)).toEqual([]);
  });
});

describe("parseTimed", () => {
  it("reads seconds", () => {
    expect(parseTimed("40 שנ׳")).toEqual({ seconds: 40, rounds: 1 });
    expect(parseTimed("30 שניות")).toEqual({ seconds: 30, rounds: 1 });
    expect(parseTimed("45s")).toEqual({ seconds: 45, rounds: 1 });
  });
  it("runs two rounds for per-side holds", () => {
    expect(parseTimed("30 שנ׳ לכל צד")).toEqual({ seconds: 30, rounds: 2 });
  });
  it("reads minutes", () => {
    expect(parseTimed("1 דק׳")).toEqual({ seconds: 60, rounds: 1 });
  });
  it("ignores rep-based exercises", () => {
    expect(parseTimed("8–10")).toBeNull();
    expect(parseTimed("10 לכל רגל")).toBeNull();
    expect(parseTimed("10 לכל צד")).toBeNull();
    expect(parseTimed("")).toBeNull();
    expect(parseTimed(null)).toBeNull();
  });
  it("rejects absurd durations", () => {
    expect(parseTimed("900 שנ׳")).toBeNull();
  });
});


const ex = (id: number, pair: string | null, sets = 3, kind: "sets" | "check" = "sets") => ({ id, pair, sets, kind });

describe("groupBlocks", () => {
  it("joins neighbours with the same pair letter into a superset", () => {
    const b = groupBlocks([ex(1, null), ex(2, "A"), ex(3, "A"), ex(4, "B"), ex(5, "B"), ex(6, null)]);
    expect(b.map((x) => [x.pair, x.items.map((e) => e.id)])).toEqual([
      [null, [1]],
      ["A", [2, 3]],
      ["B", [4, 5]],
      [null, [6]],
    ]);
  });
  it("treats a lone paired exercise as a single", () => {
    const b = groupBlocks([ex(1, "A"), ex(2, null), ex(3, "A")]);
    expect(b.map((x) => x.pair)).toEqual([null, null, null]);
  });
});

describe("setOrder", () => {
  it("alternates a superset by round", () => {
    expect(setOrder({ pair: "A", items: [ex(1, "A", 2), ex(2, "A", 3)] })).toEqual(["1-0", "2-0", "1-1", "2-1", "2-2"]);
  });
  it("runs single exercises set after set, checks once", () => {
    expect(setOrder({ pair: null, items: [ex(7, null, 2)] })).toEqual(["7-0", "7-1"]);
    expect(setOrder({ pair: null, items: [ex(8, null, 1, "check")] })).toEqual(["8-0"]);
  });
});

describe("nextSet", () => {
  const blocks = groupBlocks([ex(1, null, 1, "check"), ex(2, "A", 3), ex(3, "A", 3)]);
  it("finds the first undone set in workout order", () => {
    expect(nextSet(blocks, new Set(["1-0", "2-0"]))).toEqual({ id: 3, index: 0 });
    expect(nextSet(blocks, new Set(["1-0", "2-0", "3-0"]))).toEqual({ id: 2, index: 1 });
  });
  it("returns null when all is done", () => {
    expect(nextSet(blocks, new Set(["1-0", "2-0", "3-0", "2-1", "3-1", "2-2", "3-2"]))).toBeNull();
  });
});

describe("supersetRound", () => {
  const b = { pair: "A", items: [ex(2, "A", 3), ex(3, "A", 3)] };
  it("counts finished rounds", () => {
    expect(supersetRound(b, new Set())).toEqual({ round: 1, rounds: 3, complete: false });
    expect(supersetRound(b, new Set(["2-0", "3-0", "2-1"]))).toEqual({ round: 2, rounds: 3, complete: false });
  });
  it("caps at the last round when complete", () => {
    expect(supersetRound(b, new Set(["2-0", "3-0", "2-1", "3-1", "2-2", "3-2"]))).toEqual({ round: 3, rounds: 3, complete: true });
  });
});

describe("restAfter", () => {
  const b = { pair: "A", items: [ex(2, "A", 3), ex(3, "A", 2)] };
  it("rests only after the last exercise of the round", () => {
    expect(restAfter(b, 2, 0)).toBe(false);
    expect(restAfter(b, 3, 0)).toBe(true);
    expect(restAfter(b, 2, 2)).toBe(true); // A2 has no third set
  });
  it("always rests after a single exercise", () => {
    expect(restAfter({ pair: null, items: [ex(5, null)] }, 5, 0)).toBe(true);
  });
});

describe("stepWeight", () => {
  it("steps 2.5 kg from 10 kg up and 1 kg below", () => {
    expect(stepWeight("52", 1)).toBe("54.5");
    expect(stepWeight("12.5", -1)).toBe("10");
    expect(stepWeight("10", -1)).toBe("9");
    expect(stepWeight("4", 1)).toBe("5");
    expect(stepWeight("9", 1)).toBe("10");
  });
  it("starts from zero and never goes negative", () => {
    expect(stepWeight("", 1)).toBe("1");
    expect(stepWeight(null, -1)).toBe("0");
    expect(stepWeight("abc", 1)).toBe("1");
  });
});
