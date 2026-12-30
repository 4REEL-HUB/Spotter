// The workout screen: one card per exercise with its sets, its alternatives and any proposed
// change, and what to add (see suggest.js): in an empty workout the favorites above the cards, and in
// every adaptive one a stack of suggestions below them. Cardio has cards of its own (see cardio.js).
//
// A set row shows its type (W, a number, D or M; tapping it opens a picker of the types), its
// reps and weight as fields to type in, its RIR (tapping it opens a picker of 0 to 4+), and a
// check mark that logs or undoes the set. Swiping a row to the left reveals Delete. Nothing in a
// card expands or collapses while you train, so rows stay where they are. Tapping the exercise's
// name drops down its alternatives; everything else about an exercise sits in its ⋯ menu.
//
// A workout of a built-in day is adaptive and shows proposed changes and suggestions. A workout
// of the user's own template shows neither (see adaptive in workout.js).

import { state, freshSince, exercise, bodyweight, setWeight, saveActive, saveProgram } from "../state.js";
import { template, targetFor, alternativeSections, proposeChange, plainBodyweight, favorites, slotLabel, SET_TYPES, SET_TYPE_LABEL } from "../program.js";
import { beatsE1rm } from "../history.js";
import { since as entriesSince, backOnTop as isBackOnTop } from "../goal.js";
import { WEEKLY_SETS_GUIDE, weekCard } from "./muscles.js";
import { favoritesHtml, deckHtml } from "./suggest.js";
import { cardioCard, cardioButtons } from "./cardio.js";
import { mixedList } from "../cardio.js";
import { HOLDS, adviceFor, setGoal, logSet, undoSet, editSet, setEdited, setType, setWarmups, addSet, removeSet, removeExercise, swapExercise, addExercise, toggleSuperset,
  moveInWorkout, saveAsTemplate, updateTemplate, finishWorkout, discardWorkout, localIso, adaptive } from "../workout.js";
import { isUntouched } from "../carry.js";
import { isSprint, isCarry, byDistance, bodyOnly } from "../library.js";
import { actions, ask, cap, choose, dropdown, esc, fmtKg, fmtLoad, onOther, ago, plural, since, setsText, icon, toast, linkButton } from "../ui.js";
import { openSheet, closeSheet } from "./sheet.js";
import { confetti } from "../confetti.js";
import { explode } from "../explosion.js";
import { backOnTop, stopBackOnTop } from "../back-on-top.js";
import { starMark } from "./star.js";

const today = () => localIso(new Date()).slice(0, 10);

export function workoutView() {
  const a = state.active;
  if (!a) {
    location.hash = "#today";
    return { title: "", body: "" };
  }
  const list = a.exercises;
  const items = mixedList(a);
  const cards = items.map(({ e, c }, i) => (e == null ? cardioCard(c) : card(list[e], e) + (items[i + 1]?.e != null ? supersetButton(e) : ""))).join("");
  const free = !a.template;
  const weighed = state.weights[today()]?.kg;
  const body = `
    <label class="bw-row">
      <span class="grow small muted">Bodyweight today (optional)</span>
      <input class="num" inputmode="decimal" placeholder="${fmtKg(bodyweight())}" value="${weighed ?? ""}" data-change="bw-today">
      <span class="small muted">kg</span>
    </label>
    ${free ? favoritesHtml() : ""}
    ${cards}
    ${adaptive() ? deckHtml({ below: free ? Infinity : WEEKLY_SETS_GUIDE / 2, bodyweightOnly: !free && bodyweightOnly() }) : ""}
    <button class="btn block" style="margin-top:12px" data-key="add-exercise" data-stay data-action="add-exercise">+ Add exercise</button>
    <div class="eyebrow section-title" data-key="cardio-title">Add cardio</div>
    ${cardioButtons()}
    ${free ? weekCard(new Date(), true) : ""}
    <div class="row text-actions" data-key="text-actions">
      ${!items.length ? "" : template(a.template)?.custom
        ? `<button class="link" data-action="update-template">Update template</button>`
        : `<button class="link" data-action="save-template">Save as template</button>`}
      <span class="grow"></span>
      <button class="link danger" data-action="discard">Discard workout</button>
    </div>`;
  return {
    title: a.name, mainClass: "workout", body,
    right: `<span class="small muted num" id="elapsed"></span><button class="btn small primary" data-action="finish">Finish</button>`,
  };
}

/** A tap on the top bar, anywhere but on its button. */
actions.minimize = () => {
  location.hash = "#today";
  return "keep";
};

actions["move-ex"] = ({ from, to }) => moveInWorkout(+from, +to);

