// What to add to a workout: the favorites as buttons, and a stack of cards with exercises, favorites included.
// The top card is thrown aside to the left to skip it, or to the right to add it, and the next one lies
// under it.
//
// The stack starts with the muscles that had the fewest sets in the last 7 days and today's plan
// together, those trained longest ago first. A muscle trained yesterday comes after the
// rested ones, and one that this workout trains itself comes after everything else. All of that is within the
// split: the muscles of today's kind of day (see dayOf in program.js) come before the others. With Full Body that
// is every muscle. Calves, abs, traps and grip need
// fewer sets, so they count as having had a few more (MINOR_LEAD). Each round of cards has one exercise per muscle, the one used most. The button in the corner of a card
// changes it for the next exercise of the same muscle, round and round.

import { state, exercise, saveActive } from "../state.js";
import { LOW_PRIORITY, favorites, avoided, activeSplit, rotation, template, splitDays, dayOf, byUse, plainBodyweight } from "../program.js";
import { muscleStats, muscleShares } from "../history.js";
import { MUSCLES, MINOR_MUSCLES, isSprint } from "../library.js";
import { addExercise, removeExercise, planFor } from "../workout.js";
import { actions, ago, cap, esc, fmtKg, fmtLoad, icon, toast } from "../ui.js";
import { onPull, FLICK } from "../pull.js";
import { muscleTags } from "./library-view.js";
import { starMark } from "./star.js";

const ROUNDS = 3;
const MINOR_LEAD = 3;
const inWorkout = () => state.active.exercises.map((x) => x.ex);

/** The favorites that can be added: known exercises that the user does not avoid. */
const usable = () => favorites().filter((id) => exercise(id) && exercise(id).muscle !== "other" && !avoided(id));

/** The favorites as buttons. Each adds its exercise, and takes it out again while none of its sets is logged. */
export function favoritesHtml() {
  const list = usable();
  if (!list.length) return "";
  return `
    <div class="eyebrow section-title" data-key="favorites-title">Favorites</div>
    <div class="favorites" data-key="favorites">${list.map((id) => {
      const added = inWorkout().includes(id);
      const [first] = planFor(id, 3).sets;
      return `<button class="btn ${added ? "added" : ""}" data-action="add-favorite" data-id="${id}" aria-pressed="${added}"><span>${starMark(id)} ${esc(exercise(id).name)}</span>
        <span class="small muted num">${added ? "Added" : first.kg == null ? "New" : isSprint(exercise(id)) ? `${first.dist} m` : first.dist ? `${first.dist} steps × ${fmtKg(first.kg)} kg` : first.kg ? `${first.reps} × ${fmtLoad(first.kg, exercise(id))} kg` : `${first.reps} reps`}</span></button>`;
    }).join("")}</div>`;
}

/** Today's kind of day within the active split, as {name, muscles}: that of the training day of the workout, or the
 *  one that an improvised workout amounts to. */
function today(stats) {
  const days = splitDays(rotation().map(template), state.library);
  const chosen = days.find((d) => d.id === state.active.template);
  if (chosen) return chosen;
  // A muscle trained today or yesterday weighs more than any number of sets.
  const load = (m) => (stats.get(m)?.sets7 ?? 0) + ((stats.get(m)?.daysSince ?? 9) <= 1 ? 20 : 0);
  return dayOf(days, inWorkout().map((id) => exercise(id).muscle).filter((m) => MUSCLES.includes(m)), load);
}

