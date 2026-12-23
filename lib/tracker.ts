/** Elapsed/rest clock: seconds → "m:ss" (minutes keep counting past 60). */
export const fmtClock = (s: number) => {
  const t = Math.max(0, Math.floor(s));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
};

/** How many of the planned set keys are done, and the rounded percentage. */
export function progress(keys: string[], done: Set<string>) {
  const count = keys.filter((k) => done.has(k)).length;
  return { count, total: keys.length, pct: keys.length ? Math.round((count / keys.length) * 100) : 0 };
}

/** Split an exercise tip into short cues: one per line (or separated by ";"). */
export function parseCues(tip: string | null | undefined): string[] {
  if (!tip) return [];
  return tip
    .split(/[\n;]+/)
    .map((c) => c.trim())
    .filter(Boolean);
}

/**
 * Reads a timed target like "40 שנ׳" or "30 שנ׳ לכל צד" from an exercise's reps.
 * Returns null for rep-based exercises ("8–10", "10 לכל רגל").
 */
export function parseTimed(reps: string | null | undefined): { seconds: number; rounds: number } | null {
  if (!reps) return null;
  const m = reps.match(/(\d+)\s*(?:שנ[׳'"]?|שניות|שנייה|sec|s\b)/i);
  const min = reps.match(/(\d+)\s*(?:דק[׳'"]?|דקות|דקה|min)/i);
  const seconds = m ? Number(m[1]) : min ? Number(min[1]) * 60 : 0;
  if (!seconds || seconds > 600) return null;
  return { seconds, rounds: /לכל צד/.test(reps) ? 2 : 1 };
}

type Plannable = { id: number; kind: "sets" | "check"; sets: number; pair: string | null };

/** A run of exercises done together: one exercise, or a superset (consecutive exercises sharing a pair letter). */
export type Block<T> = { pair: string | null; items: T[] };

/** Groups a workout's exercises into blocks. Only neighbours with the same pair letter form a superset. */
export function groupBlocks<T extends { pair: string | null }>(list: T[]): Block<T>[] {
  const out: Block<T>[] = [];
  for (const e of list) {
    const last = out.at(-1);
    if (e.pair && last?.pair === e.pair) last.items.push(e);
    else out.push({ pair: e.pair || null, items: [e] });
  }
  // A lone exercise with a pair letter is not a superset.
  for (const b of out) if (b.items.length < 2) b.pair = null;
  return out;
}

const setCount = (e: Plannable) => (e.kind === "check" ? 1 : Math.max(0, e.sets));

/**
 * The order a block's sets are done in, as "exerciseId-setIndex" keys.
 * A superset alternates by round (A1 set 1, A2 set 1, A1 set 2…); otherwise one exercise after another.
 */
export function setOrder(block: Block<Plannable>): string[] {
  const keys: string[] = [];
  if (block.pair) {
    const rounds = Math.max(0, ...block.items.map(setCount));
    for (let r = 0; r < rounds; r++) for (const e of block.items) if (r < setCount(e)) keys.push(`${e.id}-${r}`);
  } else {
    for (const e of block.items) for (let i = 0; i < setCount(e); i++) keys.push(`${e.id}-${i}`);
  }
  return keys;
}

/** The first set in workout order that isn't done yet, or null when everything is done. */
export function nextSet(blocks: Block<Plannable>[], done: Set<string>): { id: number; index: number } | null {
  for (const b of blocks) {
    const k = setOrder(b).find((key) => !done.has(key));
    if (k) {
      const [id, index] = k.split("-").map(Number);
      return { id, index };
    }
  }
  return null;
}

/** Which round a superset is on (1-based, capped at the last round) and how many rounds it has. */
export function supersetRound(block: Block<Plannable>, done: Set<string>): { round: number; rounds: number; complete: boolean } {
  const rounds = Math.max(0, ...block.items.map(setCount));
  let full = 0;
  for (let r = 0; r < rounds; r++) {
    if (block.items.every((e) => r >= setCount(e) || done.has(`${e.id}-${r}`))) full++;
    else break;
  }
  return { round: Math.min(rounds, full + 1), rounds, complete: full === rounds };
}

/**
 * After marking a set done, start the rest timer unless it's mid-superset:
 * rest comes only after the last exercise of the round.
 */
export function restAfter(block: Block<Plannable>, id: number, index: number): boolean {
  if (!block.pair) return true;
  const pos = block.items.findIndex((e) => e.id === id);
  return !block.items.slice(pos + 1).some((e) => index < setCount(e));
}

/** Weight step for the +/- buttons: 1 kg under 10 kg, otherwise 2.5 kg. */
export function stepWeight(value: string | null | undefined, dir: 1 | -1): string {
  const n = Number(value);
  const cur = value && Number.isFinite(n) ? n : 0;
  const step = (dir > 0 ? cur : cur - 0.001) < 10 ? 1 : 2.5;
  return String(Math.max(0, Math.round((cur + dir * step) * 100) / 100));
}