const LABEL = { warmup: "W", drop: "D", myo: "M" };
const typeOf = (set) => (set.warmup ? "warmup" : set.type ?? "");

function card(entry, e) {
  const ex = exercise(entry.ex);
  const target = targetFor(entry.ex);
  const slot = template(state.active.template)?.slots.find((s) => s.id === entry.slot);
  const work = entry.sets.filter((s) => !s.warmup && !s.type).length;
  const last = state.index.get(entry.ex)?.at(-1);
  const sprint = isSprint(ex), carry = isCarry(ex);
  let n = 0;
  const rows = entry.sets.map((set, s) => {
    const type = typeOf(set);
    const next = state.active.focus?.e === e && state.active.focus?.s === s;
    const field = (name, value, label) => `<input class="cell num ${isUntouched(set, name) ? "fresh" : ""}" inputmode="decimal" enterkeyhint="done" value="${value ?? ""}"
      placeholder="${{ kg: "kg", reps: "reps", dist: carry ? "steps" : "m" }[name]}" aria-label="${label}" data-change="set-field" data-e="${e}" data-s="${s}" data-field="${name}">`;
    return `
      <div class="set ${type ? `t-${type}` : ""} ${set.done ? "done" : ""} ${next ? "next" : ""}" data-swipe>
        <button class="set-type" data-action="set-type" data-e="${e}" data-s="${s}" aria-label="Change set type">${LABEL[type] ?? ++n}</button>
        ${carry ? `${field("dist", set.dist, "Steps")}<span class="times">×</span>${field("kg", set.kg == null ? null : fmtKg(set.kg), "Weight in kg")}<span></span>` : sprint ? `${field("dist", set.dist, "Distance in meters")}<span class="unit">m</span>` : `${field("reps", set.reps, "Reps")}${bodyOnly(ex) && !set.kg ? `<span class="unit two">${HOLDS.has(entry.ex) ? "sec" : "reps"}</span>` : `<span class="times">×</span>${field("kg", set.kg == null ? null : fmtLoad(set.kg, set.as ? null : ex), ex.load === "add" && !set.as ? "Added weight in kg" : "Weight in kg")}`}
        ${set.as ? `<span class="on-other">${esc(onOther(exercise(set.as).name))}</span>` : type ? "<span></span>" : `<button class="rir-btn" data-action="rir-step" data-e="${e}" data-s="${s}">RIR ${set.rir ?? "–"}${set.rir === 4 ? "+" : ""}</button>`}`}
        <button class="tick" data-action="tick" data-e="${e}" data-s="${s}" aria-label="${set.done ? "Undo set" : "Log set"}">${set.done ? icon.check : ""}</button>
        <button class="swipe-del" data-action="remove-set" data-e="${e}" data-s="${s}">Delete</button>
      </div>`;
  }).join("");
  return `
    <section data-key="ex-${entry.ex}" class="ex-card ${entry.superset || state.active.exercises[e - 1]?.superset ? "superset" : ""}">
      <div class="ex-head">
        <div class="row" style="gap:8px">
          <button class="grip" data-drag=".ex-card" data-drag-action="move-ex" aria-label="Drag to reorder">${icon.grip}</button>
          <div class="eyebrow grow">${esc(slot?.name ? slotLabel(slot, entry.ex) : ex.muscle)} · ${sprint ? plural(work, "sprint") : carry ? plural(work, "set") : `${work} sets · ${target.reps.join("–")} reps @ RIR ${entry.plan?.allOut ? entry.plan.rir : target.rir.join("–")}`}</div>
          <button class="icon-btn" data-action="ex-menu" data-e="${e}" aria-label="Exercise options">${icon.more}</button>
        </div>
        <div class="row name-row">${starMark(entry.ex)}<button class="name" data-action="alts" data-e="${e}">${esc(ex.name)} ${icon.down}</button></div>
        <div class="last">${last ? `${ago(last.date)}: ${esc(setsText(last.sets, ex))}` : "No history yet"}</div>
        ${last ? goalSwitch(entry, e) : ""}
        ${reasonHtml(entry, last)}
        ${changeHint(entry, e, slot)}
      </div>
      ${carry && work ? `<div class="set-head small muted" aria-hidden="true"><span></span><span>steps</span><span></span><span>kg</span></div>` : ""}
      ${rows}
      <div class="row add-row"><button class="add-set" data-action="add-set" data-e="${e}">+ ${sprint ? "Sprint" : "Set"}</button>
        ${sprint || carry || HOLDS.has(entry.ex) ? "" : `<span class="total-reps small muted num" data-total="${e}">${totalReps(entry)}</span>`}</div>
      ${entry.note ? `<div class="small muted" style="padding:0 16px 14px">${esc(entry.note)}</div>` : ""}
    </section>`;
}

