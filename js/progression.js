// Load and rep predictions for double progression with reps in reserve (RIR).
//
// Strength is summarized by the Epley estimate of the one-rep max, in which the reps left
// in reserve count as reps that could still have been done:
//     e1RM = load * (1 + (reps + rir) / 30).
// All functions here are pure, so they can be tested without the app (see tests/).

/** Days away from an exercise after which its load is predicted from estimated strength. */
export const RETURN_AFTER_DAYS = 21;
/** Fraction of estimated strength assumed lost per week beyond RETURN_AFTER_DAYS, and its cap.
 *  Strength is largely retained for about three weeks without training and declines after. */
export const DECAY_PER_WEEK = 0.0125;
export const MAX_DECAY = 0.15;
/** Reps in reserve of an attack: enough to keep the later sets strong. Its last set goes all out (see planFor). */
export const ATTACK_RIR = 1;
/** RIR assumed for logged sets without one, such as sets imported from Strong. */
export const ASSUMED_RIR = 1;

const DAY_MS = 86400000;

export const e1rm = (load, reps, rir) => load * (1 + (reps + rir) / 30);
export const loadFor = (oneRm, reps, rir) => oneRm / (1 + (reps + rir) / 30);
export const repsFor = (oneRm, load, rir) => 30 * (oneRm / load - 1) - rir;

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const round2 = (x) => Math.round(x * 100) / 100;
export const daysBetween = (a, b) => Math.round((startOfDay(b) - startOfDay(a)) / DAY_MS);
const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());

/** Load moved in a set: the logged weight, with bodyweight added or minus the logged assistance. */
export function effectiveLoad(kg, ex, bodyweight) {
  if (ex.load === "add") return bodyweight + kg;
  if (ex.load === "subtract") return bodyweight - kg;
  return kg;
}

/** +1 when a higher logged weight is heavier, -1 for assisted exercises where it is lighter. */
const heavier = (ex) => (ex.load === "subtract" ? -1 : 1);

/**
 * Move from a logged weight toward a target effective load in whole load increments, so the
 * result stays on the weights available for the exercise. `round` decides how a partial step
 * is resolved and `maxSteps` limits how far the weight may move.
 */
export function snapToGrid(fromKg, targetLoad, ex, bodyweight, { round = Math.round, maxSteps = Infinity } = {}) {
  if (!ex.increment) return fromKg;
  const steps = round((targetLoad - effectiveLoad(fromKg, ex, bodyweight)) / ex.increment + 1e-9);
  const k = clamp(steps, -maxSteps, maxSteps);
  return Math.max(0, round2(fromKg + heavier(ex) * k * ex.increment));
}

/**
 * Plan today's working sets for one exercise.
 *
 * history: earlier sessions with this exercise, oldest first, as {date, sets} with working
 * sets only. target: {reps: [low, high], rir: [low, high]}. bodyweight is in kg.
 * Returns {mode, sets: [{kg, reps}], rir, reason}; kg is null when there is no history.
 * Modes: "new" (no history), "same" (last time's weight and reps set by set, when suggest is
 * false), "return" (long gap), "up" (heavier), "reps" (same weight, more reps) and "down"
 * (lighter).
 *
 * The plan builds on last time's lead set, the first set at the top load: its weight, reps and
 * RIR estimate strength (Epley, with the RIR counted as reps that could still have been done).
 * The new lead set is the smallest step above that estimate at the lower target RIR, among the
 * same weight with more reps and the next weight step with any reps in the range. Adding reps
 * and adding load give similar growth (Plotkin et al. 2022, PeerJ 10:e14142), so the smaller
 * step comes first; with heavy weights that is mostly a weight step, since one more rep asks
 * for about 3% more strength. Loads chosen by effort in this way did at least as well as fixed
 * percentages (Helms et al. 2018, Front. Physiol. 9:247). A lighter weight is planned only when
 * the lead set fell short of the rep range at the target RIR. Later sets keep last time's drop
 * in reps from fatigue. An exercise without a load step progresses by one more rep per set,
 * beyond the range.
 *
 * With `attack` the plan is a step up by total reps instead (see planAttack).
 */
