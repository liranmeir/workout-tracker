# Watch API (`/api/watch/*`)

JSON API for the Wear OS app. Every request sends `Authorization: Bearer <WATCH_SECRET_<USERNAME>>`
(env var per user, at least 24 chars). The token decides whose data is read and written; a wrong
token is `401`, another user's session/workout is `404`.

| Method | Path | Body | Returns |
|---|---|---|---|
| GET | `/api/watch/home` | – | `{ workouts: [{ id, name, day, today }], openSession }` (today's workout first) |
| POST | `/api/watch/sessions` | `{ workoutId }` | `{ sessionId }` (resumes an unfinished session from the last 12 h) |
| GET | `/api/watch/sessions/:id` | – | `{ session, steps, nextIndex, doneCount }` |
| POST | `/api/watch/sessions/:id/sets` | `{ exerciseId, setIndex, done }` | `{ ok: true }` |
| PUT | `/api/watch/sessions/:id/weight` | `{ exerciseId, weight }` (`null` clears) | `{ weight }` |
| POST | `/api/watch/sessions/:id/finish` | – | `{ ok: true }` |

`steps` is the order to walk through on the watch (built by `lib/watchSteps.ts`): one entry per set
(checklist items are a single step), supersets alternate set by set, and each step carries
`restSec` (0 between superset partners, after checklist items and after the last step),
`timedSeconds`/`timedRounds` for holds like "30 שנ׳ לכל צד", `cues`, `weight` (logged this
session, else the last one used, else the plan's default) and `done`. Weight is per exercise, as in
the web tracker. The web app and the watch write the same tables, so you can switch between them
mid-workout.
