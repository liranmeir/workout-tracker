import { parseCues, parseTimed } from "./tracker";

/** Rest after a working set before the next exercise/round (the plans say "~60 שנ׳"). */
export const DEFAULT_REST_SEC = 60;

export type StepExercise = {
  id: number;
  section: string;
  name: string;
  kind: string;
  sets: number;
  reps: string;
  pair: string | null;
  tip: string | null;
};

/** One thing to do on the watch: a single set, or a single checklist item. */
export type WatchStep = {
  /** "<exerciseId>-<setIndex>", the same key the web tracker uses. */
  key: string;
  exerciseId: number;
  setIndex: number;
  /** 1-based, for "סט 2/3". */
  setNumber: number;
  totalSets: number;
  name: string;
  section: string;
  kind: "sets" | "check";
  reps: string;
  pair: string | null;
  /** Countdown for timed targets ("40 שנ׳"); null for rep-based sets. */
  timedSeconds: number | null;
  /** 2 for "לכל צד" timed holds, else 1. */
  timedRounds: number;
  /** Seconds to rest after this step; 0 = go straight on (superset partner, checklist item, last step). */
  restSec: number;
  cues: string[];
};

/**
 * Turns a workout's ordered exercises into the sequence the watch walks through.
 * Consecutive exercises sharing a superset letter alternate set by set (A1 s1, A2 s1, A1 s2, …);
 * a partner with fewer sets just drops out of the later rounds.
 */
export function buildSteps(exercises: StepExercise[], restSec = DEFAULT_REST_SEC): WatchStep[] {
  const groups: StepExercise[][] = [];
  for (const e of exercises) {
    const last = groups[groups.length - 1];
    const pair = e.pair?.trim() || null;
    if (pair && last && (last[0].pair?.trim() || null) === pair) last.push(e);
    else groups.push([e]);
  }

  type Draft = Omit<WatchStep, "restSec"> & { group: number; round: number };
  const drafts: Draft[] = [];
  groups.forEach((group, g) => {
    const setsOf = (e: StepExercise) => (e.kind === "check" ? 1 : Math.max(1, e.sets));
    const rounds = Math.max(...group.map(setsOf));
    for (let r = 0; r < rounds; r++) {
      for (const e of group) {
        const total = setsOf(e);
        if (r >= total) continue;
        const timed = parseTimed(e.reps);
        drafts.push({
          key: `${e.id}-${r}`,
          exerciseId: e.id,
          setIndex: r,
          setNumber: r + 1,
          totalSets: total,
          name: e.name,
          section: e.section,
          kind: e.kind === "check" ? "check" : "sets",
          reps: e.reps,
          pair: e.pair?.trim() || null,
          timedSeconds: timed?.seconds ?? null,
          timedRounds: timed?.rounds ?? 1,
          cues: parseCues(e.tip),
          group: g,
          round: r,
        });
      }
    }
  });

  return drafts.map(({ group, round, ...step }, i) => {
    const next = drafts[i + 1];
    const toPartner = !!next && next.group === group && next.round === round;
    const rest = !next || toPartner || step.kind === "check" ? 0 : restSec;
    return { ...step, restSec: rest };
  });
}

/** Index of the first step not done yet, or -1 when everything is done. */
export function nextStepIndex(steps: { key: string }[], done: Set<string>) {
  return steps.findIndex((s) => !done.has(s.key));
}
