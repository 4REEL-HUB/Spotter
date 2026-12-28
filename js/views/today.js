// Today: the plan of the next training day with each exercise's planned load, and a panel for
// every other workout to choose from: the days of the active split, the user's templates and an
// empty workout. Tapping a panel offers Start, Show plan and Edit. Also the page that edits one of
// the user's templates or their own version of a built-in day.

import { state, exercise, saveProgram } from "../state.js";
import { template, splits, activeSplit, rotation, dayPlan, ownTemplate, createTemplate, addTemplateSlot, replaceTemplateSlot,
  forkDay, resetDay, FINISHERS, FINISHER_LABEL } from "../program.js";
import { suggestedTemplateId, planFor, startWorkout } from "../workout.js";
import { sessionsWithin } from "../history.js";
import { actions, ask, choose, esc, fmtKg, since, modeBadge, icon, linkButton } from "../ui.js";
import { toggleLink } from "../reorder.js";
import { editor } from "./editor.js";
import { starMark } from "./star.js";

export function today() {
  const suggested = suggestedTemplateId();
  const own = state.program.custom.filter((x) => !x.fork);
  const chosen = [...rotation(), ...own.map((x) => x.id)].includes(state.ui.day) ? state.ui.day : suggested;
  const t = template(chosen);
  const last = state.sessions.at(-1);
  const perWeek = sessionsWithin(state.sessions, new Date(), 28) / 4;
  const split = activeSplit();

  const rows = dayPlan(t).map(({ slot, id, rotated }) => {
    const plan = planFor(id, slot.sets);
    const first = plan.sets[0];
    const load = first.kg == null ? "choose" : `${fmtKg(first.kg)} kg`;
    return `
      <div class="plan-row">
        <div class="grow"><div class="eyebrow">${esc(slot.name ?? exercise(id).muscle)}</div><div class="ellipsis">${starMark(id)} ${esc(exercise(id).name)}</div>${rotated ? `<div class="small muted ellipsis">Replaces ${esc(exercise(rotated.from).name)}</div>` : ""}</div>
        <div class="target num">${load}<div class="small muted">${slot.sets} × ${first.reps}${slot.finisher ? ` + ${slot.finisher === "drop" ? "drop" : "myo"}` : ""}</div></div>
        <div>${modeBadge(plan.mode)}</div>
      </div>`;
  }).join("");

  const panel = (id) => {
    const x = template(id);
    const names = dayPlan(x).slice(0, 4).map(({ id: ex }) => esc(exercise(ex).name.replace(/ \(.*\)$/, "")));
    return `
      <button class="panel" data-action="panel" data-id="${id}">
        <div class="row" style="gap:6px"><b class="grow ellipsis">${esc(x.name)}</b>${id === suggested ? `<span class="next-badge">Next</span>` : ""}</div>
        <div class="small muted">${x.slots.length} exercises · ${x.slots.reduce((n, s) => n + s.sets, 0)} sets</div>
        <div class="small panel-list">${names.join("<br>") || "No exercises yet"}</div>
      </button>`;
  };

  const welcome = state.sessions.length ? "" : `
    <section class="card">
      <h2>Welcome to Spotter</h2>
      <p class="muted" style="margin:4px 0 0">Pick a training day and start. To bring in your history from the Strong app,
      export it there as CSV and import the file in <a href="#setup">Settings</a>.</p>
    </section>`;

  const body = `
    ${welcome}
    <div class="stats two">
      <a class="stat" ${last ? `href="#session-${encodeURIComponent(last.id)}"` : ""}><b class="num">${!last ? "–" : since(new Date(last.start)) === "0 d" ? "today" : `${since(new Date(last.start))} ago`}</b><span>last workout</span></a>
      <a class="stat" href="#history" data-action="history-calendar"><b class="num">${perWeek.toFixed(1)}</b><span>workouts per week, last 4 weeks</span></a>
    </div>
    <section class="card split ${state.ui.showSplits ? "open" : ""}">
      <button class="row split-row" data-action="toggle-splits" aria-expanded="${Boolean(state.ui.showSplits)}">
        <div class="grow"><div class="eyebrow">Split</div><b>${esc(split.name)}</b>
          <span class="small muted"> · ${esc(split.perWeek)} a week</span></div>
        <span class="small link-text">${state.ui.showSplits ? "Close" : "Change"}</span>
      </button>
      <div class="split-body">${splitList()}</div>
    </section>
    <section class="card" id="plan">
      <div class="row">
        <div class="grow">
          <div class="eyebrow">${t.id === suggested ? "Next up" : "Chosen workout"}</div>
          <h2>${esc(t.name)}</h2>
        </div>
        <button class="btn small" data-action="edit-workout" data-id="${t.id}">Edit</button>
      </div>
      <div class="small muted">${t.slots.length} exercises · ${t.slots.reduce((n, s) => n + s.sets, 0)} working sets</div>
      <div style="margin-top:8px">${rows || `<div class="empty">No exercises yet</div>`}</div>
      ${state.active ? "" : `<button class="btn primary block" style="margin-top:12px" data-action="start" data-id="${t.id}">Start workout</button>`}
    </section>
    <div class="eyebrow section-title">Or do another workout</div>
    <div class="panels">
      ${[...rotation(), ...own.map((x) => x.id)].filter((id) => id !== t.id).map(panel).join("")}
      <button class="panel add" data-action="new-template">+ New template</button>
      ${state.active ? "" : `<button class="panel add" data-action="start-empty">Empty workout<span class="small muted">Add exercises as you go</span></button>`}
    </div>`;
  return { title: "Today", tab: "today", body };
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

/** A tapped panel: start the workout, show its plan at the top, or edit it. */
actions.panel = async ({ id }) => {
  const pick = await choose(template(id).name, [
    state.active ? { key: "resume", label: "Resume the workout in progress" } : { key: "start", label: "Start workout" },
    { key: "plan", label: "Show the plan" },
    { key: "edit", label: "Edit" },
  ]);
  if (pick === "start") return actions.start({ id });
  if (pick === "resume") {
    location.hash = "#workout";
    return "keep";
  }
  if (pick === "plan") {
    state.ui.day = id;
    window.scrollTo(0, 0);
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
/** Open or close the list of splits in its card. It changes the page in place, without a render,
 *  so that the card can animate (see .split in css/app.css). */
function showSplits(card, open) {
  const body = card.querySelector(".split-body");
  const from = body.offsetHeight;
  body.getAnimations().forEach((a) => a.cancel());
  state.ui.showSplits = open;
  card.classList.toggle("open", open);
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
    const frame = (height) => ({ height: `${height}px`, visibility: "visible" });
    body.animate([frame(from), frame(body.offsetHeight)], { duration: 200, easing: "ease-out" });
  }
  card.querySelector(".split-row").setAttribute("aria-expanded", open);
  card.querySelector(".link-text").textContent = open ? "Close" : "Change";
}
actions["toggle-splits"] = (_, el) => {
  showSplits(el.closest(".split"), !state.ui.showSplits);
  return "keep";
};
actions["pick-split"] = async ({ id }, el) => {
  const card = el.closest(".split");
  state.program.split = id;
  state.ui.day = null;
  showSplits(card, false);
  await saveProgram();
  await Promise.allSettled(card.getAnimations({ subtree: true }).map((a) => a.finished));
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
