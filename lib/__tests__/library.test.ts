import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeDb } from "./helpers/fakeDb";

let fake = createFakeDb();
vi.mock("../db", () => ({ db: () => fake.db }));

import {
  composeTip,
  ensureLibrary,
  entryPatch,
  extraCues,
  fillMissing,
  legacyTip,
  libraryLookup,
  missingDemos,
  normalizeVideoUrl,
  planEntry,
  resolveExercise,
  splitTip,
  updateLibraryEntry,
  applySuggestion,
  resolveSuggestion,
  setSuggestion,
  mergeShared,
  toOwn,
  linkShared,
  syncLegacy,
} from "../library";

beforeEach(() => {
  fake = createFakeDb();
});

const entry = (o: Record<string, unknown> = {}) => ({
  id: 1,
  userId: 1,
  name: "ירך אחורית",
  tip: null as string | null,
  mediaId: null as string | null,
  shortUrl: null as string | null,
  suggestedShortUrl: null as string | null,
  sharedId: null as number | null,
  createdAt: new Date(0),
  ...o,
});

describe("splitTip", () => {
  it("moves the video line out of the cues", () => {
    expect(splitTip("גב ישר\nסרטון הדגמה: https://youtube.com/shorts/HhkHXsNL2qs")).toEqual({
      cues: "גב ישר",
      videoUrl: "https://youtube.com/shorts/HhkHXsNL2qs",
    });
  });
  it("handles a tip that is only a video", () => {
    expect(splitTip("סרטון הדגמה: https://youtube.com/shorts/HhkHXsNL2qs")).toEqual({ cues: null, videoUrl: "https://youtube.com/shorts/HhkHXsNL2qs" });
  });
  it("keeps plain cues and trims blank lines", () => {
    expect(splitTip(" גב ישר \n\n מרפקים ב-45° ")).toEqual({ cues: "גב ישר\nמרפקים ב-45°", videoUrl: null });
    expect(splitTip(null)).toEqual({ cues: null, videoUrl: null });
  });
});

describe("normalizeVideoUrl", () => {
  it("keeps Shorts as Shorts and turns other links into watch links", () => {
    expect(normalizeVideoUrl(" https://www.youtube.com/shorts/qM5jviFhw9U?feature=share ")).toBe("https://youtube.com/shorts/qM5jviFhw9U");
    expect(normalizeVideoUrl("https://youtu.be/axgv7H_VQOo")).toBe("https://www.youtube.com/watch?v=axgv7H_VQOo");
    expect(normalizeVideoUrl("https://www.youtube.com/watch?v=axgv7H_VQOo")).toBe("https://www.youtube.com/watch?v=axgv7H_VQOo");
  });
  it("returns null for empty and undefined for a non-YouTube link", () => {
    expect(normalizeVideoUrl("  ")).toBeNull();
    expect(normalizeVideoUrl("https://vimeo.com/123")).toBeUndefined();
  });
});

describe("cue helpers", () => {
  it("extraCues keeps only the lines the library doesn't have", () => {
    expect(extraCues("גב ישר\nמול אבא", "גב ישר\nעקבים על הרצפה")).toBe("מול אבא");
    expect(extraCues("גב ישר\nסרטון הדגמה: https://youtube.com/shorts/HhkHXsNL2qs", "גב ישר")).toBeNull();
  });
  it("composeTip puts the workout note after the shared cues without repeats", () => {
    expect(composeTip("גב ישר\nחזה למעלה", "חזה למעלה\nמול אבא")).toBe("גב ישר\nחזה למעלה\nמול אבא");
    expect(composeTip(null, null)).toBeNull();
  });
  it("legacyTip adds the video line the old tracker reads", () => {
    expect(legacyTip("גב ישר", null, "https://youtube.com/shorts/HhkHXsNL2qs")).toBe("גב ישר\nסרטון הדגמה: https://youtube.com/shorts/HhkHXsNL2qs");
    expect(legacyTip(null, null, null)).toBeNull();
  });
});

