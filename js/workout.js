// The active workout: planning its exercises, logging sets, rest periods and finishing.
//
// An active workout holds one entry per exercise, each with its planned sets. Warm-up sets
// come first and are excluded from progression. `focus` is the set being logged next.

import { advise } from "./goal.js";
import { sessionBest } from "./history.js";
import { fmtKg } from "./ui.js";
import { planExercise, planComeback, nextSetWeight, warmupSets, pulldownWarmups, finisherSets, nextTemplateId } from "./progression.js";
import { state, freshSince, exercise, bodyweight, saveActive, saveProgram, saveSessions } from "./state.js";
import { splitWeighted } from "./strong.js";
import { template, rotation, dayPlan, targetFor, restFor, warmupFor, setTrainingValue, ownTemplate, createTemplate, setTemplateSlots,
  setSlotOption, AWAY, plainBodyweight, avoided, byUse } from "./program.js";
import { afterSet, firstOpen as firstOpenIn } from "./rest.js";
import { carryDown } from "./carry.js";
import { toggleLink, moveLinked, removeLinked } from "./reorder.js";
import { restChanged } from "./push.js";
import { isSprint, isCarry, isPullUp, byDistance, SPRINT_M, CARRY_STEPS } from "./library.js";
import { cleanCardio, minutesOf, mixedList } from "./cardio.js";

export const suggestedTemplateId = () => nextTemplateId(rotation(), state.sessions);

/** Exercises that are held: their reps are seconds. */
export const HOLDS = new Set(["plank", "side-plank"]);

/** Patterns that load the lower back, where a set never goes to failure. */
const LOADS_BACK = new Set(["hinge", "squat", "leg-press"]);

/** Give the open working sets of an attack their reps in reserve: none in the last set, which goes all out. A
 *  choice made by hand stays. */
function setReserve(entry) {
  if (!entry.plan?.allOut) return;
  const work = entry.sets.filter(isWorking);
  work.forEach((s, i) => { if (!s.done && !s.rirEdited) s.rir = i === work.length - 1 ? 0 : entry.plan.rir; });
}

/** How many exercises of the workout in progress are attacked, leaving out entry `except`. */
const attacksToday = (except = -1) => (state.active?.exercises ?? []).filter((x, e) => e !== except && x.goal === "attack").length;

/** The advice for an exercise (see advise in goal.js), or null for a new one. With advice turned off in
 *  Settings every exercise is maintained. */
export function adviceFor(id, attacks = attacksToday()) {
  const advice = advise({ entries: state.index.get(id) ?? [], ex: exercise(id), bodyweight: bodyweight(), today: new Date(), fresh: freshSince(id), attacks });
  return advice && !state.settings.advise ? { ...advice, goal: "maintain", why: "" } : advice;
}

/** Today's plan for a carry: last time's weight, a step more, or less on the first day back. */
function planCarry(id, nSets, goal, advice) {
  const last = state.index.get(id)?.at(-1)?.sets, step = exercise(id).increment || 1;
  if (!last) return { mode: "new", rir: null, reason: "New exercise: choose a weight you can hold for all the steps", sets: Array.from({ length: nSets }, () => ({ kg: null, reps: 1, dist: CARRY_STEPS })) };
  const easy = goal === "comeback" && advice.away;
  const weight = (kg) => (easy ? Math.max(Math.min(kg, step), Math.floor((kg * 0.8) / step) * step) : goal === "maintain" ? kg : kg + step);
  const sets = Array.from({ length: nSets }, (_, i) => { const s = last[Math.min(i, last.length - 1)]; return { kg: weight(s.kg), reps: 1, dist: s.dist || CARRY_STEPS }; });
  return { mode: easy ? "return" : goal === "maintain" ? "same" : "up", rir: null, sets,
    reason: easy ? `An easy start: ${fmtKg(sets[0].kg)} kg` : goal === "maintain" ? "" : `+${fmtKg(step)} kg for the same steps` };
}

/** Today's plan for an exercise, with nSets working sets, for a goal: by default the one advised. A new
 *  exercise with only the body asks for no weight. */
