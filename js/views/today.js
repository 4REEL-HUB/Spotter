// Today: the next training day, whose plan with each exercise's planned load folds open, an empty
// workout, a panel for every other workout to choose from (the days of the active split and the
// user's templates), and the choice of split. Tapping a panel offers Load, Show plan and Edit. Also the page that edits one of
// the user's templates or their own version of a built-in day.

import { state, exercise, saveProgram } from "../state.js";
import { template, splits, activeSplit, rotation, dayPlan, ownTemplate, createTemplate, addTemplateSlot, addTemplateCardio, replaceTemplateSlot,
  forkDay, resetDay, slotLabel, FINISHERS, FINISHER_LABEL } from "../program.js";
import { suggestedTemplateId, adviceFor, planFor, slotSets, startWorkout } from "../workout.js";
import { sessionsWithin, muscleStats } from "../history.js";
import { RETURN_AFTER_DAYS, daysBetween } from "../progression.js";
import { CARDIO, cardioWithin, mixedList } from "../cardio.js";
import { cardioButtons } from "./cardio.js";
import { actions, ask, choose, esc, fmtLoad, plural, since, modeBadge, icon, linkButton } from "../ui.js";
import { bodyOnly, isSprint } from "../library.js";
import { toggleLink } from "../reorder.js";
import { editor } from "./editor.js";
import { starMark } from "./star.js";
import { VERSION } from "../version.js";

/** What a workout holds in words: "5 exercises · 17 sets", "2 exercises · 6 sets · cardio" or "Cardio". */
function contents(t, sets = "sets") {
  const n = t.slots.length;
  if (!n && t.cardio?.length) return "Cardio";
  return `${n} exercise${n === 1 ? "" : "s"} · ${t.slots.reduce((sum, s) => sum + s.sets, 0)} ${sets}${t.cardio?.length ? " · cardio" : ""}`;
}
/** The exercises of a workout, each given as a part of the page, with its cardio in between. */
const inOrder = (t, exercises, cardio) => mixedList({ exercises, cardio: t.cardio }).map(({ e, c }) => (e == null ? cardio(CARDIO[t.cardio[c].kind]) : exercises[e]));

/** Days since the last sprints after which they come up as an option, and the days of rest that the legs need for them. */
const SPRINTS_AFTER = 10, LEGS_REST = 2;
/** A reminder that sprints are an option, once it has been a while and the legs are rested, or "". */
function sprintsCard() {
  const own = ownTemplate("sprints");
  if (!own?.slots.some((s) => isSprint(exercise(s.ex))) || !state.sessions.length) return "";
  const now = new Date(), last = state.index.get("sprint")?.at(-1)?.date;
  if (last && daysBetween(last, now) <= SPRINTS_AFTER) return "";
  const stats = muscleStats(state.sessions, state.library, now);
  if (["quads", "hamstrings"].some((m) => (stats.get(m)?.daysSince ?? LEGS_REST) < LEGS_REST)) return "";
  return `
    <section class="card">
      <h2>${esc(own.name)}</h2>
      <div class="small muted" style="margin-bottom:12px">${last ? `Last time ${since(last)} ago · legs` : "Legs"} rested</div>
      <button class="btn block" data-action="start" data-id="sprints">Start sprints</button>
    </section>`;
}

