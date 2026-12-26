"use client";

import { useMemo, useState, useTransition } from "react";
import { saveLibraryExercise } from "@/lib/actions";
import { parseCues } from "@/lib/tracker";
import { youtubeIdFromText } from "@/lib/youtube";
import ExerciseDemo from "./ExerciseDemo";
import MediaPicker from "./MediaPicker";

export type LibraryItem = {
  id: number;
  name: string;
  tip: string;
  mediaId: string;
  shortUrl: string;
  workouts: string[];
  missing: string[];
};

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
      const next = { ...item, tip: res.tip, mediaId: res.mediaId, shortUrl: res.shortUrl };
      onSaved({ ...next, missing: missingOf(next) });
      setDraft({ ...next, missing: missingOf(next) });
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
          </span>
        </span>
        <span className="chev" aria-hidden>▾</span>
      </button>
      {open && (
        <div className="lib-body stack">
          <label className="f">
            דגשים (דגש בכל שורה)
            <textarea rows={3} value={draft.tip} onChange={(e) => setDraft({ ...draft, tip: e.target.value })} />
          </label>
          <MediaPicker value={draft.mediaId} onChange={(mediaId) => setDraft({ ...draft, mediaId })} />
          <label className="f">
            קישור Shorts
            <input
              dir="ltr"
              inputMode="url"
              value={draft.shortUrl}
              placeholder="https://youtube.com/shorts/…"
              onChange={(e) => setDraft({ ...draft, shortUrl: e.target.value })}
            />
          </label>
          {draft.shortUrl && !youtubeIdFromText(draft.shortUrl) && <span className="meta">צריך קישור של YouTube</span>}
          {error && <div className="error" role="alert">{error}</div>}
          <div className="row ex-foot">
            <button type="button" className="btn small" onClick={() => (setDraft(item), setOpen(false))}>ביטול</button>
            <button type="button" className="btn small primary" onClick={save} disabled={pending}>
              {pending ? "שומר…" : "שמירה לכל האימונים"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function ExerciseLibrary({ items: initial }: { items: LibraryItem[] }) {
  const [items, setItems] = useState(initial);
  const [filter, setFilter] = useState<"all" | "missing">("all");
  const missing = useMemo(() => items.filter((i) => i.missing.length), [items]);
  const shown = filter === "missing" ? missing : items;

  return (
    <main className="page">
      <h1 className="page-title">ספריית תרגילים</h1>
      <p className="sub">דגשים, GIF ו-Shorts נשמרים פעם אחת לכל תרגיל ומופיעים בכל האימונים שבהם הוא נמצא.</p>
      <div className="seg lib-filter" role="radiogroup" aria-label="סינון">
        <button type="button" role="radio" aria-checked={filter === "all"} className={filter === "all" ? "on" : ""} onClick={() => setFilter("all")}>
          הכל · {items.length}
        </button>
        <button type="button" role="radio" aria-checked={filter === "missing"} className={filter === "missing" ? "on" : ""} onClick={() => setFilter("missing")}>
          חסר GIF או Shorts · {missing.length}
        </button>
      </div>
      {shown.length === 0 && <div className="card empty">{filter === "missing" ? "לכל התרגילים יש GIF ו-Shorts 🎉" : "אין עדיין תרגילים."}</div>}
      <div className="card lib-list">
        {shown.map((it) => (
          <Item key={it.id} item={it} onSaved={(n) => setItems((cur) => cur.map((x) => (x.id === n.id ? n : x)))} />
        ))}
      </div>
    </main>
  );
}
