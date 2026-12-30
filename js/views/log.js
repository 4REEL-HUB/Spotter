// History: logged sessions by month with their exercises and best sets, and the page of one
// session, which can also be edited (see editor.js).

import { state, freshSince, exercise, bodyweight, saveSessions, deleteSession } from "../state.js";
import { working, volumeOf, bestSet, setCount, setE1rm, sessionBest, recentBest } from "../history.js";
import { actions, icon, ask, choose, esc, fmtDate, fmtKg, fmtLoad, onOther, fitName, plural, ordinal, toast, sprintSet, carrySet, RECORD_LABEL, LIFT_LABEL, liftText } from "../ui.js";
import { isSprint, isCarry, byDistance, bodyOnly, blankSet } from "../library.js";
import { SET_TYPES, SET_TYPE_LABEL, startFresh } from "../program.js";
import { freshStartAfter } from "../goal.js";
import { isWorking, workingSets, addWorkingSet } from "../workout.js";
import { editor } from "./editor.js";
import { starMark } from "./star.js";
import { CARDIO, cleanBpm, sessionCardio } from "../cardio.js";
import "./calendar.js";

const PAGE = 30;
/** The cardio of a session, one line each. */
const peakBpm = (c) => (c.bpm ? `<span class="peak" aria-label="Peak heart rate">${icon.heart}${c.bpm}</span>` : "");
const cardioLines = (s) => (s.cardio ?? []).map((c) => `<div class="hist-line"><span>${CARDIO[c.kind]}</span><span class="num muted">${c.min} min${c.bpm ? ` · ${peakBpm(c)}` : ""}</span></div>`).join("");
/** The cardio of a workout on its own page: a card per activity, titled by its name, with its minutes and peak heart rate. */
const cardioCards = (s) => (s.cardio ?? []).map((c) => `<section class="card"><div class="eyebrow">${CARDIO[c.kind]}</div>
      <div class="plan-row cardio-time"><b class="num">${c.min} min</b><span class="num muted">${peakBpm(c)}</span></div></section>`).join("");
/** "W", "D" or "M" for warm-ups, drop sets and myo-reps mini-sets; working sets are numbered. */
const setLabel = (x) => (x.warmup ? "W" : x.type === "drop" ? "D" : x.type === "myo" ? "M" : null);
const time = (d) => d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/** A set in words: "5 × 100 kg", "8 × +10 kg" for added weight, "12 reps" without weight. */
function setText(s, ex) {
  if (!s) return "";
  if (sprintSet(s)) return `${s.dist} m`;
  if (carrySet(s)) return `${s.dist} steps × ${fmtKg(s.kg)} kg`;
  if (!s.kg) return `${s.reps} reps`;
  return `${s.reps} × ${ex?.load === "add" ? "+" : ex?.load === "subtract" ? "−" : ""}${fmtKg(s.kg)} kg`;
}

export function historyView() {
  const shown = state.sessions.slice().reverse().slice(0, state.ui.historyLimit ?? PAGE);
  if (!shown.length) return { title: "History", tab: "log", body: `<div class="empty">No workouts yet</div>` };
  let month = "";
  const parts = [];
  for (const s of shown) {
    const date = new Date(s.start);
    const m = fmtDate(date, { month: "long", year: "numeric" });
    if (m !== month) {
      parts.push(`<div class="eyebrow section-title">${esc(m)}</div>`);
      month = m;
    }
    const sets = s.exercises.flatMap((e) => working(e.sets));
    const prs = state.records.get(s.id)?.length ?? 0;
    const lines = s.exercises.map((e) => {
      const ex = exercise(e.ex);
      const work = working(e.sets);
      const extra = work.some((x) => x.type === "drop") ? " + drop" : work.some((x) => x.type === "myo") ? " + myo" : "";
      return `<div class="hist-line">${fitName(ex?.name ?? e.ex, `${work.filter((x) => !x.type).length} × ${starMark(e.ex)} `, extra)}
        <span class="num muted">${esc(setText(ex && bestSet(work, ex, bodyweight()), ex))}</span></div>`;
    }).join("");
    parts.push(`
      <a class="card hist" data-key="${esc(s.id)}" href="#session-${encodeURIComponent(s.id)}">
        <div class="row">
          <div class="grow"><b>${esc(s.name)}</b>
            <div class="small muted">${fmtDate(date)} · ${time(date)}${s.durationMin ? ` · ${s.durationMin} min` : ""}</div></div>
          ${prs ? `<span class="pr-badge">${plural(prs, "PR")}</span>` : ""}
        </div>
        <div class="small muted hist-meta">${[...(s.exercises.length ? [plural(setCount(sets), "working set"), ...(volumeOf(sets) ? [`${Math.round(volumeOf(sets)).toLocaleString()} kg`] : [])] : []),
          ...(sessionCardio(s) ? [`${sessionCardio(s)} min of cardio`] : [])].join(" · ")}</div>
        ${lines}${cardioLines(s)}
      </a>`);
  }
  const more = state.sessions.length > shown.length ? `<button class="btn block" data-action="more-history">Show more</button>` : "";
  return { title: "History", tab: "log", body: `<button class="btn block" style="margin-top:8px" data-action="calendar">Show calendar</button>` + parts.join("") + more };
}

