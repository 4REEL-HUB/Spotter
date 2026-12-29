// Start-up, routing, event dispatch, the rest timer and screen wake lock.

import { state, loadState, saveActive } from "./state.js";
import { persist } from "./db.js";
import { actions, esc, icon, fmtClock, markPoint } from "./ui.js";
import { today, templateView, settingsLink } from "./views/today.js";
import { workoutView } from "./views/workout-view.js";
import { historyView, sessionView, summaryView } from "./views/log.js";
import { libraryView, exerciseView } from "./views/library-view.js";
import { musclesView } from "./views/muscles.js";
import { progressView, bodyView, trackedView } from "./views/progress.js";
import { settingsView, applyAppearance } from "./views/settings.js";
import { startSync } from "./sync.js";
import { sheetHtml } from "./views/sheet.js";
import { needsTap, playSound, startSound } from "./sounds.js";
import { beginReorder } from "./reorder.js";
import { onPull, FLICK } from "./pull.js";
import { patch } from "./patch.js";
import { tickCardio } from "./views/cardio.js";
import { loadDevice, restChanged } from "./push.js";

const root = document.getElementById("app");
const TABS = [["today", "#today", "Today"], ["log", "#history", "History"], ["progress", "#progress", "Progress"],
  ["muscles", "#muscles", "Muscles"], ["library", "#library", "Library"]];

/** The tab that each page belongs to, by its place in the bar, for the direction of a change of page. The
 *  pages without a tab, such as Settings and a workout in progress, come in without a slide. */