/** The reps of the working sets logged so far, out of all that are planned. */
function totalReps(entry) {
  const work = entry.sets.filter((s) => !s.warmup && !s.type);
  const sum = (sets) => sets.reduce((a, s) => a + (s.reps || 0), 0);
  const done = work.filter((s) => s.done);
  return done.length === work.length ? `<b>${sum(work)}</b> reps in total` : `<b>${sum(done)}</b> of ${sum(work)} reps`;
}

const PUSH_LABEL = { attack: "Attack", comeback: "Back on top" };
const pushOf = (entry) => entry.push ?? adviceFor(entry.ex)?.push ?? "attack";
const pushed = (entry) => Boolean(entry.goal) && entry.goal !== "maintain";

/** The slide switch between maintaining an exercise and the step up that is possible now (see goal.js). */
function goalSwitch(entry, e) {
  const label = PUSH_LABEL[pushOf(entry)];
  return `<button class="goal ${pushed(entry) ? "attack" : ""}" role="switch" aria-checked="${pushed(entry)}" aria-label="${label}" data-action="goal" data-e="${e}"><span>Maintenance</span><span>${label}</span></button>`;
}

/** What the plan does with last time, and then what to do in the last set of an attack, or else while the goal is the
 *  advised one, why. */
function reasonHtml({ plan, goal, advised, why }, last) {
  if (!last) return plan.reason ? `<div class="reason mode-${plan.mode}">${esc(plan.reason)}</div>` : "";
  const what = plan.reason ? `<span class="mode-${plan.mode}">${esc(plan.reason)}</span>` : "Same as last time";
  return `<div class="reason muted">${what}${plan.allOut ? ` · last set: as many as you can` : why && goal === advised ? ` · ${esc(why)}` : ""}</div>`;
}

const inWorkout = () => state.active.exercises.map((x) => x.ex);
const bodyweightOnly = () => state.active.exercises.length > 0 && state.active.exercises.every((x) => plainBodyweight(x.ex));

/** The exercise this one replaced in a rotation (see dayPlan), with Undo, or else a change of
 *  exercise that is due (see proposeChange) with Switch and Keep. A workout of plain bodyweight
 *  exercises counts as training at home. */
function changeHint(entry, e, slot) {
  if (entry.rotated) {
    const { from, why } = entry.rotated;
    return `
    <div class="proposal row">
      <div class="grow small">Replaces <b>${esc(exercise(from).name)}</b>: ${esc(why[0].toLowerCase() + why.slice(1))}.</div>
      <button class="btn small" data-action="unrotate" data-e="${e}">Undo</button>
    </div>`;
  }
  const change = adaptive() && proposeChange(entry.ex, slot, inWorkout(), { bodyweightOnly: bodyweightOnly() });
  if (!change) return "";
  return `
    <div class="proposal">
      <div class="small">${esc(change.why)}. Try <b>${esc(exercise(change.to).name)}</b>?</div>
      <div class="row"><button class="btn small primary" data-action="alt" data-e="${e}" data-id="${change.to}">Switch</button>
        <button class="btn small" data-action="keep" data-e="${e}">Keep</button></div>
    </div>`;
}

const supersetButton = (e) => linkButton(state.active.exercises[e].superset, `data-action="superset" data-e="${e}"`, `link-${state.active.exercises[e].ex}`);

const setAt = ({ e, s }) => state.active.exercises[+e].sets[+s];
/** Save an edit of a set; an edit of a logged set also replans the open sets after it. */
const saved = (d) => (setAt(d).done ? setEdited(+d.e) : saveActive());
const input = (e, s, field) => document.querySelector(`[data-change="set-field"][data-e="${e}"][data-s="${s}"][data-field="${field}"]`);

/** Show the weights and reps of an exercise's sets in their fields without redrawing the screen,
 *  so the field being typed in keeps the keyboard. */
function showValues(e) {
  state.active.exercises[e].sets.forEach((set, s) => {
    for (const [field, value] of [["kg", set.kg == null ? "" : fmtLoad(set.kg, set.as ? null : exercise(state.active.exercises[e].ex))], ["reps", set.reps], ["dist", set.dist]]) {
      const el = input(e, s, field);
      if (!el) continue;
      if (el !== document.activeElement) el.value = value;
      el.classList.toggle("fresh", isUntouched(set, field));
    }
  });
  const total = document.querySelector(`[data-total="${e}"]`);
  if (total) total.innerHTML = totalReps(state.active.exercises[e]);
}