export function planExercise({ ex, target, history, nSets, today, bodyweight: bw, suggest = true, attack = false }) {
  const [lo, hi] = target.reps;
  const [rirLo, rirHi] = target.rir;
  const mid = Math.floor((lo + hi) / 2);
  const sets = (kg, reps) => Array.from({ length: nSets }, (_, i) => ({ kg, reps: Array.isArray(reps) ? reps[i] : reps }));

  const last = history.at(-1);
  if (!last || !last.sets.length) {
    return { mode: "new", sets: sets(null, mid), rir: rirLo,
      reason: `New exercise: choose a weight for ${mid} reps with ${rirHi} in reserve` };
  }

  // Finisher sets (drop sets, myo-reps) are extra work beyond the plan and do not steer it.
  const logged = last.sets.some((s) => !s.type) ? last.sets.filter((s) => !s.type) : last.sets;
  if (!suggest) {
    const repeated = Array.from({ length: nSets }, (_, i) => logged[Math.min(i, logged.length - 1)]);
    return { mode: "same", sets: repeated.map(({ kg, reps }) => ({ kg, reps })), rir: rirLo, reason: "" };
  }

  const loads = logged.map((s) => effectiveLoad(s.kg, ex, bw));
  const topLoad = Math.max(...loads);
  const top = logged.filter((_, i) => loads[i] >= topLoad - 1e-9);
  const topKg = top[0].kg;
  const strength = Math.max(...logged.map((s, i) => e1rm(loads[i], s.reps, s.rir ?? ASSUMED_RIR)));
  const gap = daysBetween(last.date, today);

  if (gap > RETURN_AFTER_DAYS) {
    // Back after a break: aim for the middle of the rep range at the upper target RIR with
    // strength reduced for the time away, and never above the last load.
    const decay = Math.min(MAX_DECAY, (DECAY_PER_WEEK * (gap - RETURN_AFTER_DAYS)) / 7);
    const now = strength * (1 - decay);
    const kg = snapToGrid(topKg, Math.min(topLoad, loadFor(now, mid, rirHi)), ex, bw, { round: Math.floor });
    const reps = clamp(Math.floor(repsFor(now, effectiveLoad(kg, ex, bw), rirHi)), lo, hi);
    const change = Math.round((1 - effectiveLoad(kg, ex, bw) / topLoad) * 100);
    return { mode: "return", sets: sets(kg, reps), rir: rirHi,
      reason: `Back after a break: ${change > 0 ? `${change}% lighter` : "same weight"}, ${reps} reps at RIR ${rirHi}` };
  }

  const lead = top[0];
  if (!(ex.increment > 0) && attack) return moreReps(topKg, Array.from({ length: nSets }, (_, i) => top[Math.min(i, top.length - 1)].reps), ATTACK_RIR, top.length >= nSets);
  if (!(ex.increment > 0)) {
    // Without a load step: one more rep per set, except after a set that went past the target RIR.
    const reps = Array.from({ length: nSets }, (_, i) => {
      const s = top[Math.min(i, top.length - 1)];
      return s.reps + (s.rir != null && s.rir < rirLo ? 0 : 1);
    });
    return { mode: "reps", sets: sets(topKg, reps), rir: rirLo, reason: "Same load: one more rep per set" };
  }

  if (attack) return planAttack({ ex, target, logged, nSets, bodyweight: bw });
  const done = e1rm(topLoad, lead.reps, lead.rir ?? ASSUMED_RIR);
  const short = done < e1rm(topLoad, lo, rirLo) - 1e-9;
  const rir = rirLo;
  const options = [];
  for (const k of short ? [-1, 0, 1] : [0, 1]) {
    const kg = Math.max(0, round2(topKg + heavier(ex) * k * ex.increment));
    if (kg === topKg && k) continue;
    for (let r = lo; r <= hi; r++) options.push({ kg, reps: r, demand: e1rm(effectiveLoad(kg, ex, bw), r, rir) });
  }
  const harder = options.filter((o) => o.demand > done + 1e-9);
  const next = harder.length ? harder.reduce((a, b) => (b.demand < a.demand ? b : a))
    : options.reduce((a, b) => (b.demand > a.demand ? b : a));
  const reps = Array.from({ length: nSets }, (_, i) => Math.max(1, next.reps - Math.max(0, lead.reps - top[Math.min(i, top.length - 1)].reps)));
  const mode = next.kg === topKg ? "reps" : (next.kg - topKg) * heavier(ex) > 0 ? "up" : "down";
  const reason = mode === "up" ? `${heavier(ex) > 0 ? "+" : "−"}${ex.increment} kg, ${next.reps} reps: the smallest step up from last time`
    : mode === "reps" ? `Same weight, ${next.reps} reps: the smallest step up from last time`
    : `Suggestion: ${next.kg} kg for ${next.reps} reps, to build up from there`;
  return { mode, sets: sets(next.kg, reps), rir, reason };
}

