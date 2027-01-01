// Cardio in a workout: boxing, padel, the stairclimber or anything else, logged in minutes. A workout in progress holds
// {id, kind, start, end, at} in `cardio`: the clock runs from start (ms since 1970) until end, and `at` is
// the number of exercises before it in the list. A logged session holds {kind, min}. Both can have `bpm`, the
// peak heart rate, when it was entered, and cardio with floors (see hasFloors) the `floors` that were climbed.

export const CARDIO = { boxing: "Boxing", padel: "Padel", stairclimber: "Stairclimber", cardio: "Cardio" };

/** Whether a kind of cardio counts floors. */
export const hasFloors = (kind) => kind === "stairclimber";

/** The minutes of a cardio entry of a workout in progress. */
export const minutesOf = (c, now = Date.now()) => Math.round(((c.end ?? now) - c.start) / 60000);

/** The exercises and cardio of a workout in progress in one list, as {e} and {c}, their positions. */
export function mixedList({ exercises, cardio = [] }) {
  const list = [];
  for (let e = 0; e <= exercises.length; e++) {
    cardio.forEach((c, i) => { if (Math.min(c.at ?? 0, exercises.length) === e) list.push({ c: i }); });
    if (e < exercises.length) list.push({ e });
  }
  return list;
}

/** The minutes of cardio of a logged session. */
export const sessionCardio = (s) => (s.cardio ?? []).reduce((n, c) => n + c.min, 0);

/** The minutes of cardio at which the heatmaps go a shade darker, for a day and for a week. */
export const DAY_STEPS = [1, 20, 40, 60];
export const WEEK_STEPS = [1, 40, 80, 120];

/** The minutes of cardio of the sessions in the last `days` days. */
export const cardioWithin = (sessions, today, days) => sessions
  .filter((s) => (today - new Date(s.start)) / 86400000 <= days).reduce((n, s) => n + sessionCardio(s), 0);

/** A peak heart rate in beats per minute, or null when it is not a possible one. */
export const cleanBpm = (v) => {
  const bpm = Math.round(Number(v));
  return bpm >= 40 && bpm <= 240 ? bpm : null;
};

/** A number of climbed floors, or null when it is not a possible one. */
export const cleanFloors = (v) => {
  const floors = Math.round(Number(v));
  return floors >= 1 && floors <= 999 ? floors : null;
};

/** Cardio from outside the app, or of a workout that ends: known kinds with at least a minute, a day at most. */
export const cleanCardio = (list) => (Array.isArray(list) ? list : [])
  .map((c) => ({ kind: c?.kind, min: Math.min(1440, Math.round(Number(c?.min) || 0)), ...(cleanBpm(c?.bpm) ? { bpm: cleanBpm(c.bpm) } : {}),
    ...(hasFloors(c?.kind) && cleanFloors(c.floors) ? { floors: cleanFloors(c.floors) } : {}) }))
  .filter((c) => Object.hasOwn(CARDIO, c.kind) && c.min >= 1);