export function planFor(id, nSets, goal = undefined, advice = adviceFor(id)) {
  goal ??= advice?.goal ?? "maintain";
  const ex = exercise(id), history = state.index.get(id) ?? [];
  if (isCarry(ex)) return planCarry(id, nSets, goal, advice);
  if (isSprint(ex)) {
    const dist = history.at(-1)?.sets.at(-1).dist || SPRINT_M;
    return { mode: goal === "maintain" ? "same" : advice.away ? "return" : "reps", rir: null, sets: Array.from({ length: nSets }, () => ({ kg: 0, reps: 1, dist })),
      reason: goal === "maintain" ? "" : advice.away ? "An easy start: fewer sprints" : "One sprint more" };
  }
  const input = { ex, target: targetFor(id), history, nSets, today: new Date(), bodyweight: bodyweight() };
  if (goal === "comeback") return planComeback({ ...input, away: advice.away, old: advice.old });
  const plan = planExercise({ ...input, suggest: goal === "attack", attack: true });
  // The last set of an attack goes all out, except where the lower back would pay for it.
  if (goal === "attack" && plan.mode !== "new" && plan.mode !== "return" && !LOADS_BACK.has(ex.pattern)) plan.allOut = true;
  if (HOLDS.has(id)) plan.reason = plan.reason.replace("reps in total", "seconds in total");
  if (plan.mode !== "new" || !plainBodyweight(id)) return plan;
  const reps = HOLDS.has(id) ? 30 : plan.sets[0].reps;
  return { ...plan, sets: plan.sets.map(() => ({ kg: 0, reps })),
    reason: HOLDS.has(id) ? "New exercise: log the seconds you hold it as reps" : `New exercise: aim for ${reps} reps` };
}

/** Sets of an exercise without a slot: three, or for sprints as many as last time, by its goal. */
function usualSets(id, goal, advice) {
  const last = isSprint(exercise(id)) && state.index.get(id)?.at(-1)?.sets.length;
  if (!last) return 3;
  return goal === "maintain" ? last : advice.away ? Math.max(1, Math.round(last * 0.7)) : last + 1;
}

/** The sets of an exercise in a slot. Sprints are fewer after time away, and one more than last time in an attack. */
export function slotSets(id, slot, advice = adviceFor(id)) {
  if (!isSprint(exercise(id)) || !advice || advice.goal === "maintain") return slot.sets;
  return advice.away ? Math.max(1, Math.round(slot.sets * 0.7)) : Math.max(slot.sets, usualSets(id, advice.goal, advice));
}

/** The lat pulldown to warm up on: the one used most, of those that are not avoided. */
const pulldown = () => [...state.library.exercises.keys()].filter((id) => id.startsWith("lat-pulldown") && !avoided(id)).sort(byUse())[0];

/** The warm-up sets of an exercise before a working weight. A pull-up gets them on the lat pulldown (`as` holds
 *  its id), except in a workout at home. */
function warmupsFor(id, workKg, home = atHome()) {
  const ex = exercise(id), other = isPullUp(ex) && !home ? pulldown() : null;
  const last = other && state.index.get(other)?.at(-1);
  const sets = other
    ? pulldownWarmups({ best: last && sessionBest(last.sets, exercise(other), bodyweight()).e1rm, bodyweight: bodyweight(), increment: exercise(other).increment }).map((w) => ({ ...w, as: other }))
    : warmupSets(workKg, ex);
  return sets.map((w) => ({ warmup: true, ...(w.as ? { as: w.as } : {}), kg: w.kg, reps: w.reps, rir: null, done: false }));
}
/** Whether a training day or template has only exercises with the body, for a workout at home. */
const homeOnly = (ids) => ids.length > 1 && ids.every(plainBodyweight);
const atHome = () => Boolean(state.active?.template) && (AWAY.has(state.active.template) || homeOnly(state.active.exercises.map((x) => x.ex)));

/** The parts of an entry that hold its goal: `push` is what the switch offers beside maintenance, and `why`
 *  the reason of the advice, which `advised` holds. */
const goalParts = (advice) => (advice ? { goal: advice.goal, advised: advice.goal, push: advice.push, why: advice.why } : {});