/** A step up without a weight step: about 5% more reps in total, one at least. Each set gets an equal share,
 *  and what is left goes to the set that lags most behind one rep less per set, or else to the first. */
function moreReps(kg, before, rir, compare) {
  const last = before.reduce((a, b) => a + b, 0), more = Math.max(1, Math.round(last * 0.05));
  const reps = before.map((r) => r + Math.floor(more / before.length));
  for (let k = more % before.length; k > 0; k--) {
    const lag = reps.map((r, i) => reps[0] - i - r);
    reps[lag.indexOf(Math.max(...lag))] += 1;
  }
  return { mode: "reps", sets: reps.map((r) => ({ kg, reps: r })), rir, reason: `Aim for ${last + more} reps in total${compare ? `, ${more} more than last time` : ""}` };
}

/**
 * Plan a step up from last time by total reps, with the same weight in every set and reps left in reserve:
 *  - when most sets fell below the rep range, a lighter weight that every set can hold, at the low end of the
 *    range. It goes by the strength halfway between the first and the weakest set, since later sets do better
 *    when the first ones stop short of failure;
 *  - when the sets reached the top of the range, a rep less allowed for each next one (8, 7 and 6 for 5 to 8
 *    reps), the next weight, from the low end again. Not when that step is still too big;
 *  - otherwise one more rep in total, for the set that is furthest from there. Sets that had more left than
 *    the target asks for get those reps too.
 * `logged` are last time's sets.
 */
export function planAttack({ ex, target, logged, nSets, bodyweight: bw }) {
  const [lo, hi] = target.reps, rirHi = Math.max(ATTACK_RIR, target.rir[1]);
  const load = (s) => effectiveLoad(s.kg, ex, bw);
  const topLoad = Math.max(...logged.map(load));
  const topKg = logged.find((s) => load(s) >= topLoad - 1e-9).kg;
  const list = Array.from({ length: nSets }, (_, i) => logged[Math.min(i, logged.length - 1)]);
  const strengths = list.map((s) => e1rm(load(s), s.reps, s.rir ?? ASSUMED_RIR));
  const hold = (strengths[0] + Math.min(...strengths)) / 2;
  const plan = (mode, kg, reps, reason) => ({ mode, sets: reps.map((r) => ({ kg, reps: r })), rir: ATTACK_RIR, reason });
  const each = (n) => Array(nSets).fill(n);
  const change = (kg) => `${kg > topKg ? "+" : "−"}${Math.abs(round2(kg - topKg))} kg`;

  // Sets at a lighter weight than the top one count as below the range: that weight was not held.
  const atTop = list.map((s) => (load(s) >= topLoad - 1e-9 ? s.reps : 0));
  const below = atTop.filter((r) => r < lo).length;
  const most = below > nSets / 2 || atTop[0] < lo;
  if (most) {
    const kg = snapToGrid(topKg, Math.min(topLoad, loadFor(hold, lo, ATTACK_RIR)), ex, bw);
    if (kg !== topKg) return plan("hold", kg, each(lo), `${change(kg)}: ${nSets} × ${lo}, a weight you can hold in every set`);
  }

  const goal = (i) => Math.max(lo, hi - i);
  const nextKg = Math.max(0, round2(topKg + heavier(ex) * ex.increment));
  const nextLoad = effectiveLoad(nextKg, ex, bw);
  if (nextKg !== topKg && atTop.every((r, i) => r >= goal(i)) && repsFor(hold, nextLoad, 0) >= lo) {
    const reps = clamp(Math.floor(repsFor(hold, nextLoad, rirHi) + 1e-9), lo, Math.max(lo, hi - 1));
    return plan("up", nextKg, each(reps), `${change(nextKg)}: ${nSets} × ${reps}, and build up again from there`);
  }

  // A set at a lighter weight is asked for the low end of the range at the top one.
  const before = atTop.map((r) => r || lo);
  const spare = list.map((s, i) => (atTop[i] ? Math.max(0, (s.rir ?? 0) - rirHi) : 0));
  const reps = before.map((r, i) => r + spare[i]);
  if (!spare.some(Boolean) && !atTop.includes(0)) {
    const under = reps.findIndex((r) => r < lo);
    const gaps = reps.map((r, i) => goal(i) - r);
    reps[under >= 0 && !most ? under : gaps.indexOf(Math.max(...gaps))] += 1;
  }
  const total = reps.reduce((a, b) => a + b, 0), more = total - list.reduce((a, s) => a + s.reps, 0);
  return plan("reps", topKg, reps, `Aim for ${total} reps in total${more > 0 && logged.length >= nSets ? `, ${more} more than last time` : ""}`);
}

