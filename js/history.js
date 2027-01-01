// Queries on the training log. Sessions are kept sorted by start time, and only working sets
// (sets not marked as warm-ups) count toward records, volume and weekly sets.

import { cleanCardio } from "./cardio.js";
import { isSprint, isCarry } from "./library.js";
import { e1rm, effectiveLoad, RETURN_AFTER_DAYS, daysBetween } from "./progression.js";

const DAY_MS = 86400000;
export const working = (sets) => sets.filter((s) => !s.warmup);
/** Working sets for weekly volume: a finisher set (drop set or myo-reps mini-set) counts half,
 *  a share chosen by hand, since it adds a few hard reps rather than a full set. */
export const setCount = (sets) => sets.reduce((n, s) => n + (s.type ? 0.5 : 1), 0);
/** The load of logged sets of exercises that lift a part of the body (`body`, see loadLibrary), by set. */
const loads = new WeakMap();
/** Work out the load of every set that lifts a part of the body: that part, with the bodyweight at the time of the
 *  workout (`weightAt(start)`), and the logged weight, or less the logged assistance. */
export function weighSets(sessions, exerciseOf, weightAt) {
  for (const s of sessions) {
    const weight = weightAt(s.start);
    for (const e of s.exercises) {
      const ex = exerciseOf(e.ex), part = (ex?.body ?? 0) * weight;
      for (const x of e.sets) {
        if (part && !x.as) loads.set(x, Math.max(0, part + (ex.load === "subtract" ? -1 : 1) * (x.kg ?? 0)));
        else loads.delete(x);
      }
    }
  }
}
/** Volume of a set: its load times its reps, where the load is its weight and the part of the body it lifts. */
export const setVolume = (s) => (loads.get(s) ?? s.kg ?? 0) * s.reps;
/** The best set volume at one and the same bodyweight, so that a change of bodyweight alone is never a record. */
const steadyVolume = (sets, ex, bodyweight) => Math.max(0, ...sets.map((s) =>
  Math.max(0, (ex.body ?? 0) * bodyweight + (ex.body && ex.load === "subtract" ? -1 : 1) * (s.kg ?? 0)) * s.reps));
/** Volume of a list of sets, for workout and weekly totals. */
export const volumeOf = (sets) => sets.reduce((v, s) => v + setVolume(s), 0);
/** The largest volume of one set in a list; the volume of an exercise in its records and charts. */
export const bestSetVolume = (sets) => Math.max(0, ...sets.map(setVolume));

const ID = /^[\w.:-]{1,80}$/;
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const text = (v, max = 200) => (typeof v === "string" ? v.slice(0, max) : "");

/**
 * A session from outside the app, such as a backup file, with every field checked and
 * converted to its type; null when it is not a session. Ids may only hold letters, digits and
 * . : _ -, since they appear in links and attributes.
 */
export function cleanSession(s) {
  if (!ID.test(s?.id) || !/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?$/.test(s.start) || !Array.isArray(s.exercises)) return null;
  const exercises = s.exercises.filter((e) => ID.test(e?.ex) && Array.isArray(e.sets)).map((e) => ({
    ex: e.ex, ...(ID.test(e.slot) ? { slot: e.slot } : {}), ...(text(e.note) ? { note: text(e.note) } : {}),
    ...(["attack", "maintain", "comeback"].includes(e.goal) ? { goal: e.goal } : {}),
    sets: e.sets.map((x) => ({
      kg: num(x?.kg), reps: Math.round(num(x?.reps)),
      ...(x?.rir != null ? { rir: Math.round(num(x.rir)) } : {}), ...(x?.warmup ? { warmup: true, ...(ID.test(x.as ?? "") ? { as: x.as } : {}) } : {}),
      ...(x?.type === "drop" || x?.type === "myo" ? { type: x.type } : {}),
      ...(num(x?.sec) ? { sec: num(x.sec) } : {}), ...(num(x?.dist) ? { dist: num(x.dist) } : {}),
    })),
  }));
  const cardio = cleanCardio(s.cardio);
  return {
    id: s.id, start: s.start, name: text(s.name, 80) || "Workout", template: ID.test(s.template) ? s.template : null,
    durationMin: num(s.durationMin) || null, source: s.source === "strong" ? "strong" : "app",
    ...(num(s.editedAt) ? { editedAt: num(s.editedAt) } : {}), ...(cardio.length ? { cardio } : {}), exercises,
  };
}