const planParts = ({ mode, reason, rir, allOut }) => ({ mode, reason, rir, ...(allOut ? { allOut } : {}) });

function entryFor(id, slot, nSets = slot?.sets, attacks = attacksToday(), home = atHome()) {
  const advice = adviceFor(id, attacks);
  nSets ??= usualSets(id, advice?.goal, advice);
  const plan = planFor(id, nSets, advice?.goal, advice);
  const warmup = warmupFor(id);
  const warmups = warmup ? warmupsFor(id, plan.sets[0].kg, home) : [];
  const last = plan.sets.at(-1);
  const finisher = slot?.finisher ?? "";
  const entry = {
    ex: id, ...goalParts(advice), slot: slot?.id ?? null, superset: Boolean(slot?.superset), finisher, warmup, note: "",
    plan: planParts(plan),
    sets: [
      ...warmups,
      ...plan.sets.map((s) => ({ kg: s.kg, planKg: s.kg, reps: s.reps, planReps: s.reps, ...(s.dist ? { dist: s.dist, planDist: s.dist } : {}), rir: plan.rir, done: false })),
      ...finisherSets(finisher, last.kg, last.reps, exercise(id)).map((s) => ({ ...s, done: false })),
    ],
  };
  setReserve(entry);
  return entry;
}

/** Start a training day or template, or an empty workout when templateId is null. */
export async function startWorkout(templateId) {
  const t = templateId ? template(templateId) : null;
  let attacks = 0;
  const day = t ? dayPlan(t) : [];
  const home = AWAY.has(t?.id) || homeOnly(day.map((x) => x.id));
  const planned = ({ slot, id, rotated }) => {
    const entry = entryFor(id, slot, slotSets(id, slot, adviceFor(id, attacks)), attacks, home);
    if (entry.goal === "attack") attacks += 1;
    return { ...entry, ...(rotated ? { rotated } : {}) };
  };
  state.active = {
    id: `app-${Date.now().toString(36)}`, start: localIso(new Date()), template: t?.id ?? null, name: t?.name ?? "Workout",
    exercises: day.map(planned),
    rest: null,
  };
  // The clocks of the template's cardio stand at zero until they are started.
  const now = Date.now();
  if (t?.cardio?.length) state.active.cardio = t.cardio.map(({ kind, at }, i) => ({ id: now + i, kind, start: now, end: now, at }));
  state.active.focus = firstOpen();
  await saveActive();
}

const firstOpen = (from = 0) => firstOpenIn(state.active.exercises, from);

/** Whether the workout follows a built-in day (or none), whose choices are adaptive and whose
 *  changes are stored as per-slot overrides. A template of the user's own is stored only by
 *  Save as template and Update template. */
export const adaptive = () => !template(state.active.template)?.custom;

/**
 * Set the weights of an entry's open working sets from its plan and its logged sets. Each logged
 * set with RIR adjusts the open sets after it (see nextSetWeight), in order, so logging and
 * undoing sets give the same weights. An exercise in maintenance keeps its plan.
 * Open finisher sets follow the last working set. Sets whose weight was edited keep it.
 */
function replan(entry) {
  setReserve(entry);
  const ex = exercise(entry.ex);
  const range = targetFor(entry.ex);
  // A plan with less in reserve than the target does not make the next sets lighter when it is met.
  const target = { ...range, rir: [Math.min(range.rir[0], entry.plan?.rir ?? range.rir[0]), range.rir[1]] };
  const work = entry.sets.filter(isWorking);
  for (const s of work) if (!s.done && !s.edited) s.kg = s.planKg ?? s.kg;
  if (entry.goal && entry.goal !== "maintain") work.forEach((done, i) => {
    if (!done.done) return;
    for (const later of work.slice(i + 1)) {
      if (later.done || later.edited) continue;
      later.kg = nextSetWeight({ ex, target, done, plannedReps: done.planReps ?? done.reps, next: later, bodyweight: bodyweight() });
    }
  });
  const base = work.at(-1);
  if (!base) return;
  const planned = finisherSets(entry.finisher, base.kg, base.planReps ?? base.reps, ex);
  entry.sets.filter((x) => x.type).forEach((s, i) => {
    if (!s.done && !s.edited && planned[i]) s.kg = planned[i].kg;
  });
}