/** The share of the reps to start with after time away, for exercises that go by reps. */
const START_REPS = 0.8;

/**
 * Plan an exercise's way back after time away. On the first day back (`away`, in days) it starts easier: with
 * reps left in reserve, from the strength that is left after the time away. After that it closes a third of
 * the distance to the `old` level each time, 5% at most, since strength that was there before returns faster
 * than it was built. Levels are estimated one-rep maxes from the reps done, or without weights reps.
 */
export function planComeback({ ex, target, history, nSets, bodyweight: bw, away = 0, old }) {
  const last = history.at(-1);
  const logged = last.sets.some((s) => !s.type) ? last.sets.filter((s) => !s.type) : last.sets;
  const loads = logged.map((s) => effectiveLoad(s.kg, ex, bw));
  const topLoad = Math.max(...loads);
  const top = logged.filter((_, i) => loads[i] >= topLoad - 1e-9);
  const lead = top[0], topKg = lead.kg;
  const [lo, hi] = target.reps, [rirLo, rirHi] = target.rir;
  const each = (kg, repsOf) => Array.from({ length: nSets }, (_, i) => ({ kg, reps: Math.max(1, repsOf(top[Math.min(i, top.length - 1)].reps)) }));

  if (!(ex.increment > 0) || topLoad <= 0) {
    if (away) {
      const sets = each(topKg, (reps) => Math.round(reps * START_REPS));
      return { mode: "return", sets, rir: Math.max(rirHi, 1), reason: `An easy start: ${sets[0].reps} reps` };
    }
    const left = (topLoad > 0 ? repsFor(old, topLoad, 0) : old) - lead.reps;
    const more = clamp(Math.round(left / 3), 1, 5);
    return { mode: "reps", sets: each(topKg, (reps) => reps + more), rir: rirLo, reason: `${more === 1 ? "One more rep" : `${more} more reps`} per set` };
  }

  if (away) {
    const decay = Math.min(MAX_DECAY, (DECAY_PER_WEEK * Math.max(0, away - RETURN_AFTER_DAYS)) / 7);
    const now = Math.max(...logged.map((s, i) => e1rm(loads[i], s.reps, s.rir ?? ASSUMED_RIR))) * (1 - decay);
    const reserve = Math.max(rirHi, 1);
    const kg = snapToGrid(topKg, Math.min(topLoad, loadFor(now, Math.floor((lo + hi) / 2), reserve)), ex, bw, { round: Math.floor });
    const fits = clamp(Math.floor(repsFor(now, effectiveLoad(kg, ex, bw), reserve)), 1, hi);
    const reps = kg === topKg ? Math.min(fits, Math.max(1, lead.reps - 1)) : fits;
    return { mode: "return", sets: each(kg, () => reps), rir: reserve, reason: `An easy start: ${kg} kg for ${reps} reps` };
  }

  const done = e1rm(topLoad, lead.reps, 0);
  const aim = done + Math.min((old - done) / 3, done * 0.05);
  const options = [];
  for (let k = 0; k <= 8; k++) {
    const kg = Math.max(0, round2(topKg + heavier(ex) * k * ex.increment));
    for (let r = k ? lo : lead.reps + 1; r <= Math.max(hi, k ? 0 : lead.reps + 1); r++) options.push({ kg, reps: r, demand: e1rm(effectiveLoad(kg, ex, bw), r, 0) });
  }
  const harder = options.filter((o) => o.demand > done + 1e-9).sort((a, b) => a.demand - b.demand);
  const next = harder.findLast((o) => o.demand <= aim) ?? harder[0];
  const step = Math.abs(round2(next.kg - topKg));
  return { mode: step ? "up" : "reps", rir: Math.min(rirLo, lead.rir ?? ASSUMED_RIR), sets: each(next.kg, (reps) => next.reps - Math.max(0, lead.reps - reps)),
    reason: step ? `${heavier(ex) > 0 ? "+" : "−"}${step} kg for ${next.reps} reps` : next.reps - lead.reps === 1 ? "One more rep" : `${next.reps - lead.reps} more reps` };
}

