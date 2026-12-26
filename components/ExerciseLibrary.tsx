"use client";

import { useMemo, useState, useTransition } from "react";
import { actOnSuggestion, saveLibraryExercise } from "@/lib/actions";
import { parseCues } from "@/lib/tracker";
import { shortsSearchUrl, youtubeIdFromText } from "@/lib/youtube";
import ExerciseDemo from "./ExerciseDemo";
import MediaPicker from "./MediaPicker";
import ShortPicker, { pasteYoutubeLink } from "./ShortPicker";
import VideoDemo from "./VideoDemo";

export type LibraryItem = {
  id: number;
  name: string;
  tip: string;
  mediaId: string;
  shortUrl: string;
  /** A proposed Short waiting for review ("" when none). */
  suggestedShortUrl: string;
  workouts: string[];
  missing: string[];
  /** Follows the shared library: changes here are for this user only. */
  shared: boolean;
  /** Fields this user changed from the shared value. */
  overrides: string[];
  /** The shared values, for "back to the shared one" (null when not shared). */
  sharedFields: { tip: string; mediaId: string; shortUrl: string } | null;
};

type Field = "tip" | "mediaId" | "shortUrl";
const FIELD_LABEL: Record<Field, string> = { tip: "דגשים", mediaId: "GIF", shortUrl: "Short" };

/** Which fields of a draft differ from the shared values (what "שלי" marks). */
const overridesOf = (it: Pick<LibraryItem, Field | "sharedFields">): string[] =>
  it.sharedFields ? (["tip", "mediaId", "shortUrl"] as Field[]).filter((f) => it[f] !== it.sharedFields![f] && it[f] !== "") : [];

const missingOf = (it: Pick<LibraryItem, "mediaId" | "shortUrl">) => [...(it.mediaId ? [] : ["gif"]), ...(it.shortUrl ? [] : ["short"])];