/**
 * Change the goal of entry e for today: "maintain", or the entry's push (see goalParts). The sets that are
 * neither logged nor typed in get the new plan, and so do the warm-ups while none of them is.
 */
export async function setGoal(e, goal) {
  const entry = state.active.exercises[e], ex = exercise(entry.ex);
  const advice = adviceFor(entry.ex, attacksToday(e));
  Object.assign(entry, { goal, push: entry.push ?? advice.push });
  const untouched = (s) => !s.done && !s.edited && !s.repsEdited && !s.distEdited;
  if (isSprint(ex)) {
    const slot = template(state.active.template)?.slots.find((s) => s.id === entry.slot);
    const n = slot ? slotSets(entry.ex, slot, { ...advice, goal }) : usualSets(entry.ex, goal, advice), work = () => entry.sets.filter(isWorking);
    while (work().length < n) addWorkingSet(entry, () => ({ ...entryFor(entry.ex, null, 1).sets[0] }));
    while (work().length > n && untouched(work().at(-1))) entry.sets.splice(entry.sets.indexOf(work().at(-1)), 1);
  }
  const work = entry.sets.filter(isWorking);
  const plan = planFor(entry.ex, work.length, goal, advice);
  work.forEach((s, i) => {
    if (s.done) return;
    const { kg, reps } = plan.sets[i];
    if (!s.edited) Object.assign(s, { kg, planKg: kg });
    if (!s.repsEdited) Object.assign(s, { reps, planReps: reps });
    if (!s.rirEdited) s.rir = plan.rir;
  });
  entry.plan = planParts(plan);
  const warm = entry.sets.filter((s) => s.warmup);
  if (warm.length && warm.every(untouched) && work.length) {
    entry.sets = [...warmupsFor(entry.ex, work[0].kg), ...entry.sets.filter((s) => !s.warmup)];
  }
  replan(entry);
  state.active.focus = firstOpen(state.active.focus?.e ?? e);
  await saveActive();
}

/** Turn the warm-up sets of entry e on or off, and store the choice as the exercise's own value (see setTrainingValue). */
export async function setWarmups(e, on) {
  const entry = state.active.exercises[e];
  const first = entry.sets.find(isWorking);
  entry.warmup = on;
  entry.sets = entry.sets.filter((x) => !x.warmup || x.done);
  if (on && !entry.sets.some((x) => x.warmup)) {
    entry.sets.unshift(...warmupsFor(entry.ex, first?.kg));
  }
  state.active.focus = firstOpen(e);
  await setTrainingValue("exercise", entry.ex, "warmup", on);
  await saveActive();
}

/**
 * Make set s of entry e a working set (""), a warm-up, a drop set or a myo-reps mini-set. A drop
 * set or myo-reps mini-set is the exercise's finisher: the exercise keeps the type of its first
 * such set, and a built-in day's slot stores it, so that the next workout plans the same finisher.
 */
export async function setType(e, s, type) {
  const entry = state.active.exercises[e];
  const set = entry.sets[s];
  delete set.warmup;
  delete set.type;
  // A warm-up on another exercise becomes a set of this one, with the weight of its working sets.
  if (set.as && type !== "warmup") {
    delete set.as;
    set.kg = entry.sets.find((x) => x !== set && isWorking(x))?.kg ?? 0;
  }
  if (type === "warmup") Object.assign(set, { warmup: true, rir: null });
  else if (type) Object.assign(set, { type, rir: 0 });
  else if (!byDistance(exercise(entry.ex))) set.rir ??= targetFor(entry.ex).rir[0];
  entry.finisher = entry.sets.find((x) => x.type)?.type ?? "";
  replan(entry);
  setSlotOption(state.active.template, entry.slot, "finisher", entry.finisher);
  await saveProgram();
  await saveActive();
}