/** Map each exercise id to its sessions, oldest first, as {date, sessionId, sets, goal} with working sets only. */
export function indexByExercise(sessions) {
  const index = new Map();
  for (const s of sessions) {
    const date = new Date(s.start);
    for (const e of s.exercises) {
      const sets = working(e.sets);
      if (!sets.length) continue;
      if (!index.has(e.ex)) index.set(e.ex, []);
      index.get(e.ex).push({ date, sessionId: s.id, sets, ...(e.goal ? { goal: e.goal } : {}) });
    }
  }
  return index;
}

/** Map each slot id to the exercise last logged in that slot. */
export function lastBySlot(sessions) {
  const last = new Map();
  for (const s of sessions) for (const e of s.exercises) if (e.slot) last.set(e.slot, e.ex);
  return last;
}

/** Sessions per exercise in the last 26 weeks (`recent`) and in the whole log (`total`). */
export function usageCounts(sessions, today) {
  const usage = new Map();
  for (const s of sessions) {
    const recent = (today - new Date(s.start)) / DAY_MS <= 182;
    for (const e of s.exercises) {
      const u = usage.get(e.ex) ?? { recent: 0, total: 0 };
      u.total += 1;
      u.recent += recent;
      usage.set(e.ex, u);
    }
  }
  return usage;
}

/** Estimated one-rep max of a set from the reps performed, for records, charts and the calculator.
 *  A logged RIR is a guess, so it steers only the plan of the next session (see progression.js). */
export const setE1rm = (s, ex, bodyweight) => e1rm(effectiveLoad(s.kg ?? 0, ex, bodyweight), s.reps, 0);

/** The set with the highest estimated one-rep max. */
export const bestSet = (sets, ex, bodyweight) =>
  sets.reduce((best, s) => (!best || setE1rm(s, ex, bodyweight) > setE1rm(best, ex, bodyweight) ? s : best), null);

/** Per session of an exercise: its best estimated one-rep max and its best set volume (see sessionRecords). */
export const sessionBest = (sets, ex, bodyweight) => ({ e1rm: Math.max(...sets.map((s) => setE1rm(s, ex, bodyweight))), volume: bestSetVolume(sets) });

/** Per session of an exercise: its best estimated one-rep max, heaviest weight and best set volume. */
export function exerciseSeries(entries, ex, bodyweight) {
  return entries.map(({ date, sessionId, sets }) => ({
    date, sessionId,
    ...sessionBest(sets, ex, bodyweight),
    top: Math.max(...sets.map((s) => s.kg ?? 0)),
  }));
}

/**
 * Records of an exercise: the best estimated one-rep max, the heaviest weight, the set with the
 * most volume, the workout with the most volume of the exercise, and per rep count r from 1 to 12 the heaviest weight lifted for at least r reps.
 * Each record holds the date it was set. The heaviest weight is with the most reps it was lifted for.
 */
export function records(entries, ex, bodyweight) {
  const out = { e1rm: null, heaviest: null, bestSet: null, workout: null, reps: new Map() };
  const better = (cur, value) => !cur || value > cur.value;
  for (const { date, sets } of entries) {
    if (better(out.workout, volumeOf(sets))) out.workout = { value: volumeOf(sets), sets, date };
    for (const s of sets) {
      const est = setE1rm(s, ex, bodyweight);
      if (better(out.e1rm, est)) out.e1rm = { value: est, set: s, date };
      if (better(out.heaviest, s.kg) || (s.kg === out.heaviest.value && s.reps > out.heaviest.set.reps)) out.heaviest = { value: s.kg, set: s, date };
      if (better(out.bestSet, setVolume(s))) out.bestSet = { value: setVolume(s), set: s, date };
      for (let r = 1; r <= Math.min(12, s.reps); r++) if (better(out.reps.get(r), s.kg)) out.reps.set(r, { value: s.kg, date });
    }
  }
  return out;
}

/**
 * What an exercise's track record goes by: its weight ("kg"), less assistance ("help"), or, without
 * weights, its reps ("reps") or seconds ("sec"). Sprints go by their number in a workout ("sprints").
 */
