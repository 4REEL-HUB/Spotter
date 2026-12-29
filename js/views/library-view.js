// The exercise library and the page of one exercise: its records, its progress over time, its
// targets and its recent sessions.

import { state, freshSince, exercise, pattern, bodyweight, saveProgram } from "../state.js";
import { exerciseCategory, CATEGORY_LABEL, favorites, avoided, toggleAvoid, startFresh } from "../program.js";
import { star, starMark } from "./star.js";
import { trainingRows } from "./training.js";
import { exerciseSeries, records, bestSet, muscleShares, trackRecord } from "../history.js";
import { loadFor, repsFor, effectiveLoad } from "../progression.js";
import { MUSCLES, MINOR_MUSCLES, isSprint, byDistance } from "../library.js";
import { lineChart, compact, rangeStart, rangeChips } from "../charts.js";
import { actions, esc, ago, cap, fmtDate, fmtKg, searchField, setsText, liftText, liftReps, timesReps, plural } from "../ui.js";

const METRICS = { e1rm: "Est. 1RM", top: "Heaviest", volume: "Set volume" };

export function libraryView() {
  const muscles = ["all", ...MUSCLES, ...MINOR_MUSCLES];
  const chips = muscles.map((m) => `<button class="chip ${(state.ui.muscle ?? "all") === m ? "on" : ""}" data-action="lib-muscle" data-m="${m}" style="text-transform:capitalize">${m}</button>`).join("");
  const body = `
    ${searchField("lib-search", "Search exercises", state.ui.libQuery ?? "")}
    <div class="chips" style="margin-top:10px">${chips}</div>
    <div id="lib-list">${libraryList()}</div>`;
  return { title: "Library", tab: "library", body };
}

function libraryList() {
  const q = (state.ui.libQuery ?? "").trim().toLowerCase();
  const m = state.ui.muscle ?? "all";
  const list = [...state.library.exercises.values()]
    .filter((e) => (m === "all" || e.muscle === m) && (!q || e.name.toLowerCase().includes(q)))
    .map((e) => ({ e, entries: state.index.get(e.id) }))
    .sort((a, b) => (b.entries?.at(-1).date ?? 0) - (a.entries?.at(-1).date ?? 0) || a.e.name.localeCompare(b.e.name));
  if (!list.length) return `<div class="empty">No exercises found</div>`;
  const favorite = list.filter(({ e }) => favorites().includes(e.id));
  const other = list.filter(({ e }) => !favorites().includes(e.id));
  const section = (title, items) => (items.length ? `${title ? `<div class="eyebrow section-title">${title}</div>` : ""}<div class="list">${items.map(libraryRow).join("")}</div>` : "");
  return favorite.length ? section("Favorites", favorite) + section("Other exercises", other) : section("", other);
}

/** A row of the Library: star, name, muscle, equipment and last session, and the best ever. */
function libraryRow({ e, entries }) {
  const last = entries?.at(-1);
  const { best, measure } = last ? trackRecord(entries, exercise(e.id), freshSince(e.id)) : {};
  return `
    <a href="#exercise-${e.id}">
      <div class="grow"><div class="title ellipsis">${starMark(e.id)} ${esc(e.name)}</div>
        <div class="small muted">${esc(cap(e.muscle))} · ${esc(e.equipment)}${last ? ` · ${ago(last.date)}` : ""}</div></div>
      ${best ? `<div class="num" style="text-align:right;white-space:nowrap"><b>${liftText(best.value, measure, exercise(e.id))}</b><div class="small muted">Best</div></div>` : ""}
    </a>`;
}

