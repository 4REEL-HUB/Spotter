// Cardio on the screen: the buttons that start it, and its card in a workout with a running clock.

import { state, saveActive } from "../state.js";
import { startWorkout } from "../workout.js";
import { CARDIO, cleanBpm, cleanFloors, hasFloors } from "../cardio.js";
import { actions, fmtClock, icon } from "../ui.js";

/** A button per kind of cardio, which starts its clock. */
export const cardioButtons = () => `<div class="cardio-buttons" data-key="cardio-buttons">${Object.entries(CARDIO).map(([kind, label]) =>
  `<button class="btn" data-action="cardio-start" data-kind="${kind}">${label}</button>`).join("")}</div>`;

/** Whether a clock stands at zero, waiting for its start. */
const waiting = (c) => c.end === c.start;
const pauseLabel = (c) => (!c.end ? "Stop" : waiting(c) ? "Start" : "Continue");
const clock = (c) => fmtClock(((c.end ?? Date.now()) - c.start) / 1000);

/** The card of cardio i of the workout in progress, among those of the exercises. */
export function cardioCard(i) {
  const c = state.active.cardio[i];
  const bpm = `<label class="bpm">${icon.heart}<input class="num" inputmode="numeric" enterkeyhint="done" autocomplete="off" maxlength="3" placeholder="Peak bpm" aria-label="Peak heart rate in beats per minute" value="${c.bpm ?? ""}" data-change="cardio-bpm" data-i="${i}"></label>`;
  return `
  <section class="ex-card cardio" data-key="cardio-${c.id ?? i}">
    <div class="ex-head">
      <div class="row" style="gap:8px">
        <button class="grip" data-drag=".ex-card" data-drag-action="move-ex" aria-label="Drag to reorder">${icon.grip}</button>
        <div class="eyebrow grow">Cardio</div>
        <button class="icon-btn" data-action="cardio-remove" data-i="${i}" aria-label="Remove ${CARDIO[c.kind]}">✕</button>
      </div>
      <div class="name">${CARDIO[c.kind]}</div>
    </div>
    <div class="row cardio-row">
      <input class="cardio-clock num" inputmode="decimal" enterkeyhint="done" autocomplete="off" aria-label="Time" value="${clock(c)}" data-cardio="${i}" data-change="cardio-time">
      <button class="btn small ${c.end && !waiting(c) ? "" : "primary"}" data-action="cardio-pause" data-i="${i}">${pauseLabel(c)}</button>
    </div>
    <div class="row cardio-row">
      <button class="btn small" data-action="cardio-add" data-i="${i}" data-d="-15" aria-label="15 seconds less">−15 s</button>
      <button class="btn small" data-action="cardio-add" data-i="${i}" data-d="15" aria-label="15 seconds more">+15 s</button>
      ${hasFloors(c.kind) ? "" : `<span class="grow"></span>${bpm}`}
    </div>
    ${hasFloors(c.kind) ? `<div class="row cardio-row halves">
      <label class="bpm floors">${icon.stairs}<input class="num" inputmode="numeric" enterkeyhint="done" autocomplete="off" maxlength="3" placeholder="Floors" aria-label="Floors climbed" value="${c.floors ?? ""}" data-change="cardio-floors" data-i="${i}"></label>
      ${bpm}
    </div>` : ""}
  </section>`;
}

/** Show the time on the running clocks. */
export function tickCardio() {
  document.querySelectorAll("[data-cardio]").forEach((el) => {
    const c = state.active?.cardio?.[+el.dataset.cardio];
    if (c && !c.end && el.value !== clock(c)) el.value = clock(c);
  });
}

/** Start the clock of a kind of cardio, in the workout in progress or else in a new one. */
actions["cardio-start"] = async ({ kind }) => {
  const fresh = !state.active;
  if (fresh) await startWorkout(null);
  if (fresh) state.active.name = CARDIO[kind];
  const now = Date.now();
  (state.active.cardio ??= []).push({ id: now, kind, start: now, end: null, at: state.active.exercises.length });
  await saveActive();
  // It comes at the end of the list, and the page moves to it.
  if (!fresh) return void requestAnimationFrame(() => document.querySelector(`#app [data-key="cardio-${now}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" }));
  location.hash = "#workout";
  return "keep";
};
/** Seconds from a typed time: "45" is 45 minutes, and "45:30", or "45,30" on the keypad of a phone, has
 *  seconds; "1:05:00" has hours. Null when it is no time of a day at most. */
export function parseTime(text) {
  const parts = text.trim().split(/[:.,]/).map((p) => (/^\d+$/.test(p) ? Number(p) : NaN));
  if (parts.length > 3 || parts.some(Number.isNaN)) return null;
  const [min, sec = 0] = parts.length === 3 ? [parts[0] * 60 + parts[1], parts[2]] : parts;
  const all = min * 60 + sec;
  return sec < 60 && all <= 86400 ? all : null;
}
// A tap on the time pauses the clock, so that another time can be typed.
document.addEventListener("focusin", ({ target }) => {
  const c = target.matches?.("[data-cardio]") && state.active?.cardio?.[+target.dataset.cardio];
  if (!c || c.end) return;
  c.end = Date.now();
  const button = target.closest(".cardio").querySelector("[data-action=cardio-pause]");
  button.textContent = pauseLabel(c);
  button.classList.remove("primary");
  saveActive();
});
actions["cardio-time"] = ({ cardio: i }, el) => {
  const c = state.active.cardio[+i], sec = parseTime(el.value);
  if (sec != null) c.start = c.end - sec * 1000;
  return saveActive();
};
/** Pause a clock, or let it run on from the time it shows. */
actions["cardio-pause"] = ({ i }) => {
  const c = state.active.cardio[+i];
  if (c.end) Object.assign(c, { start: Date.now() - (c.end - c.start), end: null });
  else c.end = Date.now();
  return saveActive();
};
/** Move a clock by d seconds, running or not, down to zero at the lowest. */
actions["cardio-add"] = ({ i, d }) => {
  const c = state.active.cardio[+i];
  c.start = Math.min(c.end ?? Date.now(), c.start - d * 1000);
  return saveActive();
};
/** The peak heart rate, which is optional: an empty field, or no possible heart rate, takes it away. */
actions["cardio-bpm"] = ({ i }, el) => {
  const c = state.active.cardio[+i], bpm = cleanBpm(el.value);
  if (bpm) c.bpm = bpm;
  else delete c.bpm;
  el.value = bpm ?? "";
  return saveActive();
};
/** The climbed floors, which are optional like the heart rate. */
actions["cardio-floors"] = ({ i }, el) => {
  const c = state.active.cardio[+i], floors = cleanFloors(el.value);
  if (floors) c.floors = floors;
  else delete c.floors;
  el.value = floors ?? "";
  return saveActive();
};
actions["cardio-remove"] = ({ i }) => {
  state.active.cardio.splice(+i, 1);
  return saveActive();
};
