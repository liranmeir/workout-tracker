"use client";

import { Fragment, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { finishSession, reopenSession, restartTimer, saveWeight, toggleSet } from "@/lib/actions";
import { fmtWeight } from "@/lib/days";
import {
  type Block,
  fmtClock as fmt,
  groupBlocks,
  nextSet,
  parseCues,
  parseTimed,
  progress,
  restAfter,
  stepWeight,
  supersetRound,
} from "@/lib/tracker";
import ExerciseDemo from "./ExerciseDemo";
import VideoDemo from "./VideoDemo";
import { cuesWithoutVideo, youtubeIdFromText } from "@/lib/youtube";

export type TrackerExercise = {
  id: number;
  section: string;
  name: string;
  kind: "sets" | "check";
  sets: number;
  reps: string;
  pair: string | null;
  tip: string | null;
  mediaId: string | null;
  /** YouTube Shorts link from the exercise library. */
  videoUrl?: string | null;
  lastWeight: string | null;
  suggested: string | null;
};

type Props = {
  sessionId: number;
  title: string;
  note: string | null;
  startedAt: string;
  finished: boolean;
  exercises: TrackerExercise[];
  initialDone: string[];
  initialWeights: Record<string, string>;
};

const Check = ({ size = 14 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M5 12l5 5L20 7" />
  </svg>
);

export default function Tracker(p: Props) {
  const [done, setDone] = useState(() => new Set(p.initialDone));
  const [weights, setWeights] = useState<Record<string, string>>(() =>
    Object.fromEntries(Object.entries(p.initialWeights).map(([k, v]) => [k, fmtWeight(v) ?? ""])),
  );
  const [, startTransition] = useTransition();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Sections (in order of first appearance), each split into blocks: singles and supersets.
  const sections = useMemo(() => {
    const m = new Map<string, TrackerExercise[]>();
    for (const e of p.exercises) m.set(e.section, [...(m.get(e.section) ?? []), e]);
    return [...m.entries()].map(([title, list]) => ({ title, list, blocks: groupBlocks(list) }));
  }, [p.exercises]);
  const allBlocks = useMemo(() => sections.flatMap((s) => s.blocks), [sections]);
  const blockOf = useMemo(() => {
    const m = new Map<number, Block<TrackerExercise>>();
    for (const b of allBlocks) for (const e of b.items) m.set(e.id, b);
    return m;
  }, [allBlocks]);
  const byId = useMemo(() => new Map(p.exercises.map((e) => [e.id, e])), [p.exercises]);

  const keys = useMemo(
    () => p.exercises.flatMap((e) => Array.from({ length: e.kind === "check" ? 1 : e.sets }, (_, i) => `${e.id}-${i}`)),
    [p.exercises],
  );
  const { count: doneCount, pct } = progress(keys, done);
  const sectionDone = (list: TrackerExercise[]) =>
    list.every((e) => Array.from({ length: e.kind === "check" ? 1 : e.sets }, (_, i) => done.has(`${e.id}-${i}`)).every(Boolean));

  const next = nextSet(allBlocks, done);
  const nextEx = next ? byId.get(next.id) : undefined;
  const activeSection = nextEx?.section ?? null;

  // The open exercise card: the one you tapped, else the next one to do (-1 = none).
  const [picked, setPicked] = useState<number | null>(null);
  const focusId = picked ?? (nextEx?.kind === "sets" ? nextEx.id : null);

  /* elapsed */
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const [startedAt, setStartedAt] = useState(p.startedAt);
  useEffect(() => setStartedAt(p.startedAt), [p.startedAt]);
  const elapsed = Math.max(0, Math.floor((now - new Date(startedAt).getTime()) / 1000));
  const [resetArmed, setResetArmed] = useState(false);
  const resetClock = () => {
    if (!resetArmed) {
      setResetArmed(true);
      setTimeout(() => setResetArmed(false), 3000);
      return;
    }
    setResetArmed(false);
    setStartedAt(new Date().toISOString());
    run(() => restartTimer(p.sessionId));
  };

  /* rest timer */
  const [restEnd, setRestEnd] = useState(0);
  const [restTotal, setRestTotal] = useState(90);
  const [toast, setToast] = useState<string | null>(null);
  const lastRest = useRef(90);
  const audio = useRef<AudioContext | null>(null);
  const unlock = () => {
    try {
      audio.current ??= new AudioContext();
      if (audio.current.state === "suspended") void audio.current.resume();
    } catch {}
  };
  const beep = () => {
    const ac = audio.current;
    if (!ac) return;
    try {
      [0, 0.25, 0.5].forEach((t) => {
        const o = ac.createOscillator(), g = ac.createGain();
        o.frequency.value = 880;
        o.connect(g); g.connect(ac.destination);
        g.gain.setValueAtTime(0.25, ac.currentTime + t);
        g.gain.exponentialRampToValueAtTime(0.001, ac.currentTime + t + 0.2);
        o.start(ac.currentTime + t); o.stop(ac.currentTime + t + 0.22);
      });
      navigator.vibrate?.([200, 100, 200]);
    } catch {}
  };
  const toastTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const showToast = (msg: string) => {
    setToast(msg);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3500);
  };
  const restLeft = restEnd ? Math.max(0, Math.ceil((restEnd - now) / 1000)) : 0;
  useEffect(() => {
    if (restEnd && restLeft === 0) {
      setRestEnd(0);
      beep();
      showToast("המנוחה נגמרה – לסט הבא");
    }
  }, [restEnd, restLeft]);

  /* work timer for timed exercises (plank, carries…) */
  const [work, setWork] = useState<{ name: string; seconds: number; round: number; rounds: number; end: number } | null>(null);
  const workLeft = work ? Math.max(0, Math.ceil((work.end - now) / 1000)) : 0;
  useEffect(() => {
    if (!work || workLeft > 0) return;
    beep();
    if (work.round < work.rounds) {
      showToast("החלף צד");
      setWork({ ...work, round: work.round + 1, end: Date.now() + work.seconds * 1000 });
    } else {
      setWork(null);
      showToast("הזמן נגמר – סמן את הסט");
    }
  }, [work, workLeft]);
  const startWork = (e: TrackerExercise) => {
    const t = parseTimed(e.reps);
    if (!t) return;
    unlock();
    setToast(null);
    setRestEnd(0);
    setNow(Date.now());
    setWork({ name: e.name, seconds: t.seconds, round: 1, rounds: t.rounds, end: Date.now() + t.seconds * 1000 });
  };

  const startRest = (sec: number) => {
    unlock();
    setToast(null);
    setWork(null);
    if (!sec) return setRestEnd(0);
    lastRest.current = sec;
    setRestTotal(sec);
    setNow(Date.now());
    setRestEnd(Date.now() + sec * 1000);
  };
  const addRest = (sec: number) => {
    setRestTotal((t) => t + sec);
    setRestEnd((end) => (end ? end + sec * 1000 : end));
  };

  /* actions */
  const run = (fn: () => Promise<unknown>) =>
    startTransition(async () => {
      try {
        await fn();
        setError(null);
      } catch {
        setError("השמירה נכשלה – בדוק חיבור לאינטרנט");
      }
    });

  const toggle = (e: TrackerExercise, i: number) => {
    unlock();
    const k = `${e.id}-${i}`;
    const on = !done.has(k);
    setDone((d) => {
      const n = new Set(d);
      if (on) n.add(k); else n.delete(k);
      return n;
    });
    run(() => toggleSet(p.sessionId, e.id, i, on));
    if (on && e.kind === "sets") {
      // In a superset, rest only after the last exercise of the round.
      const b = blockOf.get(e.id);
      if (!b || restAfter(b, e.id, i)) startRest(lastRest.current);
      setPicked(null); // let the open card follow the next set
    }
    // Pre-fill weight on first set if empty.
    if (on && e.kind === "sets" && !weights[e.id] && e.suggested) {
      const w = fmtWeight(e.suggested) ?? "";
      setWeights((ws) => ({ ...ws, [e.id]: w }));
      run(() => saveWeight(p.sessionId, e.id, w));
    }
  };

  const timers = useRef<Record<number, ReturnType<typeof setTimeout>>>({});
  const changeWeight = (id: number, v: string) => {
    setWeights((ws) => ({ ...ws, [id]: v }));
    clearTimeout(timers.current[id]);
    timers.current[id] = setTimeout(() => run(() => saveWeight(p.sessionId, id, v)), 600);
  };

  const [openCues, setOpenCues] = useState<Set<number>>(() => new Set());
  const toggleCues = (id: number) =>
    setOpenCues((o) => {
      const n = new Set(o);
      if (n.has(id)) n.delete(id); else n.add(id);
      return n;
    });

  // Rest dock line: what comes after the rest.
  const afterRest = nextEx
    ? `${nextEx.name}${nextEx.kind === "sets" ? ` · סט ${(next?.index ?? 0) + 1}` : ""}`
    : "סיום האימון";

  const R = 25, C = 2 * Math.PI * R;
  const restFrac = restEnd ? Math.min(1, restLeft / Math.max(1, restTotal)) : 0;
  const workFrac = work ? Math.min(1, workLeft / Math.max(1, work.seconds)) : 0;

  const renderRow = (e: TrackerExercise, label: string | null, block: Block<TrackerExercise>) => {
    const sets = Array.from({ length: e.sets }, (_, i) => done.has(`${e.id}-${i}`));
    const full = sets.every(Boolean);
    const open = focusId === e.id && !p.finished;
    const isNow = next?.id === e.id;
    const firstOpen = sets.findIndex((d) => !d);
    const video = youtubeIdFromText(e.videoUrl) ?? youtubeIdFromText(e.tip);
    const cues = cuesWithoutVideo(parseCues(e.tip));
    const timed = parseTimed(e.reps);
    const w = weights[e.id] ?? "";
    const shownWeight = fmtWeight(w) ?? fmtWeight(e.suggested);
    const unit = block.pair ? "סבב" : "סט";
    return (
      <div key={e.id} className={`xrow${open ? " open" : ""}${full ? " full" : ""}${isNow ? " now" : ""}`}>
        <div className="xline">
          <button type="button" className="xhead" aria-expanded={open} onClick={() => setPicked(open ? -1 : e.id)}>
            <span className="xthumb">
              {e.mediaId ? (
                <ExerciseDemo mediaId={e.mediaId} name={e.name} size="sq" still />
              ) : (
                <span className="xph" aria-hidden="true">
                  <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M6 8v8M18 8v8M3 10v4M21 10v4M6 12h12" /></svg>
                </span>
              )}
              {label && <span className="xbadge">{label}</span>}
            </span>
            <span className="xmain">
              {isNow && <span className="xnow">עכשיו · {unit} {(next?.index ?? 0) + 1}</span>}
              <span className="xname">{e.name}</span>
              <span className="xmeta">
                {shownWeight ? `${shownWeight} ק״ג · ` : ""}
                {block.pair ? e.reps : `${e.sets} × ${e.reps}`}
              </span>
            </span>
          </button>
          <div className="dots" role="group" aria-label={`סטים: ${e.name}`}>
            {sets.map((on, i) => (
              <button
                key={i}
                type="button"
                className={`dot${on ? " on" : ""}`}
                aria-pressed={on}
                aria-label={`${unit} ${i + 1}`}
                onClick={() => toggle(e, i)}
              >
                {on ? <Check size={12} /> : i + 1}
              </button>
            ))}
          </div>
        </div>
        {open && (
          <div className="xbody">
            <div className="xctl">
              <div className="stepper2">
                <button type="button" aria-label="הורד משקל" onClick={() => changeWeight(e.id, stepWeight(w || e.suggested, -1))}>−</button>
                <label>
                  <input
                    inputMode="decimal"
                    value={w}
                    placeholder={fmtWeight(e.suggested) ?? "–"}
                    onChange={(ev) => changeWeight(e.id, ev.target.value)}
                    aria-label={`משקל ${e.name}`}
                  />
                  <span>ק״ג</span>
                </label>
                <button type="button" aria-label="הוסף משקל" onClick={() => changeWeight(e.id, stepWeight(w || e.suggested, 1))}>+</button>
              </div>
              {firstOpen >= 0 ? (
                <button type="button" className="btn primary did" onClick={() => toggle(e, firstOpen)}>
                  <Check size={18} /> סיימתי {unit} {firstOpen + 1}
                </button>
              ) : (
                <span className="xdone"><Check size={16} /> הכל בוצע</span>
              )}
            </div>
            {e.lastWeight && <div className="prev">פעם קודמת: {fmtWeight(e.lastWeight)} ק״ג</div>}
            {(cues.length > 0 || timed || video) && (
              <div className="xtools">
                {cues.length > 0 && (
                  <button
                    type="button"
                    className={`cues-btn${openCues.has(e.id) ? " on" : ""}`}
                    aria-expanded={openCues.has(e.id)}
                    aria-controls={`cues-${e.id}`}
                    onClick={() => toggleCues(e.id)}
                  >
                    דגשים {openCues.has(e.id) ? "▴" : "▾"}
                  </button>
                )}
                {timed && (
                  <button className={`go${work?.name === e.name ? " on" : ""}`} onClick={() => startWork(e)}>
                    ▶ טיימר {timed.seconds} שנ׳{timed.rounds > 1 ? " × 2 צדדים" : ""}
                  </button>
                )}
              </div>
            )}
            {openCues.has(e.id) && cues.length > 0 && (
              <ul className="cues" id={`cues-${e.id}`}>
                {cues.map((c) => <li key={c}>{c}</li>)}
              </ul>
            )}
            {video && <VideoDemo videoId={video} name={e.name} />}
          </div>
        )}
      </div>
    );
  };

  return (
    <>
      <header className="hero">
        <div className="hero-in">
          <h1>{p.title}</h1>
          {p.note && <p>{p.note}</p>}
          <div className="tiles">
            <div className="tile ring">
              <svg width="40" height="40" viewBox="0 0 40 40" role="img" aria-label={`${pct} אחוז הושלם`}>
                <circle cx="20" cy="20" r="16" className="ring-bg" />
                <circle cx="20" cy="20" r="16" className="ring-fg" strokeDasharray={`${(pct / 100) * 100.5} 101`} transform="rotate(-90 20 20)" />
              </svg>
              <span><b>{pct}%</b>הושלם</span>
            </div>
            <div className="tile"><span><b>{doneCount}<i>/{keys.length}</i></b>סטים</span></div>
            <div className="tile">
              <span>
                <b>{fmt(elapsed)}</b>
                {!p.finished ? (
                  <button className={`reset${resetArmed ? " armed" : ""}`} onClick={resetClock} aria-label="אפס את זמן האימון">
                    {resetArmed ? "לאפס?" : "זמן ↺"}
                  </button>
                ) : "זמן"}
              </span>
            </div>
          </div>
          {sections.length > 1 && (
            <nav className="secs" aria-label="חלקי האימון">
              {sections.map((s, i) => {
                const fin = sectionDone(s.list);
                return (
                  <a key={s.title} href={`#sec-${i}`} className={`${s.title === activeSection ? "cur" : ""}${fin ? " fin" : ""}`}>
                    {fin && <Check size={12} />}
                    {s.title}
                  </a>
                );
              })}
            </nav>
          )}
        </div>
      </header>

      <main className="page tracker">
        {error && <p className="error">{error}</p>}
        {p.finished && (
          <div className="note row">
            <span>האימון הזה כבר הסתיים.</span>
            <button className="btn small" onClick={() => run(() => reopenSession(p.sessionId))}>פתח מחדש</button>
          </div>
        )}

        {sections.map(({ title, list, blocks }, si) => (
          <section key={title} id={`sec-${si}`} className="sec">
            <h2 className="sec-h">{title}</h2>
            {list.every((e) => e.kind === "check") ? (
              <div className="card checks">
                {list.map((e) => {
                  const on = done.has(`${e.id}-0`);
                  return (
                    <div key={e.id} className="check">
                      <button className={`chk${on ? " on" : ""}`} aria-pressed={on} aria-label={e.name} onClick={() => toggle(e, 0)}><Check size={18} /></button>
                      <span className="grow">{e.name}{e.reps && <span className="meta"> · {e.reps}</span>}</span>
                      {e.mediaId && <ExerciseDemo mediaId={e.mediaId} name={e.name} size="xs" />}
                    </div>
                  );
                })}
              </div>
            ) : (
              blocks.map((b) => {
                if (b.items.length === 1 && b.items[0].kind === "check") {
                  const e = b.items[0];
                  const on = done.has(`${e.id}-0`);
                  return (
                    <div key={e.id} className="card check">
                      <button className={`chk${on ? " on" : ""}`} aria-pressed={on} aria-label={e.name} onClick={() => toggle(e, 0)}><Check size={18} /></button>
                      <span className="grow">{e.name}</span>
                      {e.mediaId && <ExerciseDemo mediaId={e.mediaId} name={e.name} size="xs" />}
                    </div>
                  );
                }
                if (!b.pair) return <div key={b.items[0].id} className="card block">{renderRow(b.items[0], null, b)}</div>;
                const r = supersetRound(b, done);
                const active = b.items.some((e) => e.id === next?.id);
                return (
                  <div key={`ss-${b.items[0].id}`} className={`card block ss${active ? " active" : ""}${r.complete ? " full" : ""}`}>
                    <div className="ss-h">
                      <span className="ss-icon" aria-hidden="true">
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M17 2l4 4-4 4" /><path d="M3 11v-1a4 4 0 0 1 4-4h14" /><path d="M7 22l-4-4 4-4" /><path d="M21 13v1a4 4 0 0 1-4 4H3" /></svg>
                      </span>
                      <span className="ss-t">
                        <b>סופר סט {b.pair}</b>
                        <span>{b.items.length} תרגילים ברצף, ואז מנוחה</span>
                      </span>
                      <span className="ss-r">
                        <b>{r.complete ? "הושלם" : `סבב ${r.round}/${r.rounds}`}</b>
                        <span className="segs" aria-hidden="true">
                          {Array.from({ length: r.rounds }, (_, i) => (
                            <i key={i} className={r.complete || i < r.round - 1 ? "on" : i === r.round - 1 ? "half" : ""} />
                          ))}
                        </span>
                      </span>
                    </div>
                    {b.items.map((e, i) => (
                      <Fragment key={e.id}>
                        {i > 0 && <div className="ss-link" aria-hidden="true" />}
                        {renderRow(e, `${b.pair}${i + 1}`, b)}
                      </Fragment>
                    ))}
                  </div>
                );
              })
            )}
          </section>
        ))}

        {!p.finished && (
          <div className="finish-bar">
            <span className="meta">{doneCount === keys.length ? "כל הכבוד – הכל סומן!" : `נשארו ${keys.length - doneCount} סטים`}</span>
            <button
              className="btn primary"
              disabled={saving}
              onClick={() => {
                setSaving(true);
                startTransition(() => finishSession(p.sessionId));
              }}
            >
              {saving ? "שומר…" : "סיום אימון"}
            </button>
          </div>
        )}
      </main>

      <div className="dock" role="region" aria-label="טיימר מנוחה">
        {work ? (
          <>
            <span className="dial work">
              <svg width="58" height="58" viewBox="0 0 58 58" aria-hidden="true">
                <circle cx="29" cy="29" r={R} className="ring-bg" />
                <circle cx="29" cy="29" r={R} className="ring-fg" strokeDasharray={`${workFrac * C} ${C}`} transform="rotate(-90 29 29)" />
              </svg>
              <span aria-live="polite">{fmt(workLeft)}</span>
            </span>
            <span className="dock-t">
              <b>{work.name}</b>
              <span>{work.rounds > 1 ? `צד ${work.round}/${work.rounds}` : "זמן עבודה"}</span>
            </span>
            <button className="dbtn" onClick={() => setWork(null)} aria-label="עצור טיימר עבודה">עצור</button>
          </>
        ) : restEnd ? (
          <>
            <span className="dial">
              <svg width="58" height="58" viewBox="0 0 58 58" aria-hidden="true">
                <circle cx="29" cy="29" r={R} className="ring-bg" />
                <circle cx="29" cy="29" r={R} className="ring-fg" strokeDasharray={`${restFrac * C} ${C}`} transform="rotate(-90 29 29)" />
              </svg>
              <span aria-live="polite">{fmt(restLeft)}</span>
            </span>
            <span className="dock-t">
              <b>מנוחה</b>
              <span>אחריה: {afterRest}</span>
            </span>
            <button className="dbtn" onClick={() => addRest(30)} aria-label="הוסף 30 שניות">+30</button>
            <button className="dbtn light" onClick={() => startRest(0)}>דלג</button>
          </>
        ) : (
          <>
            <span className="dock-t">
              <b>מנוחה</b>
              <span>מתחילה לבד אחרי כל סט</span>
            </span>
            {[60, 90, 120].map((s) => (
              <button key={s} className={`dbtn${lastRest.current === s ? " sel" : ""}`} aria-pressed={lastRest.current === s} onClick={() => startRest(s)}>{s}</button>
            ))}
          </>
        )}
      </div>
      <div className={`toast${toast ? " show" : ""}`}>{toast}</div>
    </>
  );
}