export function today() {
  const suggested = suggestedTemplateId();
  const own = state.program.custom.filter((x) => !x.fork);
  const chosen = [...rotation(), ...own.map((x) => x.id)].includes(state.ui.day) ? state.ui.day : suggested;
  const t = template(chosen);
  const last = state.sessions.at(-1);
  const perWeek = sessionsWithin(state.sessions, new Date(), 28) / 4;
  const split = activeSplit();

  let attacks = 0;
  const rows = inOrder(t, dayPlan(t).map(({ slot, id, rotated }) => {
    const advice = adviceFor(id, attacks);
    if (advice?.goal === "attack") attacks += 1;
    const plan = planFor(id, slotSets(id, slot, advice), advice?.goal, advice);
    const first = plan.sets[0];
    const body = bodyOnly(exercise(id)) && !first.kg;
    const load = body ? `${first.reps} reps` : first.kg == null ? "choose" : isSprint(exercise(id)) ? `${first.dist} m` : `${fmtLoad(first.kg, exercise(id))} kg`;
    return `
      <div class="plan-row">
        <div class="grow"><div class="eyebrow">${esc(slot.name ? slotLabel(slot, id) : exercise(id).muscle)}</div><div class="ellipsis">${starMark(id)} ${esc(exercise(id).name)}</div>${rotated ? `<div class="small muted ellipsis">Replaces ${esc(exercise(rotated.from).name)}</div>` : ""}</div>
        <div class="target num">${load}<div class="small muted">${body ? plural(slot.sets, "set") : first.dist ? (isSprint(exercise(id)) ? plural(plan.sets.length, "sprint") : `${slot.sets} × ${first.dist} steps`) : `${slot.sets} × ${first.reps}`}${slot.finisher ? ` + ${slot.finisher === "drop" ? "drop" : "myo"}` : ""}</div></div>
        <div>${modeBadge(plan.mode)}</div>
      </div>`;
  }), (name) => `
      <div class="plan-row">
        <div class="grow"><div class="eyebrow">Cardio</div><div class="ellipsis">${name}</div></div>
      </div>`).join("");

  const panel = (id) => {
    const x = template(id);
    const names = inOrder(x, dayPlan(x).map(({ id: ex }) => esc(exercise(ex).name.replace(/ \(.*\)$/, ""))), (name) => name).slice(0, 4);
    return `
      <button class="panel" data-action="panel" data-id="${id}">
        <div class="row" style="gap:6px"><b class="grow ellipsis">${esc(x.name)}</b>${id === suggested ? `<span class="next-badge">Next</span>` : ""}</div>
        <div class="small muted">${contents(x)}</div>
        <div class="small panel-list">${names.join("<br>") || "No exercises yet"}</div>
      </button>`;
  };

  const welcome = state.sessions.length ? "" : `
    <section class="card">
      <h2>Welcome to Spotter</h2>
      <p class="muted" style="margin:4px 0 0">Pick a training day and start. Coming from Strong? Import its CSV in <a href="#setup">Settings</a>.</p>
    </section>`;

  // After a long time without a workout.
  const back = last && !state.active && daysBetween(new Date(last.start), new Date()) > RETURN_AFTER_DAYS ? `
    <section class="card">
      <h2>Welcome back</h2>
      <p class="muted" style="margin:4px 0 0">Good to see you. Today starts easier, then builds up.</p>
    </section>` : "";

  const body = `
    ${welcome}${back}
    <div class="stats three">
      <a class="stat last-workout ${last && since(new Date(last.start)) === "0 d" ? "shines" : ""}" ${last ? `href="#session-${encodeURIComponent(last.id)}"` : ""}><b class="num">${!last ? "–" : since(new Date(last.start)) === "0 d" ? "today" : `${since(new Date(last.start))} ago`}</b><span>last workout</span></a>
      <a class="stat" href="#history" data-action="history-calendar"><b class="num">${perWeek.toFixed(1)}</b><span>per week <i>(last 4 wks)</i></span></a>
      <div class="stat"><b class="num">${cardioWithin(state.sessions, new Date(), 30)}</b><span>min cardio <i>(last 30 days)</i></span></div>
    </div>
    <section class="card fold ${state.ui.showPlan ? "open" : ""}" id="plan" data-fold="showPlan" data-word="View">
      <button class="row fold-row" data-action="fold" aria-expanded="${Boolean(state.ui.showPlan)}">
        <div class="grow">
          <div class="eyebrow">${t.id === suggested ? "Next up" : "Chosen workout"}</div>
          <h2>${esc(t.name)}</h2>
          <div class="small muted">${contents(t, "working sets")}</div>
        </div>
        <span class="small link-text">${state.ui.showPlan ? "Close" : "View"}</span>
      </button>
      ${state.active ? "" : `<div class="fold-main"><button class="btn primary block" data-action="start" data-id="${t.id}">Start workout</button></div>`}
      <div class="fold-body"><div class="plan-list">
        ${rows || `<div class="empty">No exercises yet</div>`}
        <button class="btn block" data-action="edit-workout" data-id="${t.id}">Edit</button>
      </div></div>
    </section>
    ${state.active ? "" : `
    <section class="card empty-start">
      <h2>Empty workout</h2>
      <div class="small muted">Add exercises as you go</div>
      <button class="btn primary block" style="margin-top:12px" data-action="start-empty">Start empty workout</button>
    </section>
    ${chosen === "sprints" ? "" : sprintsCard()}
    <section class="card">
      <h2>Cardio</h2>
      <div class="small muted" style="margin-bottom:12px">Starts the clock</div>
      ${cardioButtons()}
    </section>`}
    <section class="card fold ${state.ui.showSplits ? "open" : ""}" data-fold="showSplits" data-word="Change">
      <button class="row fold-row" data-action="fold" aria-expanded="${Boolean(state.ui.showSplits)}">
        <div class="grow"><div class="eyebrow">Split</div><b>${esc(split.name)}</b>
          <span class="small muted"> · ${esc(split.perWeek)} a week</span></div>
        <span class="small link-text">${state.ui.showSplits ? "Close" : "Change"}</span>
      </button>
      <div class="fold-body">${splitList()}</div>
    </section>
    <div class="eyebrow section-title">Or do another workout</div>
    <div class="panels">
      ${[...rotation(), ...own.map((x) => x.id)].filter((id) => id !== t.id).map(panel).join("")}
      <button class="panel add" data-action="new-template">+ New template</button>
    </div>`;
  return { title: "Today", tag: VERSION, tab: "today", body };
}