/** After a workout with exercises that had been left alone for a long time: whether to start those fresh. */
function freshCard(s) {
  const list = s.exercises.flatMap(({ ex: id }) => {
    const ex = exercise(id), entries = state.index.get(id) ?? [];
    const i = entries.findIndex((e) => e.sessionId === s.id);
    const on = state.program.fresh?.[id] === s.start;
    const away = ex && (on || !freshSince(id) || freshSince(id) < new Date(s.start)) ? freshStartAfter(entries, i, ex, bodyweight()) : 0;
    return away ? [{ id, away, on }] : [];
  });
  if (!list.length) return "";
  const open = list.filter((x) => !x.on);
  return `
      <section class="card fresh">
        <div class="eyebrow">Welcome back</div>
        <p>With a fresh start, new bests count from today. Your old records stay in your history.</p>
        ${list.map(({ id, away, on }) => `<div class="tv-row"><div class="grow"><b>${esc(exercise(id).name)}</b><div class="small muted">${Math.round(away / 7)} weeks away</div></div>
          <button class="chip small ${on ? "on" : ""}" data-action="fresh" data-id="${id}" data-session="${on ? "" : esc(s.id)}">${on ? "Fresh start ✓" : "Start fresh"}</button></div>`).join("")}
        ${open.length > 1 ? `<button class="btn block" data-action="fresh-all" data-ids="${open.map((x) => x.id).join(" ")}" data-session="${esc(s.id)}">Start all of them fresh</button>` : ""}
      </section>`;
}
actions["fresh-all"] = async ({ ids, session }) => {
  const { start } = state.sessions.find((s) => s.id === session);
  for (const id of ids.split(" ")) await startFresh(id, start);
};

/** The exercises that went better than in any workout of the last three months, except those with a record. */
function recentBestCard(s, prs) {
  const lines = [...new Set(s.exercises.map((e) => e.ex))].filter((id) => exercise(id) && !prs.some((r) => r.ex === id)).map((id) => {
    const best = recentBest(state.index.get(id) ?? [], s.id, exercise(id), bodyweight());
    if (!best) return "";
    const text = best.kind === "lift" ? `${{ ...LIFT_LABEL, sprints: "Most sprints" }[best.measure]} ${liftText(best.value, best.measure, exercise(id))}`
      : `${RECORD_LABEL[best.kind]} ${Math.round(best.value).toLocaleString()} kg`;
    return `<div class="plan-row"><b class="pr-val">${fitName(exercise(id).name)}</b><span class="num">${text}</span></div>`;
  }).join("");
  return lines ? `<section class="card recent-best"><h3 class="pr-title">Best in the last 3 months</h3>${lines}</section>` : "";
}