export function measureOf(entries, ex) {
  if (isSprint(ex)) return "sprints";
  if (ex.load === "subtract") return "help";
  const sets = entries.flatMap((e) => e.sets);
  if (sets.some((s) => s.kg > 0 && s.reps > 0)) return "kg";
  return sets.some((s) => s.reps > 0) ? "reps" : "sec";
}

/**
 * The track record of an exercise, from what was really lifted, without estimates.
 * `sessions`: per session its best set and that set's value; the best set is the heaviest, and of
 * equally heavy ones the one with the most reps. `isNew` marks a value never reached before.
 * `milestones`: every such value when it was reached first, with its step from the one before (`gain`)
 * and, when more reps followed at it later, the most of them (`most`). Both are oldest first.
 * From the date of a `fresh` start on, bests count anew: that workout sets the first one (`start`), `best` is
 * the best since then, and `allTime` the best ever.
 */
export function trackRecord(entries, ex, fresh = null) {
  const measure = measureOf(entries, ex);
  const valueOf = (s) => (measure === "sprints" ? s.count ?? 0 : measure === "reps" ? s.reps : measure === "sec" ? s.sec ?? 0 : s.kg ?? 0);
  const score = (s) => (measure === "help" ? -valueOf(s) : valueOf(s));
  const sessions = [], milestones = [];
  let begun = !fresh;
  for (const { date, sessionId, sets } of entries) {
    let set = sets.filter((s) => (measure === "sec" ? s.sec > 0 : s.reps > 0))
      .reduce((a, b) => (!a || score(b) > score(a) || (score(b) === score(a) && b.reps > a.reps) ? b : a), null);
    if (!set) continue;
    if (measure === "sprints") set = { ...set, count: sets.length };
    const anew = !begun && date >= fresh;
    if (anew) begun = true;
    const top = anew ? null : milestones.at(-1);
    const isNew = !top || score(set) > score(top.set) + 1e-9;
    const point = { date, sessionId, set, value: valueOf(set), isNew };
    if (!top) Object.assign(point, { start: true, ...(anew && milestones.length ? { fresh: true } : {}) });
    sessions.push(point);
    if (isNew) milestones.push({ ...point, gain: top ? Math.abs(point.value - top.value) : 0, most: null });
    if (measure !== "kg" && measure !== "help") continue;
    for (const m of milestones) {
      const reps = Math.max(0, ...sets.filter((s) => (s.kg ?? 0) === m.value).map((s) => s.reps));
      if (reps > (m.most?.reps ?? m.set.reps)) m.most = { reps, date };
    }
  }
  const allTime = milestones.reduce((a, b) => (!a || score(b.set) > score(a.set) + 1e-9 ? b : a), null);
  return { measure, sessions, milestones, best: milestones.at(-1) ?? null, allTime };
}

/**
 * What a workout did better on an exercise than every other workout of the three months before it, or null:
 * the lift itself first, else the estimated one-rep max, else the best set volume, as {kind, value, measure}.
 * Without a workout in those months there is nothing to compare with.
 */
export function recentBest(entries, sessionId, ex, bodyweight, days = 91) {
  const now = entries.find((x) => x.sessionId === sessionId);
  if (!now) return null;
  const earlier = entries.filter((x) => x.date < now.date && now.date - x.date <= days * 86400000);
  if (!earlier.length) return null;
  const { measure, sessions } = trackRecord([...earlier, now], ex);
  const lifts = sessions.map((p) => (measure === "help" ? -p.value : p.value));
  if (sessions.at(-1)?.sessionId === sessionId && lifts.length > 1 && lifts.at(-1) > Math.max(...lifts.slice(0, -1)) + 1e-9) return { kind: "lift", value: sessions.at(-1).value, measure };
  if (isSprint(ex) || isCarry(ex) || measure === "sec") return null;
  const best = sessionBest(now.sets, ex, bodyweight), before = earlier.map((x) => sessionBest(x.sets, ex, bodyweight));
  const steady = steadyVolume(now.sets, ex, bodyweight) > Math.max(...earlier.map((x) => steadyVolume(x.sets, ex, bodyweight))) + 1e-9;
  const kind = ["e1rm", "volume"].find((k) => (k !== "volume" || steady) && best[k] > Math.max(...before.map((b) => b[k])) + 1e-9);
  return kind ? { kind, value: best[kind], measure } : null;
}