/**
 * Weight of a remaining set after a set logged with its RIR.
 *
 * The logged set's estimate is compared with the range that its plan expected: the estimate
 * at the logged weight for the planned reps with the target RIR range left. Inside that range
 * the remaining set keeps its weight. Outside it, the remaining set's weight scales by the
 * ratio to the nearer end of the range, so its own planned reps (often fewer in later sets)
 * still apply, and moves by at most maxSteps increments. A remaining set without a weight,
 * as for an exercise without history, gets the weight at which the estimate leaves the middle
 * of the target RIR at its planned reps.
 */
export function nextSetWeight({ ex, target, done, plannedReps, next, bodyweight, maxSteps = 1 }) {
  if (done.rir == null || done.kg == null || !ex.increment) return next.kg;
  const [rirLo, rirHi] = target.rir;
  const load = effectiveLoad(done.kg, ex, bodyweight);
  const actual = e1rm(load, done.reps, done.rir);
  if (next.kg == null) {
    return snapToGrid(done.kg, loadFor(actual, next.reps, (rirLo + rirHi) / 2), ex, bodyweight, { maxSteps: Infinity });
  }
  const low = e1rm(load, plannedReps, rirLo);
  const high = e1rm(load, plannedReps, rirHi);
  const ratio = actual < low ? actual / low : actual > high ? actual / high : 1;
  if (ratio === 1) return next.kg;
  return snapToGrid(next.kg, effectiveLoad(next.kg, ex, bodyweight) * ratio, ex, bodyweight, { maxSteps });
}

/**
 * Finisher sets after an exercise's last working set, all taken to failure: a drop set ("drop")
 * 25% lighter, rounded down to the increment, for the same reps, or myo-reps ("myo"), three
 * mini-sets of a third of the reps at the same weight.
 */
export function finisherSets(kind, kg, reps, ex) {
  if (kind === "drop") {
    const drop = kg == null || !ex.increment ? kg : Math.max(0, round2(Math.floor((kg * 0.75) / ex.increment + 1e-9) * ex.increment));
    return [{ type: "drop", kg: drop, reps, rir: 0 }];
  }
  if (kind === "myo") return Array.from({ length: 3 }, () => ({ type: "myo", kg, reps: Math.max(3, Math.round(reps / 3)), rir: 0 }));
  return [];
}

/** Fractions of the working weight that warm-up sets aim for: from about half of it up to close
 *  to it, with fewer reps as the load rises (see warmupReps). */
const WARMUP_STEPS = [0.5, 0.7, 0.85];
/** The largest step between two warm-up loads, in kg, so heavier working weights get more warm-ups. */
const WARMUP_JUMP = 50;
/** Reps of a warm-up set by its fraction of the working weight: more reps when lighter. */
const warmupReps = (fraction) => (fraction < 0.6 ? 8 : fraction < 0.8 ? 5 : 3);
const BAR = 20;
const PLATES = [20, 10, 5, 2.5, 1.25];

/**
 * Ways to load a barbell to `kg`, as the plates on one side, largest first: the fewest plates,
 * and the same with pairs of 10 kg plates in place of some 20 kg plates.
 */