export function exerciseView(id) {
  const e = exercise(id);
  if (!e) return { title: "Exercise", back: "#library", body: `<div class="empty">Unknown exercise</div>` };
  const entries = state.index.get(id) ?? [];
  const head = `
    <div class="row" style="justify-content:space-between;gap:8px">
      <div class="small muted">${esc(pattern(id).label)} · ${esc(e.equipment)}</div>
      ${star(id)}
    </div>${muscleTags(id)}${cuesCard(id)}`;
  const body = entries.length ? head + trackCards(entries, e) + targetsCard(id, e) + estimates(id, entries, e)
    : head + `<div class="empty">No sessions with this exercise yet</div>` + targetsCard(id, e);
  return { title: e.name, back: "#library", body };
}

/** The muscles the exercise trains as tags, each filled from the left by the share of a set that
 *  counts for that muscle in the weekly sets (see muscleShares). */
export function muscleTags(id) {
  const tags = muscleShares(id, state.library).map(([m, share]) =>
    `<span class="muscle-tag" style="--share:${share * 100}%">${esc(cap(m))}</span>`).join("");
  return tags ? `<div class="muscle-tags">${tags}</div>` : "";
}

/** The exercise's two reference photos (start and end position) and its execution steps. The
 *  steps are collapsed so the records stay in view. */
function cuesCard(id) {
  const cue = state.library.cues.get(id);
  if (!cue) return "";
  const photos = cue.images.map((p) => `<img src="img/ex/${encodeURI(p)}" alt="" loading="lazy">`).join("");
  return `
    <section class="card cues">
      ${photos ? `<div class="cue-photos">${photos}</div>` : ""}
      <details><summary>How to perform</summary>
        <ol>${cue.steps.map((s) => `<li>${esc(s)}</li>`).join("")}</ol>
      </details>
    </section>`;
}

/** The exercise's track record: the best ever, every session in a chart, each new best with its date,
 *  and the latest sessions. All of it is what was really lifted. */
function trackCards(entries, e) {
  const { measure, sessions, milestones, best, allTime } = trackRecord(entries, e, freshSince(e.id));
  if (!best) return recentList(entries, new Set(), e);
  const day = (d) => fmtDate(d, { day: "numeric", month: "short", year: "numeric" });
  const lift = (value) => liftText(value, measure, e);
  const last = sessions.at(-1);
  const lastReps = liftReps(last.set, measure);
  const most = best.most ? `, up to ${plural(best.most.reps, "rep")} on ${day(best.most.date)}` : "";
  const range = state.ui.exRange ?? "1Y";
  const from = rangeStart(range);
  const points = sessions.filter((p) => !from || p.date >= from)
    .map((p) => ({ ...p, tip: `${day(p.date)}${p.isNew && !p.start ? ", new best" : ""}: ${lift(p.value)}${timesReps(p.set, measure)}` }));
  const row = (m) => {
    const reps = liftReps(m.set, measure);
    return `
    <a href="#session-${encodeURIComponent(m.sessionId)}"><div class="grow"><div class="title num">${lift(m.value)}${reps ? ` <span class="muted" style="font-weight:400">for ${reps}</span>` : ""}</div>
      <div class="small muted">${day(m.date)}${m.most ? ` · later ${plural(m.most.reps, "rep")}` : ""}</div></div>
      ${m.gain ? `<b class="num small mode-up">${measure === "help" ? "−" : "+"}${lift(m.gain).replace(/^\+| help$/g, "")}</b>` : `<span class="small muted">${m.fresh ? "Fresh start" : "Start"}</span>`}</a>`;
  };
  const rows = milestones.slice().reverse().map(row);
  return `
    <section class="card best-card">
      <div class="eyebrow">Your best${freshSince(e.id) ? " since your fresh start" : ""}</div>
      <div class="best-lift num"><b>${lift(best.value)}</b>${liftReps(best.set, measure) ? `<span>for ${liftReps(best.set, measure)}</span>` : ""}</div>
      <div class="small muted">${day(best.date)}${most}</div>
      ${allTime !== best ? `<div class="small muted">All-time: ${lift(allTime.value)}${liftReps(allTime.set, measure) ? ` for ${liftReps(allTime.set, measure)}` : ""}, ${day(allTime.date)}</div>` : ""}
      <div class="best-last small"><span class="muted">Last time, ${ago(last.date)}</span><b class="num">${lift(last.value)}${lastReps ? ` for ${lastReps}` : ""}</b></div>
    </section>
    <section class="card">
      <div class="row"><div class="eyebrow grow">${{ kg: "Heaviest weight", help: "Least help", reps: "Most reps", sec: "Longest time", sprints: "Sprints" }[measure]} per workout</div>
        <span class="small muted best-key"><i></i>New best</span></div>
      ${lineChart(points, { from: from && points.length ? from : null })}
      <div class="chips">${rangeChips("ex-range", range)}</div>
    </section>
    <div class="eyebrow section-title">Milestones</div>
    <div class="list">${rows.slice(0, 5).join("")}</div>
    ${rows.length > 5 ? `<details class="more"><summary>${rows.length - 5} earlier</summary><div class="list">${rows.slice(5).join("")}</div></details>` : ""}
    ${recentList(entries, new Set(milestones.filter((m) => !m.start).map((m) => m.sessionId)), e)}`;
}