/**
 * Log set s of entry e with the shown values, adjust the remaining sets, choose the next set
 * and start the rest period (see afterSet for the rules).
 */
export async function logSet(e, s) {
  const entry = state.active.exercises[e];
  entry.sets[s].done = true;
  replan(entry);
  const { settings } = state;
  const next = afterSet(state.active.exercises, e, s, { warmup: settings.restWarmup, superset: settings.restSuperset, of: restFor });
  state.active.focus = next.focus;
  state.active.rest = { endsAt: Date.now() + next.rest * 1000, total: next.rest };
  restChanged();
  await saveActive();
}

/** Mark a logged set as not done again; the open sets after it return to their plan. */
export function undoSet(e, s) {
  const entry = state.active.exercises[e];
  entry.sets[s].done = false;
  replan(entry);
  Object.assign(state.active, { focus: { e, s }, rest: null });
  return saveActive();
}

/** Type a weight or reps value into set s of entry e (see carryDown) and recompute the open sets. */
export function editSet(e, s, field, value) {
  carryDown(state.active.exercises[e].sets, s, field, value);
  return setEdited(e);
}

/** Recompute the open sets after an edit of a logged set. */
export function setEdited(e) {
  replan(state.active.exercises[e]);
  return saveActive();
}

/** Whether a set is a working set: not a warm-up and not part of a finisher. */
export const isWorking = (set) => !set.warmup && !set.type;
/** Number of working sets of an entry. */
export const workingSets = (entry) => entry.sets.filter(isWorking).length;

/** Add a working set to an entry, after its last one and before the finisher sets. `make` returns
 *  the set, given the one to copy the weight and reps from. */
export function addWorkingSet({ sets }, make) {
  const near = sets.findLast(isWorking) ?? sets.at(-1);
  const last = near?.as ? { kg: 0 } : near;
  sets.splice(sets.findLastIndex((x) => !x.type) + 1, 0, make({ kg: last?.kg, reps: last?.reps ?? 8, rir: last?.rir, ...(last?.dist ? { dist: last.dist } : {}) }));
}

/** The layout of an entry as a slot: its working sets (three when it has none), its finisher and
 *  its superset link. */
export const entryLayout = (entry) => ({ id: entry.slot, sets: workingSets(entry) || 3, finisher: entry.finisher ?? "", superset: entry.superset });

/** Replace entry e by exercise id in the same layout (see entryLayout). Its warm-ups, weights and
 *  reps are planned for the new exercise. */
export function swapExercise(e, id) {
  const layout = entryLayout(state.active.exercises[e]);
  state.active.exercises[e] = entryFor(id, layout, layout.sets, attacksToday(e));
  state.active.focus = firstOpen(e);
  return saveActive();
}

/** Move the item at position `from` of the list of exercises and cardio (see mixedList) to `to`. */
export async function moveInWorkout(from, to) {
  const a = state.active;
  const list = mixedList(a);
  const { e } = list[from];
  list.splice(to, 0, ...list.splice(from, 1));
  const cardio = a.cardio ?? [];
  let before = 0;
  const placed = [];
  for (const x of list) {
    if (x.c == null) before += 1;
    else placed.push({ ...cardio[x.c], at: before });
  }
  a.cardio = placed;
  if (e != null) await moveExercise(e, list.filter((x) => x.e != null).findIndex((x) => x.e === e));
  await saveActive();
}

/** Move the exercise at position `from` to position `to`. Superset links that the move would split or tangle are cleared. */
export async function moveExercise(from, to) {
  if (from === to) return;
  const list = state.active.exercises;
  const focused = list[state.active.focus?.e];
  moveLinked(list, from, to);
  if (focused) state.active.focus.e = list.indexOf(focused);
  await storeSupersets();
  await saveActive();
}

export function addExercise(id) {
  state.active.exercises.push(entryFor(id, null));
  state.active.focus ??= firstOpen(state.active.exercises.length - 1);
  return saveActive();
}

export function removeExercise(e) {
  const list = state.active.exercises;
  for (const c of state.active.cardio ?? []) if (c.at > e) c.at -= 1;
  removeLinked(list, e);
  state.active.focus = list.length ? firstOpen(Math.min(e, list.length - 1)) : null;
  return saveActive();
}