// The check mark logs a set with the values shown, and a second tap undoes it. A set still
// without a weight puts the cursor in its weight field instead. A set with a new best estimated
// one-rep max explodes, and one that is back at an old level gets its circle built from bricks. After a
// fresh start the old level comes before the bests since then.
actions.tick = (d, el) => {
  const set = setAt(d);
  if (set.done) {
    stopBackOnTop();
    return undoSet(+d.e, +d.s);
  }
  if (set.kg == null && !bodyOnly(exercise(state.active.exercises[+d.e].ex))) {
    input(d.e, d.s, "kg")?.focus();
    return "keep";
  }
  const { ex, sets } = state.active.exercises[+d.e];
  const logged = sets.filter((s) => s.done), entries = state.index.get(ex) ?? [];
  const beats = (list) => beatsE1rm(set, logged, list, exercise(ex), bodyweight());
  if (beats(entries)) explode(el);
  else if (isBackOnTop(set, logged, entries, exercise(ex), bodyweight(), new Date())) backOnTop(el);
  else if (beats(entriesSince(entries, freshSince(ex)))) explode(el);
  return logSet(+d.e, +d.s);
};
actions["set-type"] = async (d) => {
  const entry = state.active.exercises[+d.e];
  const current = typeOf(setAt(d)) || "work";
  const options = SET_TYPES.filter((t) => !byDistance(exercise(entry.ex)) || !t || t === "warmup").map((t) => ({ key: t || "work", label: SET_TYPE_LABEL[t || "work"], on: (t || "work") === current }));
  const pick = await choose(`Set ${+d.s + 1} of ${exercise(entry.ex).name}`, options);
  if (pick && pick !== current) return setType(+d.e, +d.s, pick === "work" ? "" : pick);
  return "keep";
};
actions["set-field"] = async (d, el) => {
  const value = parseFloat(el.value.replace(",", "."));
  if (d.field === "kg") await editSet(+d.e, +d.s, "kg", Number.isFinite(value) ? Math.max(0, value) : null);
  else if (d.field === "dist") {
    if (value >= 1) await editSet(+d.e, +d.s, "dist", Math.round(value));
  } else if (Number.isFinite(value)) await editSet(+d.e, +d.s, "reps", Math.max(0, Math.round(value)));
  showValues(+d.e);
  return "keep";
};
const RIR_LABEL = ["0 · to failure", "1 · one rep left", "2 · two reps left", "3 · three reps left", "4+ · four or more left"];

actions["rir-step"] = async (d) => {
  const set = setAt(d);
  const pick = await choose("Reps in reserve", RIR_LABEL.map((label, i) => ({ key: String(i), label, on: set.rir === i })));
  if (pick == null) return "keep";
  Object.assign(set, { rir: +pick, rirEdited: true });
  return saved(d);
};
actions.goal = ({ e }) => {
  const entry = state.active.exercises[+e];
  return setGoal(+e, pushed(entry) ? "maintain" : pushOf(entry));
};
actions["remove-set"] = ({ e, s }) => removeSet(+e, +s);
actions["add-set"] = ({ e }) => addSet(+e);
actions.superset = ({ e }) => toggleSuperset(+e);
/** A typed bodyweight in kg, with a comma or a point, or null. */
const weightFrom = (text) => {
  const kg = parseFloat(text.replace(",", "."));
  return Number.isFinite(kg) && kg > 0 ? kg : null;
};
actions["bw-today"] = (_, el) => {
  return setWeight(today(), weightFrom(el.value));
};

/** Swap entry e to another exercise, after asking when it has logged working sets. */
async function swapTo(e, id) {
  const entry = state.active.exercises[e];
  if (entry.sets.some((s) => s.done && !s.warmup)
    && !(await ask("Swap and lose the logged sets?", { ok: "Swap", danger: true }))) return;
  return swapExercise(e, id);
}

/** The alternatives of an exercise, dropped down from its name: a proposed change first, then
 *  the sections of alternativeSections, and a search of the whole library. */