/** Everything calculated from the estimated one-rep max, folded away below the track record. */
function estimates(id, entries, e) {
  if (byDistance(e) || !entries.some((x) => x.sets.some((s) => s.reps > 0))) return "";
  const { set, value } = records(entries, e, bodyweight()).e1rm;
  const example = e.load === "none" && set.kg ? ` Yours: ${set.reps} × ${fmtKg(set.kg)} kg suggests about ${fmtKg(Math.round(value))} kg.` : "";
  return `
    <details class="more"><summary>Estimates and calculator</summary>
      <p class="small muted" style="margin:0 4px 10px">Your one-rep max (1RM) is the most you could lift once. Spotter estimates it from sets with more reps.${example}</p>
      ${recordsCard(entries, e)}${calculatorCard(id, entries, e)}${chartCard(entries, e)}${repTable(entries, e)}
    </details>`;
}

/** Stat tiles of the exercise's records, each with the date it was set. */
function recordsCard(entries, e) {
  const r = records(entries, e, bodyweight());
  const current = exerciseSeries(entries.slice(-1), e, bodyweight())[0].e1rm;
  const tile = (label, value, sub) => `<div class="stat"><span>${label}</span><b>${value}</b><span>${sub}</span></div>`;
  const when = (rec) => fmtDate(rec.date, { day: "numeric", month: "short", year: "2-digit" });
  const bw = e.load === "add" ? " (with bodyweight)" : e.load === "subtract" ? " (bodyweight minus assistance)" : "";
  return `
    <div class="stats two">
      ${tile(`Est. 1RM now${bw}`, `${fmtKg(Math.round(current))} kg`, `last session, ${ago(entries.at(-1).date)}`)}
      ${tile("Best est. 1RM", `${fmtKg(Math.round(r.e1rm.value))} kg`, `${r.e1rm.set.reps} × ${fmtKg(r.e1rm.set.kg)} kg · ${when(r.e1rm)}`)}
      ${e.load === "subtract" ? "" : tile("Heaviest weight", `${fmtKg(r.heaviest.value)} kg`, `${r.heaviest.set.reps} reps · ${when(r.heaviest)}`)}
      ${tile("Best set volume", `${compact(r.bestSet.value)} kg`, `${r.bestSet.set.reps} × ${fmtKg(r.bestSet.set.kg)} kg · ${when(r.bestSet)}`)}
      ${tile("Sessions", entries.length, `since ${fmtDate(entries[0].date, { month: "short", year: "numeric" })}`)}
    </div>`;
}

/** The estimated one-rep max now (the best of the last session) and at the peak (the best ever). */
function strengths(entries, e) {
  return { now: exerciseSeries(entries.slice(-1), e, bodyweight())[0].e1rm, peak: records(entries, e, bodyweight()).e1rm.value };
}