function plateLoadings(kg) {
  let side = (kg - BAR) / 2;
  const fewest = [];
  for (const p of PLATES) {
    while (side >= p - 1e-9) {
      fewest.push(p);
      side -= p;
    }
  }
  if (side > 1e-6) return [];
  const twenties = fewest.filter((p) => p === 20).length;
  const rest = fewest.filter((p) => p !== 20);
  return Array.from({ length: twenties + 1 }, (_, k) => [...Array(twenties - k).fill(20), ...Array(2 * k).fill(10), ...rest]);
}

/**
 * The loads warm-ups aim for: WARMUP_STEPS of the working weight, with evenly spaced loads added
 * wherever two of them, or `start` and the first, lie more than WARMUP_JUMP apart.
 */
function warmupTargets(workKg, start) {
  const targets = [];
  let last = start;
  for (const t of WARMUP_STEPS.map((f) => f * workKg)) {
    const n = Math.max(1, Math.ceil((t - last) / WARMUP_JUMP - 1e-9));
    for (let i = 1; i <= n; i++) targets.push(last + (i * (t - last)) / n);
    last = t;
  }
  return targets;
}

/**
 * Warm-up sets before the working sets of an exercise with external load and a weight step.
 *
 * A barbell exercise starts with the empty bar. The next warm-ups are the loads on the way to
 * the working weight when its plates go on largest first, so each warm-up only adds plates. Of
 * the ways to load the working weight (see plateLoadings), the one whose intermediate loads lie
 * closest to the warm-up targets (see warmupTargets) is used. Other exercises get the targets
 * rounded down to their increment.
 */
export function warmupSets(workKg, ex) {
  if (!workKg || ex.load !== "none" || !ex.increment) return [];
  const targets = warmupTargets(workKg, ex.equipment === "barbell" ? BAR : WARMUP_STEPS[0] * workKg);
  let loads;
  if (ex.equipment === "barbell") {
    if (workKg <= BAR) return [];
    const options = plateLoadings(workKg).map((plates) => {
      const steps = plates.slice(0, -1).map((_, i) => BAR + 2 * plates.slice(0, i + 1).reduce((a, b) => a + b, 0)).filter((kg) => kg < workKg);
      const nearest = (t) => steps.reduce((best, kg) => (best == null || Math.abs(kg - t) < Math.abs(best - t) ? kg : best), null);
      const chosen = targets.map(nearest).filter((kg) => kg != null);
      const miss = targets.reduce((sum, t) => sum + Math.min(Math.abs((nearest(t) ?? BAR) - t), Math.abs(BAR - t)), 0);
      return { loads: [BAR, ...new Set(chosen)].sort((a, b) => a - b), miss };
    });
    loads = options.reduce((best, o) => (!best || o.miss < best.miss - 1e-9 ? o : best), null)?.loads ?? [BAR];
  } else {
    loads = [...new Set(targets.map((t) => round2(Math.floor(t / ex.increment) * ex.increment)))].filter((kg) => kg >= ex.increment && kg < workKg);
  }
  return loads.map((kg, i) => ({ kg, reps: ex.equipment === "barbell" && i === 0 ? 10 : warmupReps(kg / workKg) }));
}

/**
 * Warm-up sets on the lat pulldown for a pull-up, which cannot be made lighter itself: half of the pulldown's
 * estimated one-rep max (`best`) and then about two thirds, with fewer reps. Without a log of the pulldown
 * they go by bodyweight.
 */
export function pulldownWarmups({ best, bodyweight, increment }) {
  const [light, heavy] = best ? [best * 0.5, best * 0.65] : [bodyweight * 0.4, bodyweight * 0.55];
  const step = increment || 2.5;
  return [[light, 10], [heavy, 5]].map(([kg, reps]) => ({ kg: Math.max(step, round2(Math.floor(kg / step + 1e-9) * step)), reps }));
}

/** The training day after the most recent session from the rotation, or the first one. */
export function nextTemplateId(rotation, sessions) {
  const last = sessions.findLast((s) => rotation.includes(s.template));
  return last ? rotation[(rotation.indexOf(last.template) + 1) % rotation.length] : rotation[0];
}