/**
 * Records set by each session: an exercise's best estimated one-rep max, heaviest weight or
 * set volume above those of all its earlier sessions. The first session of an exercise sets no
 * record. Assisted exercises have no weight record, since less assistance is the harder set.
 * After a fresh start (`freshOf`, by exercise) only the sessions since then count.
 * Returns a map from session id to [{ex, kind, value}].
 */
export function sessionRecords(sessions, exerciseOf, bodyweight, freshOf = () => null) {
  const best = new Map();
  const anew = new Set();
  const out = new Map();
  for (const s of sessions) {
    const found = [];
    for (const e of s.exercises) {
      const ex = exerciseOf(e.ex);
      const sets = working(e.sets);
      if (!ex || !sets.length) continue;
      const now = { ...sessionBest(sets, ex, bodyweight), weight: Math.max(...sets.map((x) => x.kg)), steady: steadyVolume(sets, ex, bodyweight) };
      const fresh = freshOf(e.ex);
      if (fresh && new Date(s.start) >= fresh && !anew.has(e.ex)) {
        anew.add(e.ex);
        best.delete(e.ex);
      }
      const before = best.get(e.ex);
      if (before) {
        for (const kind of ["e1rm", "weight", "volume"]) {
          if (kind === "weight" && ex.load === "subtract") continue;
          if (kind !== "weight" && isCarry(ex)) continue;
          if (kind === "volume" && now.steady <= before.steady + 1e-9) continue;
          if (now[kind] > 0 && now[kind] > before[kind] + 1e-9) found.push({ ex: e.ex, kind, value: now[kind] });
        }
      }
      best.set(e.ex, before ? Object.fromEntries(Object.keys(now).map((k) => [k, Math.max(now[k], before[k])])) : now);
    }
    if (found.length) out.set(s.id, found);
  }
  return out;
}

/**
 * Whether a set beats the best estimated one-rep max of its exercise so far, by the rules of
 * sessionRecords. `logged` are the sets already logged in the same workout, and `entries` the
 * exercise's earlier sessions. A timed hold has 0 reps and no one-rep max.
 */
export function beatsE1rm(set, logged, entries, ex, bodyweight) {
  if (set.warmup || !set.reps || !entries?.length) return false;
  const before = [...entries.flatMap((e) => e.sets), ...working(logged)];
  return setE1rm(set, ex, bodyweight) > Math.max(...before.map((s) => setE1rm(s, ex, bodyweight))) + 1e-9;
}

/**
 * True when an exercise's last n sessions brought no estimate above the best of the n sessions
 * before them, all without a break longer than RETURN_AFTER_DAYS. `series` is from exerciseSeries.
 */
export function stalled(series, n = 4) {
  if (series.length < 2 * n) return false;
  const window = series.slice(-2 * n);
  if (window.some((p, i) => i && daysBetween(window[i - 1].date, p.date) > RETURN_AFTER_DAYS)) return false;
  const best = (xs) => Math.max(...xs.map((p) => p.e1rm));
  return best(window.slice(n)) <= best(window.slice(0, n));
}

/** Weeks since an exercise's current run began: its sessions back to the last break longer than
 *  RETURN_AFTER_DAYS. `entries` is the exercise's index entry. */
export function runWeeks(entries, today) {
  let i = entries.length - 1;
  while (i > 0 && daysBetween(entries[i - 1].date, entries[i].date) <= RETURN_AFTER_DAYS) i--;
  return daysBetween(entries[i].date, today) / 7;
}

/**
 * Muscles an exercise trains, as [muscle, share]: 1 for its main muscle and the pattern's share
 * for each secondary muscle. Counting indirect sets as half a set predicted growth best (Pelland
 * et al. 2026, Sports Med. 56:481), so that is the usual share. Squats and lunges count fully for
 * the glutes, since squats grew the glutes as much as hip thrusts did (Plotkin et al. 2023,
 * Front. Physiol. 14:1279170).
 */