describe("planEntry", () => {
  it("merges the Sunday and Friday hamstring stretch: demo from one, Short from both", () => {
    const plan = planEntry([
      { id: 33, name: "ירך אחורית", tip: "סרטון הדגמה: https://youtube.com/shorts/HhkHXsNL2qs", mediaId: "Hamstring_Stretch" },
      { id: 49, name: "ירך אחורית", tip: "סרטון הדגמה: https://youtube.com/shorts/HhkHXsNL2qs", mediaId: null },
    ]);
    expect(plan).toEqual({ tip: null, mediaId: "Hamstring_Stretch", shortUrl: "https://youtube.com/shorts/HhkHXsNL2qs" });
  });
  it("keeps the richest cues", () => {
    const plan = planEntry([
      { id: 196, name: "סקוואט", tip: "עקבים על הרצפה\nברכיים בכיוון האצבעות\nירידה איטית, עלייה מהירה", mediaId: "Bodyweight_Squat" },
      { id: 181, name: "סקוואט", tip: "מול אבא, באותו קצב", mediaId: "Bodyweight_Squat" },
    ]);
    expect(plan.tip).toBe("עקבים על הרצפה\nברכיים בכיוון האצבעות\nירידה איטית, עלייה מהירה");
  });
  it("ignores an invalid demo id", () => {
    expect(planEntry([{ id: 1, name: "x", tip: null, mediaId: "bad id!" }]).mediaId).toBeNull();
  });
});

describe("fillMissing / missingDemos", () => {
  it("only fills empty fields", () => {
    expect(fillMissing({ tip: "a", mediaId: null, shortUrl: null }, { tip: "b", mediaId: "M", shortUrl: null })).toEqual({ mediaId: "M" });
  });
  it("lists what's missing", () => {
    expect(missingDemos({ tip: null, mediaId: null, shortUrl: null })).toEqual(["gif", "short"]);
    expect(missingDemos({ tip: null, mediaId: "M", shortUrl: "u" })).toEqual([]);
  });
});

describe("resolveExercise", () => {
  it("uses the library and adds the workout's note", () => {
    const r = resolveExercise({ tip: "old", mediaId: null, note: "מול אבא", libraryId: 1 }, entry({ tip: "גב ישר", mediaId: "M", shortUrl: "u" }));
    expect(r).toEqual({ tip: "גב ישר\nמול אבא", sharedTip: "גב ישר", note: "מול אבא", mediaId: "M", shortUrl: "u" });
  });
  it("falls back to the row's own tip and video when not linked", () => {
    const r = resolveExercise({ tip: "גב ישר\nסרטון הדגמה: https://youtube.com/shorts/HhkHXsNL2qs", mediaId: "M" }, undefined);
    expect(r).toMatchObject({ tip: "גב ישר", mediaId: "M", shortUrl: "https://youtube.com/shorts/HhkHXsNL2qs", note: null });
  });
  it("libraryLookup finds an entry by name first", () => {
    const lib = new Map([[1, entry()], [2, entry({ id: 2, name: "תאומים" })]]);
    const find = libraryLookup(lib);
    expect(find({ name: "תאומים", libraryId: 1 })?.id).toBe(2);
    expect(find({ name: "אחר", libraryId: 1 })?.id).toBe(1);
  });
});

describe("entryPatch", () => {
  it("leaves out fields that weren't sent", () => {
    expect(entryPatch({})).toEqual({ patch: {} });
  });
  it("moves a video in the tip to shortUrl unless one was sent", () => {
    expect(entryPatch({ tip: "a\nhttps://youtube.com/shorts/HhkHXsNL2qs" })).toEqual({
      patch: { tip: "a", shortUrl: "https://youtube.com/shorts/HhkHXsNL2qs" },
    });
    expect(entryPatch({ tip: "a\nhttps://youtube.com/shorts/HhkHXsNL2qs", shortUrl: "" })).toEqual({ patch: { tip: "a", shortUrl: null } });
  });
  it("rejects a link that isn't YouTube", () => {
    expect(entryPatch({ shortUrl: "https://example.com" })).toHaveProperty("error");
  });
});

