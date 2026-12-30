// Progress: workouts per week, the best lift per exercise, weekly sets per muscle, weekly
// volume and recent new bests.

import { state, freshSince, exercise, bodyweight, weighIns, setWeight, saveProgram } from "../state.js";
import { favorites } from "../program.js";
import { weeklyStats, weightTrend, weekNumber, trackRecord } from "../history.js";
import { PHASES } from "../program.js";
import { openSheet, closeSheet } from "./sheet.js";
import { MUSCLES, MINOR_MUSCLES } from "../library.js";
import { lineChart, weightChart, barChart, heatmap, defaultRange, rangeStart, rangeChips } from "../charts.js";
import { actions, esc, fmtDate, fmtKg, fitName, plural, toast, icon, liftText, liftReps, timesReps } from "../ui.js";
import { moveItem } from "../reorder.js";
import { starMark } from "./star.js";
import { localIso } from "../workout.js";
import { cardioWithin, sessionCardio, WEEK_STEPS } from "../cardio.js";

const DAY_MS = 86400000;

export function progressView() {
  if (!state.sessions.length) return { title: "Progress", tab: "progress", body: `<div class="empty">Log a workout to see your progress</div>` };
  const now = new Date();
  const weeks = weeklyStats(state.sessions, state.library, now, 26);
  const thisWeek = weeks.at(-1);
  const cardio = weeks.map((w, i) => state.sessions.filter((s) => new Date(s.start) >= w.start && new Date(s.start) < (weeks[i + 1]?.start ?? Infinity))
    .reduce((n, s) => n + sessionCardio(s), 0));
  const avg12 = weeks.slice(-13, -1).reduce((n, w) => n + w.workouts, 0) / 12;
  let streak = 0;
  for (let i = weeks.length - (thisWeek.workouts ? 1 : 2); i >= 0 && weeks[i].workouts; i--) streak++;
  // Bests reached for the first time in the last 30 days, latest first.
  const recent = [...state.index].flatMap(([id, entries]) => {
    const ex = exercise(id);
    if (!ex) return [];
    const { milestones, measure } = trackRecord(entries, ex, freshSince(id));
    return milestones.filter((m) => !m.start && (now - m.date) / DAY_MS <= 30).map((m) => ({ ...m, ex, measure }));
  }).sort((a, b) => b.date - a.date);

  const weekLabel = (w) => fmtDate(w.start, { day: "numeric", month: "short" });
  // "Week 53 (28 Dec – 3 Jan)", under the month of its Monday.
  const weekBar = (w, value, text) => {
    const sunday = new Date(w.start.getFullYear(), w.start.getMonth(), w.start.getDate() + 6);
    return { group: fmtDate(w.start, { month: "short" }), value,
      tip: `Week ${weekNumber(w.start)} (${weekLabel(w)} – ${weekLabel({ start: sunday })}): ${text}` };
  };
  const body = `
    <div class="stats">
      <div class="stat"><b>${thisWeek.workouts}</b><span>${thisWeek.workouts === 1 ? "workout" : "workouts"} this week, avg ${avg12.toFixed(1)}</span></div>
      <div class="stat"><b>${streak}</b><span>${streak === 1 ? "week" : "weeks"} in a row with a workout</span></div>
      <div class="stat"><b>${recent.length}</b><span>new ${recent.length === 1 ? "best" : "bests"} in the last 30 days</span></div>
    </div>

    <section class="card">
      <div class="eyebrow">Workouts per week</div>
      ${barChart(weeks.map((w) => weekBar(w, w.workouts, plural(w.workouts, "workout"))))}
    </section>

    ${strengthSection(now)}

    <section class="card">
      <div class="eyebrow">Cardio minutes per week</div>
      <p class="small muted" style="margin:4px 0 6px">${cardioWithin(state.sessions, now, 30)} min in the last 30 days</p>
      ${barChart(weeks.map((w, i) => weekBar(w, cardio[i], `${cardio[i]} min`)))}
    </section>

    ${bodyweightCard(now)}

    <section class="card">
      <div class="eyebrow">Weekly sets per muscle</div>
      <p class="small muted" style="margin:4px 0 10px">The last 12 weeks, one column per week. The last column is this week. Secondary muscles count half.</p>
      ${heatmap([...[...MUSCLES, ...MINOR_MUSCLES].map((m) => ({
        label: m,
        cells: weeks.slice(-12).map((w) => {
          const v = w.muscles.get(m) ?? 0;
          return { value: v, tip: `${m}, week of ${weekLabel(w)}: ${fmtKg(v)} sets` };
        }),
      })), { label: "Cardio", steps: WEEK_STEPS, cells: weeks.slice(-12).map((w, i) => {
        const v = cardio.slice(-12)[i];
        return { value: v, tip: `Cardio, week of ${weekLabel(w)}: ${v} min` };
      }) }])}
      <div class="hm-legend small muted"><span>0</span><i class="hm-cell s1"></i><i class="hm-cell s2"></i><i class="hm-cell s3"></i><i class="hm-cell s4"></i><span>10+ sets (or 0 - 120+ min)</span></div>
    </section>

    <section class="card">
      <div class="eyebrow">Weekly volume</div>
      <p class="small muted" style="margin:4px 0 6px">Weight × reps of all working sets, in kg</p>
      ${barChart(weeks.map((w) => weekBar(w, w.volume, `${Math.round(w.volume).toLocaleString()} kg`)))}
    </section>

    <div class="eyebrow section-title">New bests in the last 30 days</div>
    ${recent.length ? `<div class="list">${recent.slice(0, 20).map((m) => `
      <a href="#session-${encodeURIComponent(m.sessionId)}">
        <div class="grow"><div class="title ellipsis">${esc(m.ex.name)}</div>
          <div class="small muted">${[liftReps(m.set, m.measure), fmtDate(m.date)].filter(Boolean).join(" · ")}</div></div>
        <b class="num" style="white-space:nowrap">${liftText(m.value, m.measure, m.ex)}</b>
      </a>`).join("")}</div>` : `<div class="empty small">No new bests in the last 30 days</div>`}`;
  return { title: "Progress", tab: "progress", body };
}