/** The screen after finishing a workout: its number, its stats and its records. */
export function summaryView(id) {
  const s = state.sessions.find((x) => x.id === id);
  if (!s) return sessionView(id);
  const work = s.exercises.flatMap((e) => working(e.sets));
  const prs = state.records.get(id) ?? [];
  const unit = (r) => `${Math.round(r.value).toLocaleString()} kg`;
  const lines = prs.map((r) => `<div class="plan-row"><b class="pr-val">${fitName(exercise(r.ex)?.name ?? r.ex)}</b><span class="num">${RECORD_LABEL[r.kind]} ${unit(r)}</span></div>`).join("");
  return {
    title: "Workout done",
    body: `
      <div class="well-done">
        <h2>Well done!</h2>
        <p>You completed your ${ordinal(state.sessions.findIndex((x) => x.id === id) + 1)} workout.</p>
      </div>
      <div class="stats">
        <div class="stat"><b class="num">${s.durationMin ?? "–"}</b><span>minutes</span></div>
        <div class="stat"><b class="num">${setCount(work)}</b><span>working sets</span></div>
        <div class="stat"><b class="num">${Math.round(volumeOf(work)).toLocaleString()}</b><span>kg volume</span></div>
      </div>
      ${prs.length ? `<section class="card"><h3 class="pr-title">${plural(prs.length, "personal record")}</h3>${lines}</section>` : ""}
      ${recentBestCard(s, prs)}
      ${freshCard(s)}
      ${cardioCards(s)}
      <a class="btn block primary" href="#today">Done</a>
      <a class="btn block" style="margin-top:8px" href="#session-${encodeURIComponent(id)}">View workout</a>`,
  };
}

export function sessionView(id) {
  const s = state.sessions.find((x) => x.id === id);
  if (!s) return { title: "Workout", back: "#history", within: "log", body: `<div class="empty">Workout not found</div>` };
  const editing = state.ui.editing === id;
  return {
    title: s.name, back: "#history", within: "log", body: editing ? editBody(s) : viewBody(s),
    right: `<button class="btn small ${editing ? "primary" : ""}" data-action="s-edit" data-id="${esc(id)}">${editing ? "Done" : "Edit"}</button>`,
  };
}

/** The screen that finishing the last workout gave, once more. The confetti is only for finishing. */
actions.overview = ({ id }) => {
  location.hash = `#done-${encodeURIComponent(id)}`;
  return "keep";
};

function viewBody(s) {
  const date = new Date(s.start);
  const work = s.exercises.flatMap((e) => working(e.sets));
  const prs = state.records.get(s.id) ?? [];
  return `
    <div class="eyebrow" style="margin-top:8px">${fmtDate(date, { weekday: "long", day: "numeric", month: "long", year: "numeric" })} · ${time(date)}</div>
    <div class="stats">
      <div class="stat"><b class="num">${s.durationMin ?? "–"}</b><span>minutes</span></div>
      <div class="stat"><b class="num">${setCount(work)}</b><span>working sets</span></div>
      <div class="stat"><b class="num">${Math.round(volumeOf(work)).toLocaleString()}</b><span>kg volume</span></div>
    </div>
    ${state.sessions.at(-1) === s ? `<button class="btn block primary" style="margin-bottom:12px" data-action="overview" data-id="${esc(s.id)}">Overview</button>` : ""}
    ${prs.length ? `<div class="pr-strip">${plural(prs.length, "personal record")}</div>` : ""}
    ${cardioCards(s)}
    ${s.exercises.map((e) => viewCard(e, prs)).join("")}`;
}

/** The exercise editor with the start, the duration and every logged set. */
const editBody = (s) => `
  ${editor({
    name: s.name,
    list: s.exercises,
    edit,
    sets: workingSets,
    step: stepSets,
    add: (x, ex) => { x.exercises.push({ ex, sets: [blankSet(exercise(ex))] }); },
    replace: (x, i, ex) => {
      const e = x.exercises[i];
      if (isSprint(exercise(e.ex)) !== isSprint(exercise(ex)) || isCarry(exercise(e.ex)) !== isCarry(exercise(ex))) e.sets = e.sets.map(() => blankSet(exercise(ex)));
      e.ex = ex;
    },
    question: "Remove this exercise and its sets from the workout?",
    fields: `
      <div class="fields" style="margin-top:4px">
        <div><div class="field-label">Start</div><input class="search" type="datetime-local" value="${s.start.slice(0, 16)}" data-change="s-field" data-f="start"></div>
        <div><div class="field-label">Minutes</div><input class="search num" inputmode="numeric" value="${s.durationMin ?? ""}" data-change="s-field" data-f="durationMin"></div>
        ${(s.cardio ?? []).map((c, i) => `<div><div class="field-label">${CARDIO[c.kind]}, minutes</div><input class="search num" inputmode="numeric" value="${c.min}" data-change="s-cardio" data-i="${i}"></div>
          <div><div class="field-label">Peak bpm</div><input class="search num" inputmode="numeric" maxlength="3" placeholder="–" value="${c.bpm ?? ""}" data-change="s-bpm" data-i="${i}"></div>`).join("")}
      </div>`,
    rows: setRows,
  })}
  <button class="btn block danger" style="margin-top:8px" data-action="delete-session" data-id="${esc(s.id)}">Delete workout</button>`;