/** The calculator's typed values, which belong to one exercise and start from the best set of its
 *  last session. `mode` is the value being typed: "kg" for reps at a weight, "reps" for the
 *  weight for a number of reps. */
function calcValues(id, entries) {
  if (state.ui.calc?.id !== id) {
    const best = bestSet(entries.at(-1).sets, exercise(id), bodyweight());
    state.ui.calc = { id, mode: state.ui.calc?.mode ?? "kg", kg: String(best.kg ?? 0), reps: String(best.reps) };
  }
  return state.ui.calc;
}

/** The calculator's predictions from a one-rep max (Epley, as in progression.js): the reps to
 *  failure at a logged weight kg, and the logged weight for `reps` reps to failure on the
 *  exercise's weight steps, rounded toward the easier side so that the prediction is one you can
 *  do. One rep is the estimated one-rep max itself, as in the rep records. */
const repsAt = (oneRm, kg, e) => Math.floor(repsFor(oneRm, effectiveLoad(kg, e, bodyweight()), 0) + 1e-9);
function weightFor(oneRm, reps, e) {
  const load = reps === 1 ? oneRm : loadFor(oneRm, reps, 0);
  const kg = e.load === "add" ? load - bodyweight() : e.load === "subtract" ? bodyweight() - load : load;
  const steps = kg / e.increment;
  return (e.load === "subtract" ? Math.ceil(steps - 1e-9) : Math.floor(steps + 1e-9)) * e.increment;
}

function calcResult(id) {
  const e = exercise(id);
  const entries = state.index.get(id);
  const c = calcValues(id, entries);
  const value = Number(String(c[c.mode]).replace(",", "."));
  const valid = c.mode === "kg" ? Number.isFinite(value) && value >= 0 : Number.isInteger(value) && value >= 1 && value <= 30;
  const show = (oneRm) => {
    if (!valid) return "–";
    if (c.mode === "reps") return `${fmtKg(Math.max(0, weightFor(oneRm, value, e)))} kg`;
    const reps = repsAt(oneRm, value, e);
    return reps < 1 ? "below 1 rep" : reps > 30 ? "30+ reps" : `${reps} ${reps === 1 ? "rep" : "reps"}`;
  };
  const { now, peak } = strengths(entries, e);
  return `
    <div class="stats two">
      <div class="stat"><span>Now</span><b class="num">${show(now)}</b><span>1RM ${fmtKg(Math.round(now))} kg</span></div>
      <div class="stat"><span>At your peak</span><b class="num">${show(peak)}</b><span>1RM ${fmtKg(Math.round(peak))} kg</span></div>
    </div>`;
}

function calculatorCard(id, entries, e) {
  if (!e.increment) return "";
  const c = calcValues(id, entries);
  const chip = (mode, label) => `<button class="chip small ${c.mode === mode ? "on" : ""}" data-action="calc-mode" data-v="${mode}">${label}</button>`;
  const bw = e.load === "add" ? " Weights are the added weight." : e.load === "subtract" ? " Weights are the assistance." : "";
  return `
    <section class="card calc">
      <div class="eyebrow">Calculator</div>
      <div class="chips" style="margin-top:8px">${chip("kg", "Reps at a weight")}${chip("reps", "Weight for reps")}</div>
      <label class="bw-row">
        <span class="grow">${c.mode === "kg" ? "Weight" : "Reps"}</span>
        <input class="num" inputmode="${c.mode === "kg" ? "decimal" : "numeric"}" value="${esc(c[c.mode])}" data-input="calc-input" data-id="${id}">
        <span class="small muted">${c.mode === "kg" ? "kg" : "reps"}</span>
      </label>
      <div id="calc-out">${calcResult(id)}</div>
      <p class="small muted" style="margin:0">Reps to failure, from your estimated one-rep max in your last session (now) and your best ever (peak).${bw}</p>
    </section>`;
}

