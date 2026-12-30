// What to do next after some days without a workout: up to three workouts to choose from, on Today and in the
// reminder that the push server sends (see push.js).

import { state, exercise } from "./state.js";
import { nextTemplateId, daysBetween } from "./progression.js";
import { rotation, template, ownTemplate } from "./program.js";
import { muscleStats } from "./history.js";
import { isSprint } from "./library.js";

/** Days without a workout after which Spotter comes with options. */
export const REMIND_AFTER = 4;
/** The reminder comes at the usual time of day of the last workouts, but not before 9 or after 20 o'clock. */
const EARLIEST = 9 * 60, LATEST = 20 * 60, USUAL_OF = 10;
/** Days since the last sprints after which they come up as an option, and the days of rest that the legs need for them. */
const SPRINTS_AFTER = 10, LEGS_REST = 2;

const lastStart = () => { const s = state.sessions.at(-1); return s && new Date(s.start); };

/** Whether sprints are an option: it has been a while, or never, and the legs are rested. */
export function sprintsDue(now = new Date()) {
  if (!ownTemplate("sprints")?.slots.some((s) => isSprint(exercise(s.ex))) || !state.sessions.length) return false;
  const last = state.index.get("sprint")?.at(-1)?.date;
  if (last && daysBetween(last, now) <= SPRINTS_AFTER) return false;
  const stats = muscleStats(state.sessions, state.library, now);
  return ["quads", "hamstrings"].every((m) => (stats.get(m)?.daysSince ?? LEGS_REST) >= LEGS_REST);
}

/** Whether there has been no workout for REMIND_AFTER days, and none is in progress. */
export const isDue = (now = new Date()) => !state.active && Boolean(lastStart()) && daysBetween(lastStart(), now) >= REMIND_AFTER;

/** The ids of the options: the next day of the split, its day with the most rested muscles, and for a change
 *  sprints, or else the workout for on the road or at home. */
export function nextWorkouts(now = new Date()) {
  const first = nextTemplateId(rotation(), state.sessions);
  const stats = muscleStats(state.sessions, state.library, now);
  const rest = (id) => {
    const muscles = [...new Set(template(id).slots.map((s) => [...state.library.exercises.values()].find((x) => x.pattern === s.pattern)?.muscle))];
    return muscles.reduce((n, m) => n + Math.min(14, stats.get(m)?.daysSince ?? 14), 0) / (muscles.length || 1);
  };
  const second = [...new Set(rotation())].filter((id) => id !== first && template(id)).sort((a, b) => rest(b) - rest(a))[0];
  const change = sprintsDue(now) ? "sprints" : ["travel", "home"].find((id) => ownTemplate(id)?.slots.length);
  return [first, second, change].filter(Boolean);
}

/** The time of the reminder: REMIND_AFTER days after the last workout, at the usual time of day. */
export function remindAt() {
  const last = lastStart();
  if (!last) return null;
  const times = state.sessions.slice(-USUAL_OF).map((s) => new Date(s.start)).map((d) => d.getHours() * 60 + d.getMinutes()).sort((a, b) => a - b);
  const usual = Math.min(LATEST, Math.max(EARLIEST, times[Math.floor(times.length / 2)]));
  return new Date(last.getFullYear(), last.getMonth(), last.getDate() + REMIND_AFTER, 0, usual);
}

/** The reminder as an alert (see alertsOf in push.js), or null once its time has passed: one per break. */
export function reminder(now = Date.now()) {
  const at = remindAt();
  if (!at || state.active || at - now < 60000) return null;
  const names = nextWorkouts(at).map((id) => template(id).name);
  return { at: at.getTime(), tag: "next", ttl: 12 * 3600, title: "Ready for the next one?",
    body: `${names.length > 1 ? `${names.slice(0, -1).join(", ")} or ${names.at(-1)}` : names[0]}?` };
}