function viewCard(e, prs) {
  const ex = exercise(e.ex);
  let n = 0;
  const mine = prs.filter((r) => r.ex === e.ex);
  const isPr = (kind) => mine.some((r) => r.kind === kind);
  const best = ex && !byDistance(ex) && !bodyOnly(ex) && working(e.sets).length ? sessionBest(working(e.sets), ex, bodyweight()) : null;
  const rows = e.sets.map((x) => `
    <div class="set static ${x.warmup ? "warm" : ""} ${x.type ? "fin" : ""}"><div class="set-main">
      <span class="idx">${setLabel(x) ?? ++n}</span>
      <span class="val num">${sprintSet(x) ? `${x.dist} m` : carrySet(x) ? `${x.dist} steps × ${fmtKg(x.kg)} kg` : x.kg ? `${x.reps} × ${fmtLoad(x.kg, x.as ? null : ex)} kg` : `${x.reps} reps`}</span>
      <span class="rir">${x.as ? esc(onOther(exercise(x.as)?.name ?? "")) : x.rir != null ? `RIR ${x.rir}` : ""}</span>
      <span class="e1rm num">${ex && !byDistance(ex) && !bodyOnly(ex) && !x.warmup && !x.type ? `1RM ${Math.round(setE1rm(x, ex, bodyweight()))}` : ""}</span>
    </div></div>`).join("");
  // The bests of this workout in plain text, and those that are records as pills below them.
  const stats = [
    ...(best ? [["e1rm", "Best 1RM", `${Math.round(best.e1rm)} kg`], ["volume", "Highest set volume", `${Math.round(best.volume).toLocaleString()} kg`]] : []),
    ...mine.filter((r) => r.kind === "weight" || !best).map((r) => [r.kind, RECORD_LABEL[r.kind], r.kind === "weight" ? `${fmtKg(r.value)} kg` : `${Math.round(r.value).toLocaleString()} kg`]),
  ];
  const plain = stats.filter(([kind]) => !isPr(kind)).map(([, label, value]) => `<span>${label} <b class="num">${value}</b></span>`).join("");
  const pills = stats.filter(([kind]) => isPr(kind)).map(([, label, value]) => `<span class="pr-badge num">${label} ${value} PR</span>`).join("");
  return `<section class="ex-card"><div class="ex-head">
      <a class="name" style="color:inherit;text-decoration:none" href="#exercise-${e.ex}">${esc(ex?.name ?? e.ex)}</a>
      ${plain ? `<div class="best small">${plain}</div>` : ""}
      ${pills ? `<div class="pr-tags">${pills}</div>` : ""}
      ${e.note ? `<div class="small muted">${esc(e.note)}</div>` : ""}</div>${rows}</section>`;
}

/** The sets of exercise i, each with its type, reps, weight and RIR. */
function setRows(e, i) {
  const field = (s, f, value) => `<input class="cell num" inputmode="decimal" value="${value ?? ""}" placeholder="–" data-change="s-set" data-e="${i}" data-s="${s}" data-f="${f}">`;
  let n = 0;
  return e.sets.map((x, s) => `
    <div class="edit-set">
      <button class="idx-btn ${x.warmup ? "warm" : ""} ${x.type ? "fin" : ""}" data-action="s-type" data-e="${i}" data-s="${s}" aria-label="Change set type">${setLabel(x) ?? ++n}</button>
      ${isCarry(exercise(e.ex)) ? `${field(s, "dist", x.dist)}<span class="muted">×</span>${field(s, "kg", x.kg)}<span class="unit two muted">steps × kg</span>`
        : isSprint(exercise(e.ex)) ? `${field(s, "dist", x.dist)}<span class="unit muted">m</span>`
        : x.as ? `${field(s, "reps", x.reps)}<span class="muted">×</span>${field(s, "kg", x.kg)}<span class="unit two muted">kg · ${esc(onOther(exercise(x.as)?.name ?? ""))}</span>`
        : bodyOnly(exercise(e.ex)) && !x.kg ? `${field(s, "reps", x.reps)}<span class="unit three muted">reps · RIR</span>${field(s, "rir", x.rir)}`
        : `${field(s, "reps", x.reps)}<span class="muted">×</span>${field(s, "kg", exercise(e.ex)?.load === "add" ? fmtLoad(x.kg, exercise(e.ex)) : x.kg)}<span class="muted">kg · RIR</span>${field(s, "rir", x.rir)}`}
      <button class="icon-btn" data-action="s-del-set" data-e="${i}" data-s="${s}" aria-label="Remove set">✕</button>
    </div>`).join("");
}