describe("ensureLibrary", () => {
  it("does nothing when every row is linked", async () => {
    fake.queue("select", [entry()], [{ id: 33, name: "ירך אחורית", tip: null, mediaId: null, libraryId: 1 }]);
    const lib = await ensureLibrary(1);
    expect([...lib.keys()]).toEqual([1]);
    expect(fake.of("insert")).toHaveLength(0);
    expect(fake.of("update")).toHaveLength(0);
  });

  it("creates one entry for same-named rows and links them, without touching their tip", async () => {
    fake.queue("select", [], [
      { id: 33, name: "ירך אחורית", tip: "סרטון הדגמה: https://youtube.com/shorts/HhkHXsNL2qs", mediaId: "Hamstring_Stretch", libraryId: null },
      { id: 49, name: "ירך אחורית", tip: "סרטון הדגמה: https://youtube.com/shorts/HhkHXsNL2qs", mediaId: null, libraryId: null },
    ]);
    fake.queue("insert", [entry({ id: 7, mediaId: "Hamstring_Stretch", shortUrl: "https://youtube.com/shorts/HhkHXsNL2qs" })]);
    const lib = await ensureLibrary(1);
    expect(fake.of("insert")[0].values).toEqual({
      userId: 1,
      name: "ירך אחורית",
      tip: null,
      mediaId: "Hamstring_Stretch",
      shortUrl: "https://youtube.com/shorts/HhkHXsNL2qs",
    });
    expect(fake.of("update").map((c) => c.set)).toEqual([
      { libraryId: 7, note: null },
      { libraryId: 7, note: null },
    ]);
    expect(lib.get(7)?.name).toBe("ירך אחורית");
  });

  it("keeps a row's different cues as its note", async () => {
    fake.queue("select", [], [
      { id: 196, name: "סקוואט", tip: "עקבים על הרצפה\nירידה איטית", mediaId: null, libraryId: null },
      { id: 181, name: "סקוואט", tip: "מול אבא, באותו קצב", mediaId: null, libraryId: null },
    ]);
    fake.queue("insert", [entry({ id: 8, name: "סקוואט", tip: "עקבים על הרצפה\nירידה איטית" })]);
    await ensureLibrary(1);
    expect(fake.of("update").map((c) => c.set)).toEqual([
      { libraryId: 8, note: null },
      { libraryId: 8, note: "מול אבא, באותו קצב" },
    ]);
  });

  it("fills an existing entry's empty demo and relinks a renamed row", async () => {
    fake.queue("select", [entry({ id: 3, name: "תאומים" }), entry({ id: 4, name: "ישן" })], [
      { id: 51, name: "תאומים", tip: null, mediaId: "Calf_Stretch", libraryId: 4 },
    ]);
    const lib = await ensureLibrary(1);
    expect(fake.of("insert")).toHaveLength(0);
    expect(fake.of("update").map((c) => c.set)).toEqual([{ mediaId: "Calf_Stretch" }, { libraryId: 3, note: null }]);
    expect(lib.get(3)?.mediaId).toBe("Calf_Stretch");
  });
});

describe("updateLibraryEntry", () => {
  it("rejects a bad link before reading anything", async () => {
    expect(await updateLibraryEntry(1, { id: 1 }, { shortUrl: "nope" })).toHaveProperty("error");
    expect(fake.calls).toHaveLength(0);
  });

  it("returns an error for an exercise that isn't in this user's library", async () => {
    fake.queue("select", [entry()], []);
    expect(await updateLibraryEntry(1, { id: 99 }, { tip: "x" })).toEqual({ error: expect.stringContaining("not found") });
  });

  it("updates the entry once and refreshes every linked row", async () => {
    // library, rows, curator (none), followers, linked rows
    fake.queue("select", [entry()], [], [], [], [
      { id: 33, libraryId: 1, note: null },
      { id: 49, libraryId: 1, note: "רק בשישי" },
    ]);
    const res = await updateLibraryEntry(1, { name: "ירך אחורית" }, { shortUrl: "https://youtube.com/shorts/HhkHXsNL2qs", tip: "גב ישר" });
    expect(res).toMatchObject({ entry: { tip: "גב ישר", shortUrl: "https://youtube.com/shorts/HhkHXsNL2qs" } });
    const sets = fake.of("update").map((c) => c.set);
    expect(sets[0]).toEqual({ tip: "גב ישר", shortUrl: "https://youtube.com/shorts/HhkHXsNL2qs" });
    expect(sets.slice(1)).toEqual([
      { tip: "גב ישר\nסרטון הדגמה: https://youtube.com/shorts/HhkHXsNL2qs", mediaId: null },
      { tip: "גב ישר\nרק בשישי\nסרטון הדגמה: https://youtube.com/shorts/HhkHXsNL2qs", mediaId: null },
    ]);
  });
});