/** The automatic choice of exercises to track: the favorites when ever logged, then the most
 *  used exercises of the last half year, eight at most. */
function automaticTracked() {
  const used = [...state.usage.entries()].filter(([id, u]) => u.recent >= 3 && exercise(id)?.increment > 0)
    .sort((a, b) => b[1].recent - a[1].recent).map(([id]) => id);
  return [...new Set([...favorites().filter((id) => state.index.has(id)), ...used])].slice(0, 8);
}

/** The exercises on the dashboard: the user's choice (`tracked` in the program), else the automatic one. */
const chosenTracked = () => (state.program.tracked ?? automaticTracked()).filter((id) => exercise(id));

function strengthSection(now) {
  const tracked = chosenTracked().filter((id) => state.index.has(id));
  if (!tracked.length) return "";
  const pick = tracked.includes(state.ui.progressEx) ? state.ui.progressEx : tracked[0];
  const range = state.ui.progressRange ?? defaultRange(state.index.get(pick).map((x) => x.date), now);
  const day = (d, year) => fmtDate(d, { day: "numeric", month: "short", ...(year ? { year: "numeric" } : {}) });
  const tiles = tracked.map((id) => {
    const { best, measure } = trackRecord(state.index.get(id), exercise(id), freshSince(id));
    if (!best) return "";
    const fresh = !best.start && (now - best.date) / DAY_MS <= 30;
    const old = best.date.getFullYear() !== now.getFullYear();
    return `
      <button class="tile ${id === pick ? "on" : ""}" data-action="progress-ex" data-id="${id}">
        <div class="small tile-name">${fitName(exercise(id).name, `${starMark(id)} `)}</div>
        <div class="row" style="gap:6px;align-items:baseline"><b class="tile-value grow num">${liftText(best.value, measure, exercise(id))}</b>${fresh ? `<b class="small mode-up">New</b>` : ""}</div>
        <div class="small muted ellipsis">${[liftReps(best.set, measure), day(best.date, old)].filter(Boolean).join(" · ")}</div>
      </button>`;
  }).join("");
  const from = rangeStart(range, now);
  const { sessions, measure } = trackRecord(state.index.get(pick), exercise(pick), freshSince(pick));
  const points = sessions.filter((p) => !from || p.date >= from)
    .map((p) => ({ ...p, tip: `${day(p.date, true)}${p.isNew && !p.start ? ", new best" : ""}: ${liftText(p.value, measure, exercise(pick))}${timesReps(p.set, measure)}` }));
  return `
    <section class="card">
      <div class="row"><div class="eyebrow grow">Your best lifts</div><a class="small link-text" href="#tracked">Edit ›</a></div>
      <div class="row" style="margin-top:14px"><b class="grow ellipsis">${starMark(pick)} ${esc(exercise(pick).name)}</b>
        <span class="small muted best-key"><i></i>New best</span></div>
      <div class="small muted">Best set of each workout</div>
      ${lineChart(points, { from: from && points.length ? from : null })}
      <div class="chips">${rangeChips("progress-range", range)}</div>
      <a class="small link-text best-more" href="#exercise-${pick}">Full track record ›</a>
      <div class="tiles" style="margin-top:16px">${tiles}</div>
    </section>`;
}