/** Once, when Today shows again after a finished workout: the words of the last workout swell and settle,
 *  before the bar of light that runs over their letters all day (see .last-workout in css/app.css). */
export function swellAfterWorkout() {
  const tile = document.querySelector("#app .last-workout");
  if (!state.ui.finished || !tile) return;
  state.ui.finished = false;
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  for (const line of tile.children) {
    line.animate([{ transform: "none" }, { transform: "scale(1.14)" }, { transform: "none" }], { delay: 350, duration: 480, easing: "ease-in-out" });
  }
}

export const settingsLink = () => `<a class="icon-btn" href="#setup" aria-label="Settings">${icon.settings}</a>`;

function splitList() {
  return `<div class="list">${splits().map((s) => `
    <button data-action="pick-split" data-id="${s.id}">
      <div class="grow">
        <div class="title">${esc(s.name)} <span class="small muted">· ${esc(s.perWeek)}</span></div>
        <div class="small muted">${esc(s.about)}</div>
      </div>
      ${s.id === activeSplit().id ? `<span class="badge mode-up">Active</span>` : ""}
    </button>`).join("")}</div>`;
}

/** A tapped panel: load the workout at the top, where the blue button starts it, show its plan there, or edit it. */
actions.panel = async ({ id }) => {
  const pick = await choose(template(id).name, [
    state.active ? { key: "resume", label: "Resume the workout in progress" } : { key: "load", label: "Load workout" },
    { key: "plan", label: "Show the plan" },
    { key: "edit", label: "Edit" },
  ]);
  if (pick === "resume") {
    location.hash = "#workout";
    return "keep";
  }
  if (pick === "load" || pick === "plan") {
    Object.assign(state.ui, { day: id, showPlan: pick === "plan" });
    // After the render, which keeps the page where it is.
    requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }));
  }
  if (pick === "edit") return actions["edit-workout"]({ id });
};

/** Edit a template, or a built-in day through the user's own version of it. */
actions["edit-workout"] = async ({ id }) => {
  if (!ownTemplate(id)) {
    forkDay(id);
    await saveProgram();
  }
  location.hash = `#template-${id}`;
};

/** The page that edits one of the user's templates: the exercise editor (see editor.js) with a
 *  finisher for every exercise and supersets. */