const PAGE_TAB = { today: 0, template: 0, history: 1, session: 1, progress: 2, body: 2, tracked: 2, muscles: 3, library: 4, exercise: 4 };
const tabOf = (hash) => PAGE_TAB[/^#([a-z]+)/.exec(hash)?.[1]];
const SLIDE = { duration: 200, easing: "ease-out" };

// Where each page was left on the way here, so that Back returns to that page at the same height.
const trail = [];

// The pages of the tabs are drawn ahead, while the app is idle, so that a tap on a tab shows its page at
// once. Every action, sync and return to the app discards them, and so does AHEAD_MS, since pages say
// how long ago something was.
const TAB_VIEW = { today, history: historyView, progress: progressView, muscles: musclesView, library: libraryView };
const AHEAD_MS = 60000;
const IDLE_MS = 400;
const ahead = new Map();
let idle = 0;

function tabView(name) {
  const ready = ahead.get(name);
  if (ready && Date.now() - ready.at < AHEAD_MS) return ready.view;
  const view = TAB_VIEW[name]();
  ahead.set(name, { view, at: Date.now() });
  return view;
}
/** Discard the pages drawn ahead. */
function outdated() {
  ahead.clear();
  clearTimeout(idle);
}
/** Draw the pages of the other tabs ahead, one at a time, once nothing has happened for a moment. */
function drawAhead(wait = IDLE_MS) {
  clearTimeout(idle);
  if (location.hash === "#workout" || document.hidden) return;
  const name = Object.keys(TAB_VIEW).find((n) => !ahead.has(n) || Date.now() - ahead.get(n).at >= AHEAD_MS);
  if (name) idle = setTimeout(() => { tabView(name); drawAhead(50); }, wait);
}

// Routes are plain names such as #history, or a name and an id such as #session-<id>.
function route() {
  const [, page, id] = location.hash.match(/^#([a-z]+)(?:-(.+))?$/) ?? [];
  switch (page) {
    case "workout": return workoutView();
    case "history": return tabView("history");
    case "session": return sessionView(decodeURIComponent(id));
    case "done": return summaryView(decodeURIComponent(id));
    case "library": return tabView("library");
    case "exercise": return exerciseView(id);
    case "muscles": return tabView("muscles");
    case "progress": return tabView("progress");
    case "body": return bodyView();
    case "tracked": return trackedView();
    case "template": return templateView(id);
    case "setup": return settingsView();
    default: return tabView("today");
  }
}

/** The HTML of a page, which is one of the tabs (`tab`) or belongs to one (`within`): its header and content, the tabs, and the mini bar or rest timer of a workout. */
function layout(view, workout) {
  const nav = workout ? "" : `<nav class="tabs">${TABS.map(([tab, href, label]) =>
    `<a href="${href}" class="${(view.tab ?? view.within) === tab ? "on" : ""}">${icon[tab]}${label}</a>`).join("")}</nav>`;
  return `
    <header class="top ${workout ? "swipe-down" : ""}" ${workout ? `data-action="minimize"` : ""}>
      ${workout ? `<button class="grabber" data-action="minimize" aria-label="Minimize workout"></button>` : ""}
      ${view.back ? `<a class="back" href="${esc(trail.at(-1)?.hash ?? view.back)}">‹ Back</a>` : ""}
      <h1 class="ellipsis">${esc(view.title)}${view.tag ? ` <span class="tag">${esc(view.tag)}</span>` : ""}</h1>${view.right ?? (view.tab ? settingsLink() : "")}
    </header>
    <main class="${view.mainClass ?? ""}">${view.body}</main>
    ${state.active && !workout ? miniBar() : ""}
    ${nav}
    ${workout ? timerHtml() : ""}`;
}

// The page that is drawn. Drawn again, it changes only where it differs, and the element that was
// touched stays where it is on the screen, whatever came or went above it.
let drawn = null;

/** Draw the page. `touched` is the element whose action changed it. */
export function render(touched = null) {
  const view = route();
  if (view.tab) trail.length = 0;
  const workout = location.hash === "#workout";
  document.querySelector(".tip")?.remove();
  root.classList.toggle("has-mini", Boolean(state.active) && !workout);
  const html = layout(view, workout) + sheetHtml();
  if (drawn !== location.hash || !root.querySelector("main")) root.innerHTML = html;
  else {
    const { restoreY } = state.ui;
    const base = restoreY ?? scrollY;
    const own = touched?.isConnected && !touched.closest(".sheet-bg") ? touched.closest("[data-stay]") ?? touched : null;
    const top = (el) => el.getBoundingClientRect().top + scrollY;
    // When the part that was touched goes, the next one that stays takes its place.
    const anchors = own?.closest("header, nav, .mini, .timer, .fold-body") ? []
      : [...new Set([own, ...root.querySelectorAll("[data-stay]")])].filter(Boolean).map((el) => ({ el, top: top(el) }));
    patch(root, html);
    const anchor = anchors.find(({ el }) => el.isConnected);
    const y = base + (anchor ? top(anchor.el) - anchor.top : 0);
    if (Math.abs(y - scrollY) >= 1) window.scrollTo(0, y);
    // iOS scrolls the page behind a sheet for the keyboard, and once more as the keyboard goes.
    if (restoreY != null) requestAnimationFrame(() => window.scrollTo(0, y));
  }
  delete state.ui.restoreY;
  drawn = location.hash;
  tick();
  drawAhead();
}

const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** A layer over the app, of a class of the stylesheet, that shows `page` scrolled by y. */
function layer(name, page, y) {
  const el = document.createElement("div");
  el.className = `layer ${name}`;
  el.append(...page);
  const main = el.querySelector("main");
  if (main) main.style.marginTop = `${-y}px`;
  el.querySelector("header").style.position = "relative";
  return el;
}

/** A layer with the page on the screen, or the parts of it that match `parts`, taken out of the app,
 *  which is then drawn anew. */
const takePage = (name, parts = ":not(.sheet-bg)") => layer(name, [...root.children].filter((el) => el.matches(parts)), scrollY);

/** A layer with a copy of the page on the screen, or of the parts of it that match `parts`. */
function copyPage(name, y = scrollY, parts = ":not(.sheet-bg)") {
  return layer(name, [...root.children].filter((el) => el.matches(parts)).map((el) => {
    const copy = el.cloneNode(true);
    const values = el.querySelectorAll("input");
    copy.querySelectorAll("input").forEach((input, i) => { input.value = values[i].value; });
    return copy;
  }), y);
}

/** Slide the new page in from the right (side 1) or the left (side -1), and the old one out. */
function slide(old, side) {
  const width = root.offsetWidth;
  for (const el of root.querySelectorAll(":scope > header, :scope > main")) {
    el.animate([{ transform: `translateX(${side * width}px)` }, { transform: "none" }], SLIDE);
  }
  document.body.append(old);
  const out = [{ transform: "none" }, { transform: `translateX(${-side * width}px)` }];
  Promise.allSettled([...old.children].map((el) => el.animate(out, SLIDE).finished)).then(() => old.remove());
}

// The workout screen lies over the page behind it like a sheet: it comes up when it opens, and folds
// down into the mini bar when it is minimized or pulled down by its header. A copy of it moves, in a
// layer over the app, so that the screen itself can be used at once. A workout of the History comes up
// from it and folds down into it in the same way, below the tabs, which stay in place.
const FOLD = { duration: 150, easing: "ease-out" };
const DOWN = "translateY(100%)";
let pulled = null;  // while the workout is pulled down: its copy, and the page shown behind it

const PAGE = "header, main";

/** Raise the page that is drawn over the page before it; `low` is below the tabs. */
function raise(behind, y, low) {
  const sheet = low ? copyPage("raised low", y, PAGE) : copyPage("raised", y);
  document.body.append(behind, sheet);
  sheet.animate([{ transform: DOWN }, { transform: "none" }], FOLD).finished.catch(() => {}).then(() => { sheet.remove(); behind.remove(); });
}

/** Fold the page before down, from where it is, over the page that is drawn. */
function fold(sheet) {
  document.body.append(sheet);
  sheet.animate([{}, { transform: DOWN }], { ...FOLD, fill: "forwards" }).finished.catch(() => {}).then(() => sheet.remove());
}

onPull(document, "#app > header.swipe-down", 1, {
  start: () => {
    document.activeElement?.blur();
    const page = document.createElement("div");
    page.innerHTML = layout(tabView("today"), false);
    const last = trail.at(-1);
    pulled = { sheet: copyPage("raised"), behind: layer("behind", [...page.children], last?.hash === "#today" ? last.y : 0) };
    document.body.append(pulled.behind, pulled.sheet);
    tick();
  },
  move: (d) => { pulled.sheet.style.transform = `translateY(${d}px)`; },
  end: (d, speed) => {
    const { sheet, behind } = pulled;
    if (speed > FLICK || d > innerHeight / 5) {
      location.hash = "#today";
      return;
    }
    pulled = null;
    sheet.animate([{}, { transform: "none" }], { ...FOLD, fill: "forwards" }).finished.catch(() => {}).then(() => { sheet.remove(); behind.remove(); });
  },
});

/** The bar above the tabs that stands in for a workout in progress while the user browses. */
const miniBar = () => `
  <a class="mini" href="#workout" draggable="false">
    <div class="grow">
      <b class="ellipsis">${esc(state.active.name)}</b>
      <div class="small muted num"><span id="mini-elapsed"></span><span id="mini-rest"></span></div>
    </div>
    <span class="btn small primary">Resume</span>
  </a>`;

// --- Events -----------------------------------------------------------------------------

async function dispatch(name, el, event) {
  const handler = actions[name];
  if (!handler) return;
  outdated();
  const result = await handler({ ...el.dataset }, el, event);
  outdated();
  if (result !== "keep") render(el);
  else drawAhead();
}

// A grip (data-drag) starts a drag; its data-drag-action receives the old and new position and
// runs only when the item moved.
document.addEventListener("pointerdown", (event) => {
  const grip = event.target.closest("[data-drag]");
  if (!grip || (event.pointerType === "mouse" && event.button !== 0)) return;
  beginReorder(event, grip, (from, to) => {
    if (from === to) return;
    Object.assign(grip.dataset, { from, to });
    return dispatch(grip.dataset.dragAction, grip, event);
  });
});

// A swipe up on the mini bar brings the workout back, and a swipe down on the head of a sheet closes
// the sheet. Both have touch-action: none in the stylesheet, so the swipe does not scroll the page.
let pull = null;
document.addEventListener("pointerdown", (event) => {
  const zone = event.target.closest(".mini, .sheet-head");
  pull = zone && { zone, x: event.clientX, y: event.clientY };
});
document.addEventListener("pointerup", (event) => {
  if (!pull) return;
  const { zone, x, y } = pull;
  const dy = event.clientY - y;
  pull = null;
  if (Math.abs(event.clientX - x) >= 60) return;
  if (zone.matches(".mini")) {
    if (dy < -30) location.hash = "#workout";
  } else if (dy > 50) zone.closest(".sheet-bg").click();
});

// A tab opens as the finger touches it, without waiting for it to lift. The browser reports the change of
// address only after that, so the page changes here.
let opened = false;
document.addEventListener("pointerdown", (event) => {
  const tab = event.target.closest("nav.tabs a");
  opened = Boolean(tab) && tab.hash !== shown && event.isPrimary && event.button === 0;
  if (!opened) return;
  location.hash = tab.hash;
  changePage();
});

document.addEventListener("click", (event) => {
  document.querySelector(".tip")?.remove();
  // The end of a tap whose touch opened a tab.
  if (opened && event.target.closest("nav.tabs")) return event.preventDefault();
  // A click that ends a swipe does nothing, and a tap on a swiped row closes it, except on its
  // delete button.
  const row = event.target.closest("[data-swipe]");
  const onDelete = event.target.closest(".swipe-del");
  if (row && !onDelete && Date.now() - Number(row.dataset.swiped ?? 0) < 400) return event.preventDefault();
  if (row?.classList.contains("swiped") && !onDelete) {
    row.classList.remove("swiped");
    return event.preventDefault();
  }
  closeSwipes();
  // A tap on the tab that is already open scrolls its page to the top.
  if (event.target.closest("nav.tabs a")?.hash === shown) {
    event.preventDefault();
    return window.scrollTo({ top: 0, behavior: "smooth" });
  }
  const tip = event.target.closest("[data-tip], svg.chart [data-v]");
  if (tip) return markPoint(tip);
  const el = event.target.closest("[data-action]");
  if (!el || (el.dataset.self && event.target !== el)) return;
  event.preventDefault();
  dispatch(el.dataset.action, el, event);
});
document.addEventListener("change", (event) => {
  const el = event.target.closest("[data-change]");
  if (el) dispatch(el.dataset.change, el, event);
});
document.addEventListener("input", (event) => {
  const el = event.target.closest("[data-input]");
  if (el) dispatch(el.dataset.input, el, event);
});
// Tapping a number field selects its whole value, so typing replaces it. The delay lets iOS
// finish placing the cursor first.
document.addEventListener("focusin", (event) => {
  const el = event.target;
  if (el.matches?.("input[inputmode]")) setTimeout(() => el.setSelectionRange(0, el.value.length), 0);
});
// The keyboard closes on its Enter key and when the user scrolls through search results.
document.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && event.target.matches("input")) event.target.blur();
});
document.addEventListener("touchmove", (event) => {
  const field = document.activeElement;
  if (field?.matches(".search-box .search") && event.target.closest?.("#sheet-list, #lib-list")) field.blur();
}, { passive: true });
// Data from another device arrived; redraw unless the user is typing, dragging, choosing from a sheet
// or in a workout.
window.addEventListener("spotter-synced", () => {
  outdated();
  applyAppearance();
  if (location.hash !== "#workout" && !document.activeElement?.matches("input, textarea") && !document.querySelector(".reordering, .sheet-bg")) render();
});
history.scrollRestoration = "manual";
// A swipe from the edge of the screen, for which the phone shows a slide of its own.
let swiped = false;
window.addEventListener("popstate", (event) => { swiped = Boolean(event.hasUAVisualTransition); });
/** Show the page of the address, after a change of it. */
let shown = location.hash || "#today";
function changePage() {
  const from = shown, to = location.hash || "#today";
  if (from === to) return;
  shown = to;
  // Leaving a page cancels the sheet, dialog or dropdown that is open on it.
  const sheets = document.querySelectorAll(".sheet-bg, .dropdown-bg");
  sheets.forEach((bg) => bg.click());
  delete state.ui.restoreY;
  const back = trail.at(-1)?.hash === to ? trail.pop() : null;
  if (!back) trail.push({ hash: from, y: scrollY });
  const side = Math.sign(tabOf(to) - tabOf(from));
  const moves = !swiped && !still();
  swiped = false;
  const held = pulled;
  pulled = null;
  document.querySelectorAll(".layer").forEach((el) => el !== held?.sheet && el !== held?.behind && el.remove());
  // An exercise's page opens from the workout and leads back to it, without a move of the sheet.
  const logged = (page, other) => moves && page.startsWith("#session-") && other === "#history";
  const low = logged(to, from);
  const opens = low ? takePage("behind low", PAGE)
    : moves && to === "#workout" && !from.startsWith("#exercise-") ? takePage("behind") : null;
  const folds = logged(from, to) ? takePage("raised low", PAGE)
    : moves && from === "#workout" && to === "#today" && state.active ? held?.sheet ?? takePage("raised") : null;
  const slides = side && moves ? takePage("leaving", PAGE) : null;
  render();
  if (opens) raise(opens, back?.y ?? 0, low);
  if (folds) fold(folds);
  else held?.sheet.remove();
  if (slides) slide(slides, side);
  const place = () => window.scrollTo(0, back?.y ?? 0);
  place();
  // Once more after the keyboard of a sheet that closed.
  if (sheets.length) requestAnimationFrame(place);
  requestAnimationFrame(() => held?.behind.remove());
}
window.addEventListener("hashchange", changePage);