/** The diet phases as dated bands from each phase's start to the next one's, the last until now. */
function phaseBands(now) {
  const list = (state.program.phases ?? []).slice().sort((a, b) => a.date.localeCompare(b.date));
  return list.map((p, i) => ({ phase: p.phase, from: new Date(`${p.date}T00:00:00`), to: list[i + 1] ? new Date(`${list[i + 1].date}T00:00:00`) : now }))
    .filter((b) => b.phase !== "maintain");
}
const currentPhase = () => (state.program.phases ?? []).slice().sort((a, b) => a.date.localeCompare(b.date)).at(-1);

/**
 * Bodyweight: the weigh-ins as dots, their trend as a line (see weightTrend), and the bulk and
 * cut phases as tinted bands. Above the chart: the trend now and its change per week over the
 * 4 weeks before the latest weigh-in.
 */
function bodyweightCard(now) {
  const all = weightTrend(weighIns());
  const range = state.ui.bwRange ?? "1Y";
  const from = rangeStart(range, now);
  const points = all.filter((p) => !from || p.date >= from)
    .map((p) => ({ ...p, tip: `${fmtDate(p.date)}: ${fmtKg(p.kg)} kg, trend ${p.trend.toFixed(1)}` }));
  const last = all.at(-1);
  const before = last && all.findLast((p) => (last.date - p.date) / DAY_MS >= 28);
  const perWeek = before ? ((last.trend - before.trend) / ((last.date - before.date) / DAY_MS)) * 7 : null;
  const phase = currentPhase();
  const bands = phaseBands(now);
  return `
    <section class="card">
      <div class="row"><div class="eyebrow grow">Bodyweight${phase && phase.phase !== "maintain" ? ` · ${PHASES[phase.phase]}` : ""}</div>
        <a class="small link-text" href="#body">Weigh-ins ›</a></div>
      ${last ? `<div class="row" style="gap:8px;align-items:baseline;margin-top:6px"><b class="tile-value">${last.trend.toFixed(1)}</b><span class="small muted">kg trend</span>
        ${perWeek == null ? "" : `<span class="small muted">${perWeek >= 0 ? "+" : "−"}${Math.abs(perWeek).toFixed(2)} kg per week</span>`}</div>
        <div class="legend"><span><i class="raw"></i>Weigh-ins</span><span><i class="trend"></i>Trend</span>
          ${bands.some((b) => b.phase === "bulk") ? `<span><i class="bulk"></i>Bulk</span>` : ""}${bands.some((b) => b.phase === "cut") ? `<span><i class="cut"></i>Cut</span>` : ""}</div>
        ${weightChart(points, bands, { from: from && points.length ? from : null })}
        <div class="chips">${rangeChips("bw-range", range)}</div>`
        : `<p class="small muted" style="margin:6px 0 0">No weigh-ins yet. Log one at the top of a workout or under Weigh-ins.</p>`}
    </section>`;
}

/** The weigh-ins: a form to add one, and the list, newest first. Swiping a weigh-in to the left
 *  reveals Delete. */
export function bodyView() {
  const list = weighIns().reverse();
  const today = localIso(new Date()).slice(0, 10);
  const body = `
    <section class="card">
      <div class="eyebrow">Add a weigh-in</div>
      <div class="weigh-form" style="margin-top:8px">
        <input class="search" type="date" id="weigh-date" value="${today}" max="${today}">
        <input class="search num" id="weigh-kg" inputmode="decimal" placeholder="${fmtKg(bodyweight())} kg">
        <button class="btn small primary" data-action="weigh-add">Add</button>
      </div>
      <p class="small muted" style="margin:8px 0 0">The latest weigh-in is the bodyweight for pull-ups, dips and other bodyweight exercises.</p>
    </section>
    <section class="card">
      <div class="eyebrow">Phase from today</div>
      <div class="chips" style="margin-top:8px">${Object.entries(PHASES).map(([key, label]) =>
        `<button class="chip ${(currentPhase()?.phase ?? "maintain") === key ? "on" : ""}" data-action="phase" data-p="${key}">${label}</button>`).join("")}</div>
      ${(state.program.phases ?? []).length ? `<div class="list" style="margin-bottom:0">${(state.program.phases ?? []).slice().sort((a, b) => b.date.localeCompare(a.date)).map((p) => `
        <div class="weigh" data-swipe>
          <span class="grow">${PHASES[p.phase]} from ${fmtDate(new Date(`${p.date}T12:00:00`), { day: "numeric", month: "short", year: "numeric" })}</span>
          <button class="swipe-del" data-action="phase-del" data-date="${p.date}">Delete</button>
        </div>`).join("")}</div>` : ""}
    </section>
    ${list.length ? `<div class="eyebrow section-title">${plural(list.length, "weigh-in")} · swipe left to delete</div>
    <div class="list">${list.map((w) => `
      <div class="weigh" data-swipe>
        <span class="grow">${fmtDate(new Date(`${w.date}T12:00:00`), { weekday: "short", day: "numeric", month: "short", year: "numeric" })}</span>
        <b class="num">${fmtKg(w.kg)} kg</b>
        <button class="swipe-del" data-action="weigh-del" data-date="${w.date}">Delete</button>
      </div>`).join("")}</div>` : ""}`;
  return { title: "Bodyweight", back: "#progress", body };
}