function chartCard(entries, e) {
  const metric = state.ui.exMetric ?? "e1rm";
  const range = state.ui.exRange ?? "1Y";
  const from = rangeStart(range);
  const points = exerciseSeries(entries, e, bodyweight()).filter((p) => !from || p.date >= from)
    .map((p) => ({ date: p.date, value: p[metric], tip: `${fmtDate(p.date)}: ${metric === "volume" ? Math.round(p.volume).toLocaleString() : fmtKg(Math.round(p[metric] * 10) / 10)} kg` }));
  const chip = (action, key, value, label) => `<button class="chip small ${key === value ? "on" : ""}" data-action="${action}" data-v="${value}">${label}</button>`;
  return `
    <section class="card">
      <div class="chips">${Object.entries(METRICS).map(([k, label]) => chip("ex-metric", metric, k, label)).join("")}</div>
      ${lineChart(points, { from: from && points.length ? from : null })}
      <div class="chips">${rangeChips("ex-range", range)}</div>
    </section>`;
}

/**
 * For each rep count from 1 to 12: the heaviest weight ever lifted for at least that many reps,
 * with its date, and the estimated maximum for exactly that many reps to failure from the best
 * estimated one-rep max, rounded to 0.5 kg. For one rep that is the estimated one-rep max itself,
 * since the Epley formula, inverted at one rep, gives a weight just below it. A rep count whose
 * best reaches the estimate is marked.
 */
function repTable(entries, e) {
  if (e.load !== "none" || !e.increment) return "";
  const r = records(entries, e, bodyweight());
  const when = (d) => fmtDate(d, { day: "numeric", month: "short", year: "2-digit" });
  const rows = Array.from({ length: 12 }, (_, i) => i + 1).map((n) => {
    const best = r.reps.get(n);
    const estimate = Math.round((n === 1 ? r.e1rm.value : loadFor(r.e1rm.value, n, 0)) * 2) / 2;
    return `
      <div class="${best && best.value >= estimate ? "at-best" : ""}"><span class="rep-n">${n}</span>
        <span class="grow num">${best ? `<b>${fmtKg(best.value)} kg</b> <span class="small muted">${when(best.date)}</span>` : `<span class="muted">–</span>`}</span>
        <span class="num muted">${fmtKg(estimate)} kg</span></div>`;
  }).join("");
  return `
    <div class="eyebrow section-title">Rep records</div>
    <p class="small muted" style="margin:0 4px 6px">Best is the heaviest weight you lifted for at least that many reps. Estimated is the maximum
      for exactly that many reps to failure from your best estimated one-rep max of ${fmtKg(Math.round(r.e1rm.value * 2) / 2)} kg
      (${r.e1rm.set.reps} × ${fmtKg(r.e1rm.set.kg)} kg, ${when(r.e1rm.date)}). Highlighted rows are where your best has reached the estimate.</p>
    <div class="list rep-table">
      <div class="small muted"><span class="rep-n">Reps</span><span class="grow">Best</span><span>Estimated</span></div>
      ${rows}</div>`;
}

/** A sprint has a rest and nothing else to set. */
const sprintCard = (id) => `
    <section class="card">
      <div class="eyebrow">Training</div>
      ${trainingRows("exercise", id, ["rest"])}
      ${freshRow(id)}
      <p class="small muted" style="margin:8px 0 0">Every sprint counts as one set.</p>
    </section>`;

/** A fresh start from the last workout, or back to the whole log. */
function freshRow(id) {
  const last = state.index.get(id)?.at(-1), fresh = freshSince(id);
  if (!last) return "";
  return `<div class="tv-row">
        <div class="grow">${fresh ? `Fresh start on ${fmtDate(fresh, { day: "numeric", month: "short", year: "numeric" })}` : "Fresh start"}</div>
        <button class="chip small" data-action="fresh" data-id="${id}" data-session="${fresh ? "" : esc(last.sessionId)}">${fresh ? "Undo" : "From last workout"}</button>
      </div>`;
}

