// What to do with an exercise today: attack it, maintain it, or get back on top after time away. The advice
// goes by the exercise's own log, so a muscle that was left alone for a while is treated as one, however
// often the others were trained. These functions are pure, so they can be tested without the app.

import { RETURN_AFTER_DAYS, daysBetween } from "./progression.js";
import { setE1rm } from "./history.js";
import { isCarry, isSprint } from "./library.js";

/** Days between two attacks: they are small steps with reps in reserve, so recovering from the last one is enough. */
export const ATTACK_EVERY = 3;
/** Attacks that one workout has room for. */
export const ATTACKS_PER_WORKOUT = 3;
/** An exercise has a rhythm with two workouts in this many days. */
const RHYTHM_DAYS = 28;
/** A comeback lasts until the level from before the break is this close, or for this many days at most. */
const CLOSE = 0.97;
const COMEBACK_DAYS = 56;
/** Days away after which a finished workout asks whether to start fresh. */
export const FRESH_AFTER_DAYS = 28;

/** The level of an exercise in each of its workouts: its estimated one-rep max, or without weights its reps
 *  or seconds, for sprints their number and for a carry its weight. */
export function levels(entries, ex, bodyweight) {
  if (isSprint(ex)) return entries.map((e) => e.sets.length);
  if (isCarry(ex)) return entries.map((e) => Math.max(...e.sets.map((s) => s.kg)));
  const strength = entries.map((e) => Math.max(...e.sets.map((s) => setE1rm(s, ex, bodyweight))));
  return strength.some((x) => x > 0) ? strength : entries.map((e) => Math.max(...e.sets.map((s) => s.reps || s.sec || 0)));
}

/** The entries since a fresh start, which is the date of the workout that set the new baseline. */
export const since = (entries, fresh) => (fresh ? entries.filter((e) => e.date >= fresh) : entries);

const weeks = (days) => `${Math.round(days / 7)} weeks`;

/**
 * The advice for an exercise as {goal, push, why}, or null when it has no log yet. `goal` is "maintain" or
 * `push`, the step up that is possible now: "attack", or "comeback" after time away. A comeback also has
 * `old`, the level from before the break, and `away`, the days away, on the first day back.
 * `entries` are the exercise's workouts, oldest first, {date, sets, goal}; `attacks` counts those already
 * planned for today.
 */
export function advise({ entries, ex, bodyweight, today, fresh = null, attacks = 0 }) {
  const list = since(entries, fresh);
  if (!list.length) return null;
  const level = levels(list, ex, bodyweight);
  const away = daysBetween(list.at(-1).date, today);
  const before = (i) => Math.max(...level.slice(Math.max(0, i - 3), i));
  if (away > RETURN_AFTER_DAYS) return { goal: "comeback", push: "comeback", why: `welcome back after ${weeks(away)}`, old: before(list.length), away };

  // The last break, when it is recent and the old level is still to be reached.
  const back = list.findLastIndex((e, i) => i && daysBetween(list[i - 1].date, e.date) > RETURN_AFTER_DAYS);
  if (back > 0 && daysBetween(list[back].date, today) <= COMEBACK_DAYS && Math.max(...level.slice(back)) < before(back) * CLOSE) {
    return { goal: "comeback", push: "comeback", why: "on your way back up", old: before(back) };
  }

  const maintain = (why) => ({ goal: "maintain", push: "attack", why });
  if (list.filter((e) => daysBetween(e.date, today) <= RHYTHM_DAYS).length < 2) return maintain(fresh ? "building your new baseline" : "once more to find your rhythm");
  // A workout from before the app kept the goal was an attack when it went up.
  const attacked = (e, i) => (e.goal ? e.goal !== "maintain" : i > 0 && level[i] > level[i - 1] + 1e-9);
  const last = list.findLastIndex(attacked);
  const days = last < 0 ? null : daysBetween(list[last].date, today);
  // An attack at the same weight with less than before. A new weight starts with fewer reps by itself.
  const top = (e) => Math.max(...e.sets.map((s) => s.kg ?? 0));
  if (last > 0 && last === list.length - 1 && top(list[last]) === top(list[last - 1]) && level[last] < level[last - 1] - 1e-9) return maintain("give your last attack time to settle");
  if (days != null && days < ATTACK_EVERY) return maintain(days ? `you attacked ${days === 1 ? "yesterday" : `${days} days ago`}` : "you already attacked today");
  if (attacks >= ATTACKS_PER_WORKOUT) return maintain(`${attacks} attacks are plenty for one workout`);
  return { goal: "attack", push: "attack", why: days == null ? "time for a step up" : `${days > 20 ? weeks(days) : `${days} days`} since your last attack` };
}

/** A dip below an old level only counts once it was at least this deep, so a normal bad day is not one. */
const DIP = 0.95;
/** Workouts in a row whose middle value makes a level that somebody really had, whatever one good day brought. */
const STEADY = 3;

/**
 * Whether a set brings an exercise back to a level it used to have: the best usual level of three workouts
 * in a row, of the last year or of all time. It counts after a real dip (two workouts or more, down to 5% below)
 * or after a long time away, and only for the set that gets there first. `logged` are the sets already
 * logged in the same workout, and `entries` the exercise's earlier workouts, oldest first.
 */
export function backOnTop(set, logged, entries, ex, bodyweight, today) {
  if (set.warmup || !entries || entries.length < STEADY) return false;
  const before = logged.filter((s) => !s.warmup);
  const all = levels([...entries, { sets: [...before, set] }, ...(before.length ? [{ sets: before }] : [])], ex, bodyweight);
  const level = all.slice(0, entries.length), now = all[entries.length], earlier = all[entries.length + 1] ?? 0;
  const returns = (from) => {
    let old = 0;
    for (let i = from + STEADY - 1; i < level.length; i++) old = Math.max(old, level.slice(i - STEADY + 1, i + 1).sort((a, b) => a - b)[STEADY >> 1]);
    const goal = old * CLOSE;
    if (!old || now < goal || earlier >= goal) return false;
    const top = level.findLastIndex((x) => x >= goal);
    const dip = level.slice(top + 1);
    const dates = [...entries.slice(top).map((e) => e.date), today];
    const away = dates.some((d, i) => i && daysBetween(dates[i - 1], d) > RETURN_AFTER_DAYS);
    return away || (dip.length > 1 && Math.min(...dip) <= old * DIP);
  };
  const year = entries.findIndex((e) => daysBetween(e.date, today) <= 365);
  return returns(0) || (year > 0 && returns(year));
}

/** Whether the workout at index i of an exercise was the first after a long time away, and below the level
 *  from before, so that a fresh start is worth asking for. Returns the days away, or 0. */
export function freshStartAfter(entries, i, ex, bodyweight) {
  if (i < 2) return 0;
  const away = daysBetween(entries[i - 1].date, entries[i].date);
  const level = levels(entries.slice(0, i + 1), ex, bodyweight);
  return away >= FRESH_AFTER_DAYS && level[i] < Math.max(...level.slice(0, i)) * CLOSE ? away : 0;
}