/** Add a working set like the last one (d = 1), or remove the last one (d = -1) unless it is the
 *  only one. */
function stepSets(e, d) {
  if (d > 0) addWorkingSet(e, ({ kg, reps, dist }) => ({ kg: kg ?? 0, reps, ...(dist ? { dist } : {}) }));
  else if (workingSets(e) > 1) e.sets.splice(e.sets.findLastIndex(isWorking), 1);
}

const editedSession = () => state.sessions.find((x) => x.id === state.ui.editing);

/** Apply a change to the open session and save it, marking it as edited for sync. */
async function edit(change) {
  const s = structuredClone(editedSession());
  change(s, s.exercises);
  s.exercises = s.exercises.filter((e) => e.sets.length);
  s.editedAt = Date.now();
  await saveSessions([s]);
}

actions["more-history"] = () => { state.ui.historyLimit = (state.ui.historyLimit ?? PAGE) + PAGE; };
actions["s-edit"] = ({ id }) => { state.ui.editing = state.ui.editing === id ? null : id; };
actions["s-field"] = ({ f }, el) => edit((s) => {
  if (f === "start" && el.value) s.start = `${el.value}:00`.slice(0, 19);
  if (f === "durationMin") s.durationMin = Number.parseInt(el.value, 10) || null;
});
// Cardio without minutes is removed.
actions["s-cardio"] = ({ i }, el) => edit((s) => {
  s.cardio[+i].min = Math.min(1440, Number.parseInt(el.value, 10) || 0);
  s.cardio = s.cardio.filter((c) => c.min >= 1);
  if (!s.cardio.length) delete s.cardio;
});
actions["s-bpm"] = ({ i }, el) => edit((s) => {
  const bpm = cleanBpm(el.value);
  if (bpm) s.cardio[+i].bpm = bpm;
  else delete s.cardio[+i].bpm;
});
actions["s-set"] = ({ e, s: i, f }, el) => edit((s) => {
  const set = s.exercises[+e].sets[+i];
  const v = parseFloat(el.value.replace(",", "."));
  if (f === "rir") {
    if (Number.isFinite(v)) set.rir = Math.max(0, Math.round(v));
    else delete set.rir;
  } else if (f === "dist") {
    if (v >= 1) set.dist = Math.round(v);
  } else if (Number.isFinite(v)) set[f] = f === "reps" ? Math.round(v) : v;
});
// A tap on the set number opens a picker of the set types.
actions["s-type"] = async ({ e, s: i }) => {
  const entry = editedSession().exercises[+e];
  const current = entry.sets[+i].warmup ? "warmup" : entry.sets[+i].type ?? "work";
  const pick = await choose("Set type", SET_TYPES.map((t) => ({ key: t || "work", label: SET_TYPE_LABEL[t || "work"], on: (t || "work") === current })));
  if (!pick || pick === current) return "keep";
  return edit((s) => {
    const target = s.exercises[+e].sets[+i];
    delete target.warmup;
    if (target.as) {
      delete target.as;
      target.kg = s.exercises[+e].sets.find((x) => x !== target && isWorking(x))?.kg ?? 0;
    }
    delete target.type;
    if (pick === "warmup") target.warmup = true;
    else if (pick !== "work") target.type = pick;
  });
};
actions["s-del-set"] = ({ e, s: i }) => edit((s) => { s.exercises[+e].sets.splice(+i, 1); });
actions["delete-session"] = async ({ id }) => {
  if (!(await ask("Delete this workout?", { ok: "Delete", danger: true }))) return;
  await deleteSession(id);
  state.ui.editing = null;
  toast(`Deleted, ${plural(state.sessions.length, "workout")} left`);
  location.hash = "#history";
  return "keep";
};