actions.alts = async ({ e }, el) => {
  const entry = state.active.exercises[+e];
  const slot = template(state.active.template)?.slots.find((s) => s.id === entry.slot);
  const change = adaptive() && proposeChange(entry.ex, slot, inWorkout(), { bodyweightOnly: bodyweightOnly() });
  const item = (id) => {
    const last = state.index.get(id)?.at(-1)?.date;
    return { key: id, label: `${favorites().includes(id) ? "★ " : ""}${exercise(id).name}`, sub: `${cap(exercise(id).equipment)}${last ? ` · last ${since(last)} ago` : " · new to you"}` };
  };
  const sections = [
    ...(change ? [["Suggested", [{ ...item(change.to), sub: change.why, accent: true }]]] : []),
    ...alternativeSections(entry.ex, slot, inWorkout(), { home: bodyweightOnly() })
      .map(([title, ids]) => [title, ids.filter((id) => id !== change?.to).slice(0, 6).map(item)]),
    ["", [{ key: "search", label: "Search all exercises…" }]],
  ];
  const pick = await dropdown(el, sections.filter(([, items]) => items.length));
  if (pick === "search") return actions.swap({ e });
  if (pick) return swapTo(+e, pick);
};

/** The ⋯ menu of an exercise: its page, search for a swap, warm-up sets, note and remove. */
actions["ex-menu"] = async ({ e }) => {
  const entry = state.active.exercises[+e];
  const options = [
    { key: "details", label: "Exercise details" },
    { key: "swap", label: "Search all exercises" },
    ...(byDistance(exercise(entry.ex)) ? [] : [{ key: "warmup", label: entry.warmup === false ? "Warm-up sets: off" : "Warm-up sets: on", on: entry.warmup !== false }]),
    { key: "note", label: entry.note ? "Edit note" : "Add note" },
    { key: "remove", label: "Remove exercise", danger: true },
  ];
  const pick = await choose(exercise(entry.ex).name, options);
  if (pick === "details") {
    location.hash = `#exercise-${entry.ex}`;
    return "keep";
  }
  if (pick === "swap") return actions.swap({ e });
  if (pick === "warmup") return setWarmups(+e, entry.warmup === false);
  if (pick === "note") {
    const note = await ask("Note for this exercise", { ok: "Save", text: entry.note });
    if (note == null) return;
    entry.note = note.trim();
    return saveActive();
  }
  if (pick === "remove" && await ask("Remove from today's workout?", { ok: "Remove", danger: true })) return removeExercise(+e);
};
actions.alt = ({ e, id }) => swapTo(+e, id);
/** Back to the exercise a rotation replaced, which then stays for the weeks that Keep gives. */
actions.unrotate = async ({ e }) => {
  const { from } = state.active.exercises[+e].rotated;
  await swapTo(+e, from);
  if (state.active.exercises[+e].ex !== from) return;
  state.program.keep = { ...state.program.keep, [from]: Date.now() };
  return saveProgram();
};
actions.keep = ({ e }) => {
  state.program.keep ??= {};
  state.program.keep[state.active.exercises[+e].ex] = Date.now();
  return saveProgram();
};
actions.swap = ({ e }) => {
  const entry = state.active.exercises[+e];
  openSheet({
    title: "Swap exercise", exclude: [entry.ex],
    pick: async (id) => {
      await swapTo(+e, id);
      closeSheet();
    },
  });
};
actions["add-exercise"] = () => openSheet({
  title: "Add exercise", exclude: inWorkout(),
  pick: async (id) => { await addExercise(id); closeSheet(); },
});
actions["save-template"] = async () => {
  const name = await ask("Name of the new template", { ok: "Save", text: state.active.template ? `${state.active.name} (copy)` : "My workout" });
  if (!name?.trim()) return;
  await saveAsTemplate(name.trim());
  toast(`Saved as template "${name.trim()}"`);
};
actions["update-template"] = async () => {
  if (!(await ask(`Update template "${state.active.name}" to this workout?`, { ok: "Update" }))) return;
  await updateTemplate();
  toast("Template updated");
};
actions.finish = async () => {
  // The bodyweight of the day counts in the volume, so it is asked here once more. Left as it is, nothing changes.
  const weighed = state.weights[today()]?.kg ?? null;
  const typed = await ask("Finish workout?", { ok: "Finish",
    field: { label: "Bodyweight today (optional)", unit: "kg", value: weighed == null ? "" : fmtKg(weighed), placeholder: fmtKg(bodyweight()) } });
  if (typed == null) return;
  if (weightFrom(typed) && weightFrom(typed) !== weighed) await setWeight(today(), weightFrom(typed));
  const session = await finishWorkout();
  if (!session) {
    toast("Nothing logged, workout closed");
    location.hash = "#today";
    return;
  }
  state.ui.finished = true;
  location.hash = `#done-${session.id}`;
  confetti();
};
actions.discard = async () => {
  if (!(await ask("Discard workout and logged sets?", { ok: "Discard", danger: true }))) return;
  await discardWorkout();
  location.hash = "#today";
};