export function muscleShares(id, library) {
  const ex = library.exercises.get(id);
  if (!ex || ex.muscle === "other") return [];
  const secondary = library.patterns.get(ex.pattern)?.secondary ?? [];
  return [[ex.muscle, 1], ...[...secondary, ...(ex.also ?? [])].filter(([m]) => m !== ex.muscle)];
}

/** Per muscle: days since it was last trained, and its sets in the last 7 and 28 days. */
export function muscleStats(sessions, library, today) {
  const stats = new Map();
  for (const s of sessions) {
    const date = new Date(s.start);
    const age = (today - date) / DAY_MS;
    for (const e of s.exercises) {
      const n = setCount(working(e.sets));
      if (!n) continue;
      for (const [muscle, share] of muscleShares(e.ex, library)) {
        const m = stats.get(muscle) ?? { last: null, sets7: 0, sets28: 0 };
        m.last = date;
        if (age <= 7) m.sets7 += share * n;
        if (age <= 28) m.sets28 += share * n;
        stats.set(muscle, m);
      }
    }
  }
  for (const m of stats.values()) m.daysSince = daysBetween(m.last, today);
  return stats;
}

/** Days since a muscle was trained up to which it is recovering. */
export const RECOVERING_DAYS = 1;
/** The muscles that sprints go by. */
const SPRINT_MUSCLES = ["hamstrings", "glutes"];

/** Whether sprints fit today: the hamstrings and glutes are rested while most of the other `muscles` are recovering.
 *  `stats` are from muscleStats. */
export function sprintsFit(stats, muscles) {
  const recovering = (m) => (stats.get(m)?.daysSince ?? Infinity) <= RECOVERING_DAYS;
  const others = muscles.filter((m) => !SPRINT_MUSCLES.includes(m));
  return !SPRINT_MUSCLES.some(recovering) && others.filter(recovering).length > others.length / 2;
}

/** Share of the gap to a new weigh-in that the trend closes per day, as in Walker's Hacker's
 *  Diet: the trend moves 10% of the way toward each day's weight. */
const TREND_PER_DAY = 0.1;

/** The trend of weigh-ins [{date, kg}], oldest first: an exponentially weighted average that
 *  closes 1 − 0.9^d of the gap over a gap of d days. Returns [{date, kg, trend}]. */
export function weightTrend(list) {
  let trend = null, prev = null;
  return list.map((w) => {
    const date = new Date(`${w.date}T12:00:00`);
    const days = prev ? Math.max(1, daysBetween(prev, date)) : 0;
    trend = trend == null ? w.kg : trend + (1 - (1 - TREND_PER_DAY) ** days) * (w.kg - trend);
    prev = date;
    return { date, kg: w.kg, trend };
  });
}

/** Monday 00:00 of the week holding a date. */
export function weekStart(d) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7));
}

/** The number of the week that starts on a Monday, as calendars in Europe count them (ISO 8601): the
 *  week with the year's first Thursday is week 1. */
export function weekNumber(monday) {
  const thursday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 3);
  return 1 + Math.floor(daysBetween(new Date(thursday.getFullYear(), 0, 1), thursday) / 7);
}

/** The last n weeks, oldest first, each with its workouts, working sets, volume and sets per muscle. */
export function weeklyStats(sessions, library, today, n) {
  const first = weekStart(today);
  first.setDate(first.getDate() - 7 * (n - 1));
  const weeks = Array.from({ length: n }, (_, i) => ({
    start: new Date(first.getFullYear(), first.getMonth(), first.getDate() + 7 * i), workouts: 0, sets: 0, volume: 0, muscles: new Map(),
  }));
  for (const s of sessions) {
    const i = Math.floor(daysBetween(first, new Date(s.start)) / 7);
    if (i < 0 || i >= n) continue;
    const w = weeks[i];
    w.workouts += 1;
    for (const e of s.exercises) {
      const sets = working(e.sets);
      w.sets += setCount(sets);
      w.volume += volumeOf(sets);
      for (const [m, share] of muscleShares(e.ex, library)) w.muscles.set(m, (w.muscles.get(m) ?? 0) + share * setCount(sets));
    }
  }
  return weeks;
}

/** Number of sessions in the last `days` days. */
export function sessionsWithin(sessions, today, days) {
  return sessions.filter((s) => (today - new Date(s.start)) / DAY_MS <= days).length;
}