/** The suggestions, first one first, as {id, why, others}, where `others` tells whether its muscle has more to change to. With `below`, only for muscles under that many sets. */
export function suggestions({ below = Infinity, bodyweightOnly = false } = {}) {
  const stats = muscleStats(state.sessions, state.library, new Date());
  const planned = new Map(), logged = new Map(), direct = new Set();
  for (const x of state.active.exercises) {
    for (const [m, share] of muscleShares(x.ex, state.library)) {
      const work = x.sets.filter((s) => !s.warmup);
      planned.set(m, (planned.get(m) ?? 0) + share * work.length);
      logged.set(m, (logged.get(m) ?? 0) + share * work.filter((s) => s.done).length);
      if (share >= 1 && work.length) direct.add(m);
    }
  }
  const day = today(stats);
  const muscles = [...MUSCLES, ...MINOR_MUSCLES].map((m) => {
    const s = stats.get(m), now = planned.get(m) ?? 0;
    return { m, sets7: (s?.sets7 ?? 0) + (logged.get(m) ?? 0), direct: direct.has(m), fits: day.muscles.has(m), sets: (s?.sets7 ?? 0) + now, need: (s?.sets7 ?? 0) + now + (MINOR_MUSCLES.includes(m) ? MINOR_LEAD : 0), last: s?.last, days: s?.daysSince ?? Infinity, tired: direct.has(m) || (s?.daysSince ?? 9) <= 1 };
  }).filter((x) => x.sets < below).sort((a, b) => a.tired - b.tired || a.need - b.need || (a.days === b.days ? 0 : b.days - a.days));
  const out = inWorkout();
  const skipped = state.active.skipped ?? [];
  const order = byUse();
  const lists = muscles.map((x) => [x, [...state.library.exercises.values()]
    .filter((e) => e.muscle === x.m && !isSprint(e) && !avoided(e.id) && !out.includes(e.id) && (!bodyweightOnly || plainBodyweight(e.id)))
    .map((e) => e.id).sort(order)]);
  // One with a low priority comes third in its muscle at the earliest.
  for (const [, ids] of lists) for (const id of ids.filter((x) => LOW_PRIORITY.has(x))) {
    ids.splice(ids.indexOf(id), 1);
    ids.splice(2, 0, id);
  }
  // An exercise that was changed for another goes to the end of its muscle.
  for (const [, ids] of lists) for (const id of state.active.swapped ?? []) if (ids.includes(id)) ids.push(...ids.splice(ids.indexOf(id), 1));
  const why = ({ m, sets7, last }) => `${cap(m)}: ${sets7 ? `${fmtKg(sets7)} ${sets7 === 1 ? "set" : "sets"} in 7 days` : last ? `last trained ${ago(last)}` : "not trained yet"}`;
  const rounds = (of) => Array.from({ length: ROUNDS }, (_, r) => of.filter(([, ids]) => ids[r]).map(([x, ids]) => ({ id: ids[r], why: why(x), others: ids.slice(r + 1).some((id) => !skipped.includes(id)) }))).flat();
  const part = (fits, direct) => rounds(lists.filter(([x]) => x.fits === fits && x.direct === direct));
  return [...part(true, false), ...part(true, true), ...part(false, false), ...part(false, true)]
    .filter(({ id }) => !skipped.includes(id));
}

const cardHtml = ({ id, why, others }, top) => {
  const e = exercise(id), last = state.index.get(id)?.at(-1)?.date;
  return `
  <article class="deck-card ${top ? "top" : ""}" data-key="deck-${id}" data-id="${id}" ${top ? "" : `aria-hidden="true" inert`}>
    <div>
      ${others ? `<button class="icon-btn deck-other" data-action="suggest-other" data-id="${id}" aria-label="Another exercise for ${esc(e.muscle)}">${icon.other}</button>` : ""}
      <div class="small muted">${esc(why)}</div>
      <h2>${starMark(id)} ${esc(e.name)}</h2>
      <div class="small muted">${esc(cap(e.equipment))} · ${last ? ago(last) : "new to you"}</div>
      ${muscleTags(id)}
    </div>
    <div class="row"><button class="btn grow" data-action="suggest-skip" data-id="${id}">Skip</button>
      <button class="btn primary grow" data-action="suggest-add" data-id="${id}">Add</button></div>
  </article>`;
};