describe("suggested Shorts", () => {
  const S = "https://youtube.com/shorts/qM5jviFhw9U";
  it("accept moves the suggestion into shortUrl", () => {
    expect(applySuggestion({ shortUrl: null, suggestedShortUrl: S }, { action: "accept" })).toEqual({ shortUrl: S, suggestedShortUrl: null });
  });
  it("accept without a suggestion is an error", () => {
    expect(applySuggestion({ shortUrl: null, suggestedShortUrl: null }, { action: "accept" })).toHaveProperty("error");
  });
  it("dismiss keeps the current Short and clears the suggestion", () => {
    expect(applySuggestion({ shortUrl: "x", suggestedShortUrl: S }, { action: "dismiss" })).toEqual({ shortUrl: "x", suggestedShortUrl: null });
  });
  it("replace saves the pasted link in canonical form", () => {
    expect(applySuggestion({ shortUrl: null, suggestedShortUrl: S }, { action: "replace", url: " https://www.youtube.com/shorts/HhkHXsNL2qs?si=abc " })).toEqual({
      shortUrl: "https://youtube.com/shorts/HhkHXsNL2qs",
      suggestedShortUrl: null,
    });
    expect(applySuggestion({ shortUrl: null, suggestedShortUrl: S }, { action: "replace", url: "hello" })).toHaveProperty("error");
  });

  it("setSuggestion rejects a non-YouTube link before reading", async () => {
    expect(await setSuggestion(1, { id: 1 }, "https://example.com")).toHaveProperty("error");
    expect(fake.calls).toHaveLength(0);
  });

  it("setSuggestion stores the link only as a suggestion", async () => {
    fake.queue("select", [entry({ name: "תאומים" })], []);
    const res = await setSuggestion(1, { name: "תאומים" }, "https://www.youtube.com/shorts/cc0k8cQxeEU");
    expect(res).toMatchObject({ entry: { suggestedShortUrl: "https://youtube.com/shorts/cc0k8cQxeEU", shortUrl: null } });
    expect(fake.of("update").map((c) => c.set)).toEqual([{ suggestedShortUrl: "https://youtube.com/shorts/cc0k8cQxeEU" }]);
  });

  it("accepting saves it for every workout (legacy copies refreshed)", async () => {
    fake.queue("select", [entry({ suggestedShortUrl: S })], [], [], [], [{ id: 33, libraryId: 1, note: null }]);
    const res = await resolveSuggestion(1, 1, { action: "accept" });
    expect(res).toMatchObject({ entry: { shortUrl: S, suggestedShortUrl: null } });
    const sets = fake.of("update").map((c) => c.set);
    expect(sets[0]).toEqual({ shortUrl: S, suggestedShortUrl: null });
    expect(sets[1]).toEqual({ tip: `סרטון הדגמה: ${S}`, mediaId: null });
  });

  it("skipping touches nothing but the suggestion", async () => {
    fake.queue("select", [entry({ suggestedShortUrl: S })], []);
    await resolveSuggestion(1, 1, { action: "dismiss" });
    expect(fake.of("update").map((c) => c.set)).toEqual([{ shortUrl: null, suggestedShortUrl: null }]);
  });
});