/** The exercise's training values, which follow its category until set here, and its weight step. */
function targetsCard(id, e) {
  if (isSprint(e)) return sprintCard(id);
  const own = state.program.exercises[id]?.increment != null;
  const step = (d) => `<button data-action="increment-step" data-id="${id}" data-d="${d}" aria-label="${d < 0 ? "Smaller" : "Larger"} step">${d < 0 ? "−" : "+"}</button>`;
  return `
    <section class="card">
      <div class="eyebrow">Training</div>
      <p class="small muted" style="margin:6px 0 2px">Values of ${CATEGORY_LABEL[exerciseCategory(id)]} in <a class="link-text" href="#setup">Settings</a>, unless set here.</p>
      ${trainingRows("exercise", id, byDistance(e) ? ["rest"] : null)}
      <div class="tv-row">
        <div class="grow">Weight step${own ? `<button class="tv-reset" data-action="increment-reset" data-id="${id}">Custom · Reset</button>` : ""}</div>
        <div class="mini-stepper">${step(-1)}<span class="num">${fmtKg(e.increment)} kg</span>${step(1)}</div>
      </div>
      ${freshRow(id)}
      <div class="tv-row">
        <div class="grow">Suggest this exercise</div>
        <button class="chip small ${avoided(id) ? "" : "on"}" data-action="avoid" data-id="${id}">${avoided(id) ? "Off" : "On"}</button>
      </div>
      ${e.equipment === "dumbbell" ? `<div class="small muted" style="margin-top:8px">Dumbbell weights are the total of both dumbbells.</div>` : ""}
    </section>`;
}

/** The latest sessions, with those that brought a new best marked. */
function recentList(entries, bests, e) {
  return `<div class="eyebrow section-title">Recent sessions</div><div class="list">${entries.slice(-8).reverse().map((x) => `
    <a href="#session-${encodeURIComponent(x.sessionId)}"><div class="grow"><div class="title">${fmtDate(x.date)}</div>
      <div class="small muted">${esc(setsText(x.sets.map(({ rir, ...set }) => set), e))}</div></div>${bests.has(x.sessionId) ? `<b class="small mode-up" style="white-space:nowrap">New best</b>` : ""}</a>`).join("")}</div>`;
}

actions.fresh = ({ id, session }) => startFresh(id, session ? state.sessions.find((s) => s.id === session).start : null);
actions.avoid = ({ id }) => toggleAvoid(id);
actions["lib-muscle"] = ({ m }) => { state.ui.muscle = m; };
actions["lib-search"] = (_, el) => {
  state.ui.libQuery = el.value;
  document.getElementById("lib-list").innerHTML = libraryList();
  return "keep";
};
actions["calc-mode"] = ({ v }) => { state.ui.calc.mode = v; };
actions["calc-input"] = ({ id }, el) => {
  state.ui.calc[state.ui.calc.mode] = el.value;
  document.getElementById("calc-out").innerHTML = calcResult(id);
  return "keep";
};
actions["ex-metric"] = ({ v }) => { state.ui.exMetric = v; };
actions["ex-range"] = ({ v }) => { state.ui.exRange = v; };
const STEPS = [0, 0.5, 1, 1.25, 2, 2.5, 4, 5, 10];
actions["increment-step"] = ({ id, d }) => {
  const i = Math.min(STEPS.length - 1, Math.max(0, STEPS.findIndex((s) => s >= exercise(id).increment) + +d));
  state.program.exercises[id] = { ...state.program.exercises[id], increment: STEPS[i] };
  return saveProgram();
};
actions["increment-reset"] = ({ id }) => {
  const { increment: _, ...rest } = state.program.exercises[id];
  if (Object.keys(rest).length) state.program.exercises[id] = rest;
  else delete state.program.exercises[id];
  return saveProgram();
};