function Item({ item, onSaved }: { item: LibraryItem; onSaved: (it: LibraryItem) => void }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(item);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const cues = parseCues(item.tip);

  const save = () =>
    start(async () => {
      setError(null);
      const res = await saveLibraryExercise(item.id, { tip: draft.tip, mediaId: draft.mediaId, shortUrl: draft.shortUrl });
      if ("error" in res) return setError(res.error ?? "שגיאה");
      const base = { ...item, tip: res.tip, mediaId: res.mediaId, shortUrl: res.shortUrl };
      const next = { ...base, missing: missingOf(base), overrides: overridesOf(base) };
      onSaved(next);
      setDraft(next);
      setOpen(false);
    });

  return (
    <div className={`lib-item${open ? " open" : ""}`}>
      <button type="button" className="lib-line" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className="xthumb">
          {item.mediaId ? (
            <ExerciseDemo mediaId={item.mediaId} name={item.name} size="sq" still />
          ) : (
            <span className="xph" aria-hidden="true">אין GIF</span>
          )}
        </span>
        <span className="xmain">
          <span className="xname">{item.name}</span>
          <span className="xmeta">{item.workouts.join(" · ")}</span>
          <span className="lib-flags">
            <span className={`flag${item.mediaId ? " ok" : ""}`}>{item.mediaId ? "✓" : "✕"} GIF</span>
            <span className={`flag${item.shortUrl ? " ok" : ""}`}>{item.shortUrl ? "✓" : "✕"} Shorts</span>
            {cues.length > 0 && <span className="flag ok">{cues.length} דגשים</span>}
            {item.suggestedShortUrl && <span className="flag">הצעה לסקירה</span>}
            {item.overrides.length > 0 && <span className="flag mine">שלי: {item.overrides.map((f) => FIELD_LABEL[f as Field]).join(", ")}</span>}
          </span>
        </span>
        <span className="chev" aria-hidden>▾</span>
      </button>
      {open && (
        <div className="lib-body stack">
          {item.shared && <p className="meta shared-note">מהספרייה המשותפת. מה שתשנה כאן יחול רק אצלך.</p>}
          <label className="f">
            דגשים (דגש בכל שורה)
            <textarea rows={3} value={draft.tip} onChange={(e) => setDraft({ ...draft, tip: e.target.value })} />
          </label>
          <MediaPicker value={draft.mediaId} onChange={(mediaId) => setDraft({ ...draft, mediaId })} />
          <ShortPicker value={draft.shortUrl} name={item.name} onChange={(shortUrl) => setDraft({ ...draft, shortUrl })} />
          {overridesOf(draft).length > 0 && (
            <div className="row back-shared">
              {(overridesOf(draft) as Field[]).map((f) => (
                <button key={f} type="button" className="btn small ghost" onClick={() => setDraft({ ...draft, [f]: draft.sharedFields![f] })}>
                  ↩ {FIELD_LABEL[f]} מהספרייה המשותפת
                </button>
              ))}
            </div>
          )}
          {error && <div className="error" role="alert">{error}</div>}
          <div className="row ex-foot">
            <button type="button" className="btn small" onClick={() => (setDraft(item), setOpen(false))}>ביטול</button>
            <button type="button" className="btn small primary" onClick={save} disabled={pending}>
              {pending ? "שומר…" : item.shared ? "שמירה (רק אצלי)" : "שמירה לכל האימונים"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** One suggested Short: watch it, then keep it, replace it with a link from the clipboard, or skip. */
function Review({ item, onDone }: { item: LibraryItem; onDone: (it: LibraryItem) => void }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const sid = youtubeIdFromText(item.suggestedShortUrl);
  const cur = youtubeIdFromText(item.shortUrl);

  const act = (a: Parameters<typeof actOnSuggestion>[1]) =>
    start(async () => {
      setError(null);
      const res = await actOnSuggestion(item.id, a);
      if ("error" in res) return setError(res.error ?? "שגיאה");
      const next = { ...item, shortUrl: res.shortUrl, suggestedShortUrl: "" };
      onDone({ ...next, missing: missingOf(next), overrides: overridesOf(next) });
    });
  const replace = () =>
    start(async () => {
      const url = await pasteYoutubeLink();
      if (!url) return setError("לא מצאתי קישור יוטיוב בלוח. העתק קישור מיוטיוב ונסה שוב.");
      act({ action: "replace", url });
    });

  return (
    <div className="review-item">
      <div className="review-head">
        <span className="xname">{item.name}</span>
        <span className="xmeta">{item.workouts.join(" · ")}</span>
      </div>
      <div className="review-body">
        {sid ? <VideoDemo videoId={sid} name={item.name} size="md" /> : <span className="short-empty">קישור לא תקין</span>}
        <div className="short-actions">
          <button type="button" className="btn small primary" disabled={pending || !sid} onClick={() => act({ action: "accept" })}>
            ✓ לשמור
          </button>
          <button type="button" className="btn small" disabled={pending} onClick={replace}>
            📋 להחליף מהלוח
          </button>
          <a className="btn small" href={shortsSearchUrl(item.name)} target="_blank" rel="noopener noreferrer">
            🔍 חיפוש ביוטיוב
          </a>
          <button type="button" className="btn small ghost" disabled={pending} onClick={() => act({ action: "dismiss" })}>
            דלג
          </button>
          {cur && <span className="meta">יש כבר Short שמור, ו"לשמור" יחליף אותו.</span>}
        </div>
      </div>
      {error && <div className="error" role="alert">{error}</div>}
    </div>
  );
}

export default function ExerciseLibrary({ items: initial, curator = false }: { items: LibraryItem[]; curator?: boolean }) {
  const [items, setItems] = useState(initial);
  const review = useMemo(() => items.filter((i) => i.suggestedShortUrl), [items]);
  const [filter, setFilter] = useState<"all" | "missing" | "review">(() => (initial.some((i) => i.suggestedShortUrl) ? "review" : "all"));
  const missing = useMemo(() => items.filter((i) => i.missing.length), [items]);
  const shown = filter === "missing" ? missing : items;
  const update = (n: LibraryItem) => setItems((cur) => cur.map((x) => (x.id === n.id ? n : x)));

  return (
    <main className="page">
      <h1 className="page-title">ספריית תרגילים</h1>
      <p className="sub">דגשים, GIF ו-Shorts נשמרים פעם אחת לכל תרגיל ומופיעים בכל האימונים שבהם הוא נמצא.</p>
      {curator && <p className="sub">הספרייה שלך משותפת לכל המשתמשים: מה שתשנה כאן יופיע אצל כולם, חוץ ממי שהחליף לעצמו.</p>}
      <div className="seg lib-filter" role="radiogroup" aria-label="סינון">
        <button type="button" role="radio" aria-checked={filter === "all"} className={filter === "all" ? "on" : ""} onClick={() => setFilter("all")}>
          הכל · {items.length}
        </button>
        <button type="button" role="radio" aria-checked={filter === "missing"} className={filter === "missing" ? "on" : ""} onClick={() => setFilter("missing")}>
          חסרים · {missing.length}
        </button>
        {(review.length > 0 || filter === "review") && (
          <button type="button" role="radio" aria-checked={filter === "review"} className={filter === "review" ? "on" : ""} onClick={() => setFilter("review")}>
            לסקירה · {review.length}
          </button>
        )}
      </div>
      {filter === "review" ? (
        <>
          <p className="sub">צפה בכל הצעה ובחר: לשמור, להחליף בקישור שהעתקת מיוטיוב, או לדלג. מה שתשמור יופיע בכל האימונים.</p>
          {review.length === 0 && <div className="card empty">סיימת לעבור על כל ההצעות 🎉</div>}
          <div className="card lib-list">
            {review.map((it) => (
              <Review key={it.id} item={it} onDone={update} />
            ))}
          </div>
        </>
      ) : (
        <>
          {shown.length === 0 && <div className="card empty">{filter === "missing" ? "לכל התרגילים יש GIF ו-Shorts 🎉" : "אין עדיין תרגילים."}</div>}
          <div className="card lib-list">
            {shown.map((it) => (
              <Item key={it.id} item={it} onSaved={update} />
            ))}
          </div>
        </>
      )}
    </main>
  );
}
