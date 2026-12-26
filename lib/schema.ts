import {
  pgTable,
  serial,
  integer,
  text,
  numeric,
  boolean,
  date,
  timestamp,
  primaryKey,
  index,
  uniqueIndex,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";

// Credentials are stored hashed; users without a hash fall back to env vars (see lib/users.ts).
export const users = pgTable(
  "users",
  {
    id: serial("id").primaryKey(),
    username: text("username").notNull(),
    name: text("name").notNull(),
    passwordHash: text("password_hash"),
    mcpKeyHash: text("mcp_key_hash"),
    isAdmin: boolean("is_admin").notNull().default(false),
    // A guardian (parent) can switch to this user's profile without their password.
    guardianId: integer("guardian_id").references((): AnyPgColumn => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("users_username_idx").on(t.username), uniqueIndex("users_mcp_key_idx").on(t.mcpKeyHash)],
);

export const workouts = pgTable("workouts", {
  id: serial("id").primaryKey(),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  // 0 = Sunday … 6 = Saturday; null = no fixed day
  dayOfWeek: integer("day_of_week"),
  note: text("note"),
  archived: boolean("archived").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("workouts_user_idx").on(t.userId)]);

// One-off reschedule: the session due on fromDate (a regular weekday date) happens on toDate instead.
// fromDate is null for a one-off extra date of a workout with no fixed weekday. Dates are Israel calendar dates.
export const workoutMoves = pgTable(
  "workout_moves",
  {
    id: serial("id").primaryKey(),
    workoutId: integer("workout_id")
      .notNull()
      .references(() => workouts.id, { onDelete: "cascade" }),
    fromDate: date("from_date", { mode: "string" }),
    toDate: date("to_date", { mode: "string" }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("workout_moves_from_idx").on(t.workoutId, t.fromDate), index("workout_moves_to_idx").on(t.toDate)],
);

// One entry per exercise name per user (the admin's entries are the shared library): what stays the same in every workout that uses it.
// Per-workout settings (sets, reps, pair, weight, section, order) stay on `exercises`.
export const exerciseLibrary = pgTable(
  "exercise_library",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    // Cues, one per line (no video links: those live in shortUrl)
    tip: text("tip"),
    // id in the free-exercise-db catalog, shown as the animated (GIF-style) demo
    mediaId: text("media_id"),
    // YouTube Shorts (or video) demo link
    shortUrl: text("short_url"),
    // A proposed Shorts link waiting for the user to watch and accept or skip (not shown in workouts)
    suggestedShortUrl: text("suggested_short_url"),
    // The admin's entry this one follows (the shared library). A field set here overrides it for this
    // user only; an empty field shows the shared value. Null for the admin's own entries and for
    // exercises the shared library doesn't have.
    sharedId: integer("shared_id").references((): AnyPgColumn => exerciseLibrary.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("exercise_library_user_name_idx").on(t.userId, t.name)],
);

export const exercises = pgTable(
  "exercises",
  {
    id: serial("id").primaryKey(),
    workoutId: integer("workout_id")
      .notNull()
      .references(() => workouts.id, { onDelete: "cascade" }),
    section: text("section").notNull().default("חלק עיקרי"),
    name: text("name").notNull(),
    // "sets" = numbered sets with weight; "check" = single checklist item
    kind: text("kind").notNull().default("sets"),
    sets: integer("sets").notNull().default(3),
    reps: text("reps").notNull().default(""),
    pair: text("pair"),
    // Legacy copy of the full cue text (library tip + note + video line), kept in sync for rollback.
    tip: text("tip"),
    defaultWeight: numeric("default_weight"),
    // id in the free-exercise-db catalog, used for the demo animation
    mediaId: text("media_id"),
    // Shared tip, demo and Shorts link live in the library; null until linked by name (lib/library.ts).
    libraryId: integer("library_id").references(() => exerciseLibrary.id, { onDelete: "set null" }),
    // Extra cues for this workout only, shown after the library's tip.
    note: text("note"),
    position: integer("position").notNull().default(0),
    // soft-delete so history survives edits
    archived: boolean("archived").notNull().default(false),
  },
  (t) => [index("exercises_workout_idx").on(t.workoutId)],
);

export const sessions = pgTable(
  "sessions",
  {
    id: serial("id").primaryKey(),
    workoutId: integer("workout_id")
      .notNull()
      .references(() => workouts.id, { onDelete: "cascade" }),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [index("sessions_workout_idx").on(t.workoutId)],
);

export const setLogs = pgTable(
  "set_logs",
  {
    sessionId: integer("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    exerciseId: integer("exercise_id")
      .notNull()
      .references(() => exercises.id, { onDelete: "cascade" }),
    setIndex: integer("set_index").notNull(),
    doneAt: timestamp("done_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.sessionId, t.exerciseId, t.setIndex] })],
);

export const weightLogs = pgTable(
  "weight_logs",
  {
    sessionId: integer("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    exerciseId: integer("exercise_id")
      .notNull()
      .references(() => exercises.id, { onDelete: "cascade" }),
    weight: numeric("weight").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.sessionId, t.exerciseId] })],
);

export type User = typeof users.$inferSelect;
export type Workout = typeof workouts.$inferSelect;
export type Exercise = typeof exercises.$inferSelect;
export type LibraryEntry = typeof exerciseLibrary.$inferSelect;
export type WorkoutMove = typeof workoutMoves.$inferSelect;