describe("shared library", () => {
  const S1 = "https://youtube.com/shorts/HhkHXsNL2qs";
  const S2 = "https://youtube.com/shorts/qM5jviFhw9U";
  // Liran (admin, user 1) owns the shared entry; Ben (user 4) follows it.
  const shared = entry({ id: 1, userId: 1, tip: "גב ישר", mediaId: "Hamstring_Stretch", shortUrl: S1 });
  const ben = (o: Record<string, unknown> = {}) => entry({ id: 40, userId: 4, sharedId: 1, ...o });

  it("mergeShared fills empty fields from the shared entry and marks overrides", () => {
    const m = mergeShared(ben({ shortUrl: S2, tip: "גב ישר" }), shared);
    expect(m).toMatchObject({ shared: true, tip: "גב ישר", mediaId: "Hamstring_Stretch", shortUrl: S2, overrides: ["shortUrl"] });
    expect(m.own).toEqual({ tip: "גב ישר", mediaId: null, shortUrl: S2 });
    expect(mergeShared(entry(), null)).toMatchObject({ shared: false, overrides: [], sharedFields: null });
  });

  it("toOwn stores a value equal to the shared one as empty, and empty means back to shared", () => {
    expect(toOwn({ shortUrl: S1, tip: "אחר" }, shared)).toEqual({ shortUrl: null, tip: "אחר" });
    expect(toOwn({ shortUrl: null }, shared)).toEqual({ shortUrl: null });
    expect(toOwn({ shortUrl: S1 }, null)).toEqual({ shortUrl: S1 });
  });

  it("linkShared links entries with the same name and keeps links made by hand", async () => {
    const lib = new Map([
      [40, ben({ sharedId: null })],
      [41, ben({ id: 41, name: "פלנק", sharedId: 7 })],
      [42, ben({ id: 42, name: "כדרור", sharedId: null })],
    ]);
    await linkShared(lib, new Map([["ירך אחורית", shared]]));
    expect(fake.of("update").map((c) => c.set)).toEqual([{ sharedId: 1 }]);
    expect(lib.get(40)?.sharedId).toBe(1);
    expect(lib.get(42)?.sharedId).toBeNull();
  });

  // ensureLibrary (library, rows), curator, shared library; then syncLegacy: followers, shared by id, rows.
  const benUpdate = (own: ReturnType<typeof ben>, rows: unknown[] = []) =>
    fake.queue("select", [own], [], [{ id: 1 }], [shared], [], [shared], rows);

  it("a follower's change is stored on their own entry only", async () => {
    benUpdate(ben(), [{ id: 215, libraryId: 40, note: null }]);
    const res = await updateLibraryEntry(4, { id: 40 }, { shortUrl: S2 });
    expect(res).toMatchObject({ entry: { shortUrl: S2, tip: "גב ישר", overrides: ["shortUrl"] } });
    const sets = fake.of("update").map((c) => c.set);
    expect(sets[0]).toEqual({ shortUrl: S2 });
    expect(sets[1]).toEqual({ tip: `גב ישר\nסרטון הדגמה: ${S2}`, mediaId: "Hamstring_Stretch" });
  });

  it("saving the shared value changes nothing, and '' brings the shared one back", async () => {
    benUpdate(ben());
    await updateLibraryEntry(4, { id: 40 }, { shortUrl: S1, tip: "גב ישר" });
    expect(fake.of("update")).toHaveLength(0);

    fake = createFakeDb();
    benUpdate(ben({ shortUrl: S2 }));
    const res = await updateLibraryEntry(4, { id: 40 }, { shortUrl: "" });
    expect(fake.of("update")[0].set).toEqual({ shortUrl: null });
    expect(res).toMatchObject({ entry: { shortUrl: S1, overrides: [] } });
  });

  it("a change to the shared entry refreshes followers' rows that don't override it", async () => {
    fake.queue("select", [ben(), ben({ id: 41, userId: 2, mediaId: "Own_Gif" })], [
      { id: 33, libraryId: 1, note: null },
      { id: 215, libraryId: 40, note: null },
      { id: 300, libraryId: 41, note: null },
    ]);
    await syncLegacy([shared]);
    const sets = fake.of("update").map((c) => c.set);
    expect(sets).toHaveLength(3);
    expect(sets[1]).toEqual({ tip: `גב ישר\nסרטון הדגמה: ${S1}`, mediaId: "Hamstring_Stretch" });
    expect(sets[2]).toEqual({ tip: `גב ישר\nסרטון הדגמה: ${S1}`, mediaId: "Own_Gif" });
  });

  it("accepting a suggestion equal to the shared Short just clears the suggestion", async () => {
    fake.queue("select", [ben({ suggestedShortUrl: S1 })], [], [{ id: 1 }], [shared], [], [shared], []);
    const res = await resolveSuggestion(4, 40, { action: "accept" });
    expect(fake.of("update")[0].set).toEqual({ shortUrl: null, suggestedShortUrl: null });
    expect(res).toMatchObject({ entry: { shortUrl: S1, suggestedShortUrl: null } });
  });
});