// --- Swipe to delete: a row with data-swipe slides left to reveal its delete button ----------

let swipe = null;
const closeSwipes = (except) => document.querySelectorAll(".swiped").forEach((row) => row !== except && row.classList.remove("swiped"));
document.addEventListener("touchstart", (event) => {
  const row = event.target.closest("[data-swipe]");
  closeSwipes(row);
  swipe = row ? { row, x: event.touches[0].clientX, y: event.touches[0].clientY } : null;
}, { passive: true });
document.addEventListener("touchmove", (event) => {
  if (!swipe) return;
  const dx = event.touches[0].clientX - swipe.x, dy = event.touches[0].clientY - swipe.y;
  if (Math.abs(dy) > Math.abs(dx)) swipe = null;
  else if (Math.abs(dx) > 30) {
    swipe.row.classList.toggle("swiped", dx < 0);
    swipe.row.dataset.swiped = String(Date.now());
    swipe = null;
  }
}, { passive: true });

// --- Charts: touching a chart and moving sideways marks the value nearest to the finger ------

function scrub(event) {
  const chart = event.target.closest?.("svg.chart");
  if (!chart || (event.pointerType === "mouse" && !event.buttons)) return;
  let nearest = null, best = Infinity;
  for (const el of chart.querySelectorAll("[data-v]")) {
    const r = el.getBoundingClientRect();
    const d = Math.abs(r.left + r.width / 2 - event.clientX);
    if (d < best) [nearest, best] = [el, d];
  }
  if (nearest && !nearest.classList.contains("marked")) markPoint(nearest);
}
document.addEventListener("pointerdown", scrub);
document.addEventListener("pointermove", scrub);