/** The exercises whose best lifts the dashboard shows: reorder, remove, add, or return to the automatic choice. */
export function trackedView() {
  const list = chosenTracked();
  const own = Boolean(state.program.tracked);
  const body = `
    <p class="small muted" style="margin:4px 4px 0">${own ? "Your choice of exercises for the dashboard." : "Chosen automatically: your favorites, then the exercises you logged most in the last half year. Any change here makes it your own choice."}</p>
    <div class="list">${list.map((id, i) => `
      <div class="tpl-row"><div class="row">
        <button class="grip" data-drag=".tpl-row" data-drag-action="tracked-move" aria-label="Drag to reorder">${icon.grip}</button>
        ${starMark(id)}<span class="grow ellipsis tpl-name">${esc(exercise(id).name)}</span>
        <button class="icon-btn" data-action="tracked-remove" data-i="${i}" aria-label="Remove">✕</button>
      </div></div>`).join("") || `<div class="empty">No exercises</div>`}</div>
    <button class="btn block primary" data-action="tracked-add">+ Add exercise</button>
    ${own ? `<button class="btn block" style="margin-top:8px" data-action="tracked-auto">Use the automatic choice</button>` : ""}`;
  return { title: "Dashboard exercises", back: "#progress", body };
}

/** Change the user's list, starting from the automatic one on the first change. */
function changeTracked(change) {
  const list = chosenTracked();
  change(list);
  state.program.tracked = list;
  return saveProgram();
}
actions["tracked-move"] = ({ from, to }) => changeTracked((list) => moveItem(list, +from, +to));
actions["tracked-remove"] = ({ i }) => changeTracked((list) => { list.splice(+i, 1); });
actions["tracked-add"] = () => openSheet({
  title: "Add to the dashboard", exclude: chosenTracked(),
  pick: async (id) => { await changeTracked((list) => { list.push(id); }); closeSheet(); },
});
actions["tracked-auto"] = () => {
  delete state.program.tracked;
  return saveProgram();
};

actions["bw-range"] = ({ v }) => { state.ui.bwRange = v; };
/** Start a phase today, replacing a phase change made earlier today. */
actions.phase = ({ p }) => {
  const today = localIso(new Date()).slice(0, 10);
  state.program.phases = [...(state.program.phases ?? []).filter((x) => x.date !== today), { date: today, phase: p }];
  return saveProgram();
};
actions["phase-del"] = ({ date }) => {
  state.program.phases = (state.program.phases ?? []).filter((x) => x.date !== date);
  return saveProgram();
};
actions["weigh-add"] = () => {
  const date = document.getElementById("weigh-date").value;
  const kg = parseFloat(document.getElementById("weigh-kg").value.replace(",", "."));
  if (!/^\d{4}-\d\d-\d\d$/.test(date) || !(kg > 0)) {
    toast("Enter a date and a weight");
    return "keep";
  }
  return setWeight(date, Math.round(kg * 10) / 10);
};
actions["weigh-del"] = ({ date }) => setWeight(date, null);

// The first tap on a tile shows its chart, and a tap on the tile that is shown opens the exercise.
actions["progress-ex"] = ({ id }, el) => {
  if (!el.classList.contains("on")) state.ui.progressEx = id;
  else {
    location.hash = `#exercise-${id}`;
    return "keep";
  }
};
actions["progress-range"] = ({ v }) => { state.ui.progressRange = v; };