export function templateView(id) {
  const t = ownTemplate(id);
  if (!t) return { title: "Template", back: "#today", body: `<div class="empty">Template not found</div>` };
  const body = `
    ${editor({
      name: t.name,
      list: t.slots,
      edit: (change) => {
        const own = ownTemplate(id);
        change(own, own.slots);
        return saveProgram();
      },
      sets: (slot) => slot.sets,
      step: (slot, d) => { slot.sets = Math.min(10, Math.max(1, slot.sets + d)); },
      add: addTemplateSlot,
      addCardio: addTemplateCardio,
      replace: replaceTemplateSlot,
      option: (slot, i) => `<button class="chip small ${slot.finisher ? "on" : ""}" data-action="tpl-finisher" data-id="${id}" data-i="${i}">${FINISHER_LABEL[slot.finisher ?? ""]}</button>`,
      between: (slot, i) => linkButton(slot.superset, `data-action="tpl-superset" data-id="${id}" data-i="${i}"`),
    })}
    <button class="btn block" style="margin-top:8px" data-action="start" data-id="${id}" ${state.active ? "disabled" : ""}>Start workout</button>
    ${t.fork
      ? `<button class="btn block" style="margin-top:8px" data-action="tpl-reset" data-id="${id}">Reset to the default ${esc(t.name)}</button>`
      : `<button class="btn block danger" style="margin-top:8px" data-action="tpl-delete" data-id="${id}">Delete template</button>`}`;
  return { title: t.name, back: "#today", body, right: `<a class="btn small primary" href="#today">Done</a>` };
}

actions["pick-day"] = ({ id }) => { state.ui.day = id; };
/** Open or close a card that folds: the plan or the splits. `data-fold` is where state.ui keeps
 *  whether it is open, and `data-word` its word while closed. It changes the page in place, without a
 *  render, so that the card can animate (see .fold in css/app.css). Returns when it is done. */
function fold(card, open) {
  const body = card.querySelector(".fold-body");
  const from = body.offsetHeight;
  body.getAnimations().forEach((a) => a.cancel());
  state.ui[card.dataset.fold] = open;
  card.classList.toggle("open", open);
  card.querySelector(".fold-row").setAttribute("aria-expanded", open);
  card.querySelector(".link-text").textContent = open ? "Close" : card.dataset.word;
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return Promise.resolve();
  const frame = (height) => ({ height: `${height}px`, visibility: "visible" });
  return body.animate([frame(from), frame(body.offsetHeight)], { duration: 200, easing: "ease-out" }).finished.catch(() => {});
}
// The page stays where it is: what opens below the edge of the screen is there to scroll to.
actions.fold = (_, el) => {
  const card = el.closest(".fold");
  fold(card, !card.classList.contains("open"));
  return "keep";
};
actions["pick-split"] = async ({ id }, el) => {
  const card = el.closest(".fold");
  state.program.split = id;
  state.ui.day = null;
  const closed = fold(card, false);
  await saveProgram();
  await closed;
};
actions.start = async ({ id }) => {
  await startWorkout(id);
  state.ui.day = null;
  location.hash = "#workout";
  return "keep";
};
actions["start-empty"] = async () => {
  await startWorkout(null);
  location.hash = "#workout";
  return "keep";
};
actions["new-template"] = async () => {
  const id = createTemplate("New template");
  await saveProgram();
  state.ui.day = id;
  location.hash = `#template-${id}`;
};
actions["tpl-finisher"] = ({ id, i }) => {
  const slot = ownTemplate(id).slots[+i];
  slot.finisher = FINISHERS[(FINISHERS.indexOf(slot.finisher ?? "") + 1) % FINISHERS.length];
  return saveProgram();
};
actions["tpl-superset"] = ({ id, i }) => {
  toggleLink(ownTemplate(id).slots, +i);
  return saveProgram();
};
actions["tpl-reset"] = async ({ id }) => {
  if (!(await ask("Undo your changes to this training day?", { ok: "Reset" }))) return;
  resetDay(id);
  await saveProgram();
  location.hash = "#today";
};
actions["tpl-delete"] = async ({ id }) => {
  if (!(await ask("Delete this template? Logged workouts are kept.", { ok: "Delete", danger: true }))) return;
  state.program.custom = state.program.custom.filter((t) => t.id !== id);
  state.ui.day = null;
  await saveProgram();
  location.hash = "#today";
};