// --- Rest timer ---------------------------------------------------------------------------

function timerHtml() {
  if (!state.active?.rest) return "";
  return `
    <div class="timer" id="timer">
      <div class="bar"><div id="timer-bar"></div></div>
      <div class="inner">
        <div class="clock num" id="timer-clock"></div>
        <div class="grow small muted" id="timer-label">Rest</div>
        <button class="btn small" data-action="rest-add" data-s="-15">−15</button>
        <button class="btn small" data-action="rest-add" data-s="15">+15</button>
        <button class="btn small primary" data-action="rest-skip">Skip</button>
      </div>
    </div>`;
}

let alerted = null;
function tick() {
  const a = state.active;
  if (!a) return;
  const clock = fmtClock((Date.now() - new Date(a.start)) / 1000);
  for (const id of ["elapsed", "mini-elapsed"]) {
    const el = document.getElementById(id);
    if (el && el.textContent !== clock) el.textContent = clock;
  }
  tickCardio();
  const rest = a.rest;
  if (!rest) return;
  const left = (rest.endsAt - Date.now()) / 1000;
  const miniRest = document.getElementById("mini-rest");
  if (miniRest) miniRest.textContent = left > 0 ? ` · Rest ${fmtClock(Math.ceil(left))}` : "";
  const timer = document.getElementById("timer");
  if (timer) {
    document.getElementById("timer-clock").textContent = fmtClock(Math.ceil(left));
    document.getElementById("timer-bar").style.width = `${Math.max(0, Math.min(100, (left / rest.total) * 100))}%`;
    timer.classList.toggle("over", left <= 0);
    const muted = needsTap() && state.settings.sound !== "off";
    document.getElementById("timer-label").textContent = left <= 0 ? "Rest done" : muted ? "Tap for sound" : "Rest";
  }
  if (left <= 0 && alerted !== rest.endsAt) {
    alerted = rest.endsAt;
    if (left > -1) {
      playSound(state.settings.sound);
      timer?.classList.add("flash");
    }
  }
}
setInterval(tick, 250);

actions["rest-add"] = ({ s }) => {
  state.active.rest.endsAt += +s * 1000;
  state.active.rest.total = Math.max(1, state.active.rest.total + +s);
  restChanged();
  return saveActive();
};
actions["rest-skip"] = () => {
  state.active.rest = null;
  return saveActive();
};

// --- Wake lock: keep the screen on during a workout so the timer stays visible ----------

let wakeLock = null;
async function updateWakeLock() {
  const want = Boolean(state.active) && document.visibilityState === "visible";
  if (want && !wakeLock && navigator.wakeLock) {
    wakeLock = await navigator.wakeLock.request("screen").catch(() => null);
    wakeLock?.addEventListener("release", () => { wakeLock = null; });
  } else if (!want && wakeLock) {
    await wakeLock.release().catch(() => {});
  }
}
document.addEventListener("visibilitychange", () => {
  updateWakeLock();
  outdated();
  if (document.visibilityState === "visible") render();
});
window.addEventListener("hashchange", updateWakeLock);

// --- Start --------------------------------------------------------------------------------

await Promise.all([loadState(), loadDevice()]);
applyAppearance();
render();
updateWakeLock();
startSound(() => state.active && state.settings.sound !== "off");
persist();
startSync();
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