export function addSet(e) {
  const entry = state.active.exercises[e];
  if (!entry.sets.length && byDistance(exercise(entry.ex))) state.active.exercises[e].sets = entryFor(entry.ex, null, 1).sets;
  else addWorkingSet(entry, ({ kg = null, reps, rir, dist }) => (
    { kg, planKg: kg, reps, planReps: reps, ...(dist ? { dist, planDist: dist } : {}), rir: dist ? null : rir ?? 1, done: false }));
  setReserve(entry);
  state.active.focus = firstOpen(e);
  return saveActive();
}

export function removeSet(e, s) {
  const entry = state.active.exercises[e];
  entry.sets.splice(s, 1);
  replan(entry);
  state.active.focus = firstOpen(e);
  return saveActive();
}

/** Link entry e with the next entry as a superset, or unlink it (see toggleLink). The link is
 *  stored in the training day too. */
export async function toggleSuperset(e) {
  toggleLink(state.active.exercises, e);
  await storeSupersets();
  await saveActive();
}

/** Store the supersets of the workout in the slots of a built-in day, so the next workout of
 *  that day pairs the same exercises. */
async function storeSupersets() {
  const list = state.active.exercises;
  const t = state.active.template && template(state.active.template);
  if (!t || t.custom) return;
  for (const slot of t.slots) setSlotOption(t.id, slot.id, "superset", list.some((x) => x.slot === slot.id && x.superset));
  await saveProgram();
}

const templateItems = () => mixedList(state.active).map(({ e, c }) => {
  if (e == null) return { cardio: state.active.cardio[c].kind };
  const x = state.active.exercises[e];
  return { ex: x.ex, sets: workingSets(x), superset: x.superset, finisher: x.finisher ?? "", slot: x.slot };
});
/** Give the exercises of the workout the slots of the template made from them. */
const takeSlots = (own) => own.slots.filter((s) => s.ex).forEach((slot, i) => { state.active.exercises[i].slot = slot.id; });

/** Save the current exercises as a new template and continue the workout as that template. */
export async function saveAsTemplate(name) {
  const a = state.active;
  const id = createTemplate(name, templateItems());
  takeSlots(ownTemplate(id));
  Object.assign(a, { template: id, name });
  await saveProgram();
  await saveActive();
}

/** Make the user's template of this workout match its current exercises and sets. */
export async function updateTemplate() {
  const own = ownTemplate(state.active.template);
  setTemplateSlots(own, templateItems());
  takeSlots(own);
  await saveProgram();
  await saveActive();
}

/** Store the logged sets as a session. */
export async function finishWorkout() {
  const a = state.active;
  const exercises = a.exercises
    .map((x) => ({ ex: x.ex, slot: x.slot, ...(x.goal ? { goal: x.goal } : {}), ...(x.note ? { note: x.note } : {}),
      sets: x.sets.filter((s) => s.done).map(({ kg, reps, dist, rir, warmup, type, as }) => ({
        kg: kg ?? 0, reps, ...(dist ? { dist } : {}), ...(rir != null && !warmup ? { rir } : {}), ...(warmup ? { warmup, ...(as ? { as } : {}) } : {}), ...(type ? { type } : {}) })) }))
    .filter((x) => x.sets.length);
  const cardio = cleanCardio((a.cardio ?? []).map((c) => ({ kind: c.kind, min: minutesOf(c), bpm: c.bpm, floors: c.floors })));
  const session = { id: a.id, start: a.start, name: a.name, template: a.template,
    durationMin: Math.round((Date.now() - new Date(a.start)) / 60000), source: "app", ...(cardio.length ? { cardio } : {}), exercises };
  const logged = exercises.length || cardio.length;

  splitWeighted([session]);
  if (logged) await saveSessions([session]);
  state.active = null;
  await saveActive();
  return logged ? session : null;
}

export async function discardWorkout() {
  state.active = null;
  await saveActive();
}

/** Local time as an ISO string without zone, matching the imported sessions. */
export const localIso = (d) => new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 19);
