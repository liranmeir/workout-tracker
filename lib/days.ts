export const DAYS = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];

export const SECTIONS = ["חימום", "חלק עיקרי", "ליבה", "סיום ומתיחות"];

export function dayName(d: number | null | undefined) {
  return d == null ? "ללא יום קבוע" : `יום ${DAYS[d]}`;
}

export function todayIndex(now = new Date()) {
  const wd = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Jerusalem", weekday: "short" }).format(now);
  return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(wd);
}

const fmt = new Intl.DateTimeFormat("he-IL", {
  timeZone: "Asia/Jerusalem",
  weekday: "short",
  day: "numeric",
  month: "numeric",
});
export function shortDate(d: Date) {
  return fmt.format(d);
}

export function duration(from: Date, to: Date | null) {
  if (!to) return null;
  const m = Math.round((to.getTime() - from.getTime()) / 60000);
  return m < 60 ? `${m} דק׳` : `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")} ש׳`;
}

export function fmtWeight(w: string | number | null | undefined) {
  if (w == null || w === "") return null;
  const n = Number(w);
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

const ilDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit" });
/** Calendar date in Israel as "YYYY-MM-DD". */
export function israelDateKey(d: Date) {
  return ilDate.format(d);
}

const MS_DAY = 86_400_000;
const dm = new Intl.DateTimeFormat("he-IL", { timeZone: "UTC", day: "numeric", month: "numeric" });

/** Calendar date (Israel) `offset` days from `now`, as a UTC-noon Date for stable formatting. */
function dateAt(now: Date, offset: number) {
  const [y, m, d] = israelDateKey(now).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12) + offset * MS_DAY);
}

/** Days from today until the next `dayOfWeek` (0 = today). `skipToday` pushes today's slot to next week. */
export function daysUntil(dayOfWeek: number, now = new Date(), skipToday = false) {
  const diff = (dayOfWeek - todayIndex(now) + 7) % 7;
  return diff === 0 && skipToday ? 7 : diff;
}

/** "היום" / "מחר" / "יום שלישי", plus the date: "יום ראשון · 22.11". The weekday comes from the date itself. */
export function dayWithDate(offset: number, now = new Date()) {
  const date = dm.format(dateAt(now, offset)).replace("/", ".");
  const dow = (todayIndex(now) + offset) % 7;
  const rel = offset === 0 ? "היום" : offset === 1 ? "מחר" : `יום ${DAYS[dow]}`;
  return offset <= 1 ? `${rel} · ${DAYS[dow]} ${date}` : `${rel} · ${date}`;
}

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;
/** True for a real calendar date written as "YYYY-MM-DD". */
export function isDateKey(s: string) {
  if (!DATE_KEY.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

const keyUtc = (key: string) => {
  const [y, m, d] = key.split("-").map(Number);
  return Date.UTC(y, m - 1, d, 12);
};
/** "YYYY-MM-DD" `n` days after `key`. */
export function addDays(key: string, n: number) {
  return new Date(keyUtc(key) + n * MS_DAY).toISOString().slice(0, 10);
}
/** Whole days from date `a` to date `b` (both "YYYY-MM-DD"). */
export function daysBetween(a: string, b: string) {
  return Math.round((keyUtc(b) - keyUtc(a)) / MS_DAY);
}
/** 0 = Sunday … 6 = Saturday for a "YYYY-MM-DD" date. */
export function weekdayOf(key: string) {
  return new Date(keyUtc(key)).getUTCDay();
}

/** One-off reschedule: the session due on `fromDate` happens on `toDate` instead (fromDate null = an extra date). */
export type Move = { fromDate: string | null; toDate: string };

/** Is the workout due on `key`: its weekday (unless that date was moved away) or a date it was moved to. */
export function isDueOn(dayOfWeek: number | null, moves: readonly Move[], key: string) {
  if (moves.some((m) => m.toDate === key)) return true;
  return dayOfWeek != null && weekdayOf(key) === dayOfWeek && !moves.some((m) => m.fromDate === key);
}

/** How far ahead the workout looks for its next date: weekly slots plus moves up to this many days out. */
export const MOVE_HORIZON_DAYS = 60;

/**
 * Days from today to the workout's next due date (0 = today), or null when it has none.
 * `skipToday` (already done today) pushes today's slot on. Also returns the move behind that date, if any.
 */
export function nextDue(dayOfWeek: number | null, moves: readonly Move[], todayKey: string, skipToday = false) {
  for (let offset = skipToday ? 1 : 0; offset <= MOVE_HORIZON_DAYS + 7; offset++) {
    const key = addDays(todayKey, offset);
    if (isDueOn(dayOfWeek, moves, key)) return { offset, move: moves.find((m) => m.toDate === key) ?? null };
  }
  return { offset: null as number | null, move: null as Move | null };
}

export type Schedulable = { id: number; dayOfWeek: number | null; last: string | null; moves?: readonly Move[] };

/**
 * Orders workouts by how soon they are due (today first, then upcoming days; no-day workouts last)
 * and tells which one is next. A workout already finished today counts as due on its next date.
 * One-off moves count: a moved date replaces the weekday slot it came from.
 */
export function planUpcoming<T extends Schedulable>(list: T[], now = new Date()) {
  const todayKey = israelDateKey(now);
  const items = list.map((w) => {
    const doneToday = w.last != null && israelDateKey(new Date(w.last)) === todayKey;
    const { offset, move } = nextDue(w.dayOfWeek, w.moves ?? [], todayKey, doneToday);
    return { w, offset, move };
  });
  items.sort((a, b) => (a.offset ?? 99) - (b.offset ?? 99) || a.w.id - b.w.id);
  const nextId = items.find((i) => i.offset != null)?.w.id ?? items[0]?.w.id ?? null;
  return { items, nextId };
}

/** Short note for a moved date: "הוזז מיום שישי 25.12", or "מועד חד־פעמי" for an extra date. */
export function movedNote(move: Move | null) {
  if (!move) return null;
  if (!move.fromDate) return "מועד חד־פעמי";
  const [, m, d] = move.fromDate.split("-").map(Number);
  return `הוזז מיום ${DAYS[weekdayOf(move.fromDate)]} ${d}.${m}`;
}