export function deckHtml(options) {
  const list = suggestions(options);
  if (!list.length && !state.active.skipped?.length) return "";
  return `
    <div class="row section-title" data-key="deck-title"><div class="eyebrow grow">Suggestions · ${esc(today(muscleStats(state.sessions, state.library, new Date())).name)}</div>
      <button class="deck-reset" data-action="suggest-again" aria-label="Start the suggestions over">${icon.reset}</button></div>
    <div class="deck" data-key="deck" data-stay>${list.length ? cardHtml(list[1] ?? list[0], false).repeat(list[1] ? 1 : 0) + cardHtml(list[0], true)
      : `<div class="deck-card done muted">That was all of them.</div>`}</div>`;
}

const turn = (x) => `translateX(${x}px) rotate(${Math.max(-12, Math.min(12, x / 18))}deg)`;

/** Throw a copy of the card off the screen, to the right (side 1) or the left (-1), on from where the
 *  finger let go and at its speed. */
function toss(card, side) {
  if (!card || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const from = Number(card.dataset.x ?? 0), speed = Math.max(1.6, Math.abs(Number(card.dataset.speed ?? 0)));
  const transform = card.style.transform;
  card.style.transform = "";
  const box = card.getBoundingClientRect();
  const copy = card.cloneNode(true);
  copy.classList.add("tossed");
  if (side > 0) copy.style.setProperty("--add", 1);
  Object.assign(copy.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px`, transform });
  document.body.append(copy);
  const to = side * (innerWidth + 80);
  copy.animate([{ transform: turn(from) }, { transform: turn(to) }], { duration: Math.min(280, Math.abs(to - from) / speed), easing: "ease-in", fill: "forwards" })
    .finished.catch(() => {}).then(() => copy.remove());
}

async function add(id) {
  await addExercise(id);
  toast(`Added ${exercise(id).name}`);
}
actions["add-favorite"] = async ({ id }) => {
  const e = inWorkout().indexOf(id);
  if (e < 0) return add(id);
  if (state.active.exercises[e].sets.some((s) => s.done)) {
    toast(`${exercise(id).name} has logged sets`);
    return "keep";
  }
  await removeExercise(e);
  toast(`Removed ${exercise(id).name}`);
};
actions["suggest-add"] = ({ id }, el) => {
  toss(el.closest(".deck-card"), 1);
  return add(id);
};
actions["suggest-skip"] = ({ id }, el) => {
  toss(el.closest(".deck-card"), -1);
  (state.active.skipped ??= []).push(id);
  return saveActive();
};
/** Change the top card for the next exercise of the same muscle. */
actions["suggest-other"] = async ({ id }) => {
  state.active.swapped = [...(state.active.swapped ?? []).filter((x) => x !== id), id];
  await saveActive();
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
    requestAnimationFrame(() => document.querySelector("#app .deck-card.top > div")?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160, easing: "ease-out" }));
  }
};
actions["suggest-again"] = () => {
  state.active.skipped = [];
  state.active.swapped = [];
  return saveActive();
};

// A card follows the finger sideways. Let go in motion, it goes the way it is thrown. Let go at rest, it
// goes only when it was pulled far out, by the share FAR of its width, and slides back otherwise.
const FAR = 0.45;
const top = () => document.querySelector("#app .deck-card.top");
onPull(document, "#app .deck-card.top", 0, {
  move: (x) => {
    const card = top();
    if (!card) return;
    card.style.transform = turn(x);
    // The green outline of a card on its way to be added.
    card.style.setProperty("--add", Math.max(0, Math.min(1, x / (card.offsetWidth * FAR))));
  },
  end: (x, speed) => {
    const card = top();
    if (!card) return;
    const side = Math.sign(x);
    if (Math.abs(x) > card.offsetWidth * FAR || (speed * side > FLICK && Math.abs(x) > 20)) {
      Object.assign(card.dataset, { x, speed });
      return card.querySelector(`[data-action="suggest-${side > 0 ? "add" : "skip"}"]`).click();
    }
    card.style.transform = "";
    card.style.removeProperty("--add");
    card.animate([{ transform: turn(x) }, { transform: "none" }], { duration: 150, easing: "ease-out" });
  },
}, "x");
