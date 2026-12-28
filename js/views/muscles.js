// Recovery view: the sets of each muscle on every day of this week, and for each muscle how long ago it
// was trained and its weekly working sets.

import { state } from "../state.js";
import { muscleStats, muscleShares, setCount, working, weekStart } from "../history.js";
import { MUSCLES, MINOR_MUSCLES } from "../library.js";
import { esc, fmtDate, fmtKg, since } from "../ui.js";
import { heatmap } from "../charts.js";
import { sessionCardio, minutesOf, DAY_STEPS } from "../cardio.js";

/** Weekly working sets at which the meter is full. Growth rises with weekly sets per muscle,
 *  and 10 or more sets outperform fewer (Schoenfeld, Ogborn & Krieger 2017). */
export const WEEKLY_SETS_GUIDE = 10;

/** The sets per muscle of each day of this week from Monday as a heatmap, or of the last 7 days with the
 *  working sets of the workout in progress added to today. */
export function weekCard(now, last7 = false) {
  const monday = last7 ? new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6) : weekStart(now);
  const days = Array.from({ length: 7 }, (_, i) => ({
    date: new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i), sets: new Map(), cardio: 0 }));
  const count = (day, e) => {
    for (const [m, share] of muscleShares(e.ex, state.library)) day.sets.set(m, (day.sets.get(m) ?? 0) + share * setCount(working(e.sets)));
  };
  for (const s of state.sessions) {
    const day = days.find((d) => d.date.toDateString() === new Date(s.start).toDateString());
    if (!day) continue;
    for (const e of s.exercises) count(day, e);
    day.cardio += sessionCardio(s);
  }
  const now7 = days.findIndex((d) => d.date.toDateString() === now.toDateString());
  if (last7) for (const x of state.active?.exercises ?? []) count(days[now7], x);
  if (last7) for (const c of state.active?.cardio ?? []) days[now7].cardio += minutesOf(c);
  const rows = [...MUSCLES, ...MINOR_MUSCLES].map((m) => ({
    label: m, cells: days.map((d) => {
      const v = d.sets.get(m) ?? 0;
      return { value: v, tip: `${m}, ${fmtDate(d.date)}: ${fmtKg(v)} sets` };
    }) }));
  rows.push({ label: "Cardio", steps: DAY_STEPS, cells: days.map((d) => ({ value: d.cardio, tip: `Cardio, ${fmtDate(d.date)}: ${d.cardio} min` })) });
  return `
    <section class="card" data-key="week">
      <div class="eyebrow">${last7 ? "Last 7 days" : "This week"}</div>
      ${heatmap(rows, { steps: [0.5, 2, 4, 6], columns: days.map((d) => fmtDate(d.date, { weekday: "short" })), name: "days", now: now7 })}
      <div class="hm-legend small muted"><span>0</span><i class="hm-cell s1"></i><i class="hm-cell s2"></i><i class="hm-cell s3"></i><i class="hm-cell s4"></i><span>6+ sets or 60+ min</span></div>
    </section>`;
}

export function musclesView() {
  const now = new Date();
  const stats = muscleStats(state.sessions, state.library, now);
  const tile = (m) => {
    const s = stats.get(m);
    const sets7 = s?.sets7 ?? 0;
    const status = !s ? ["", "Not trained"]
      : s.daysSince <= 1 ? ["fresh", "Recovering"]
      : s.daysSince <= 6 ? ["ready", "Ready"]
      : ["due", "Due"];
    return `
      <div class="muscle">
        <div class="head"><span class="name">${esc(m)}</span><span class="status ${status[0]}">${status[1]}</span></div>
        <div class="meter"><div style="width:${Math.min(100, (sets7 / WEEKLY_SETS_GUIDE) * 100)}%"></div></div>
        <div class="small num">${fmtKg(sets7)} ${sets7 === 1 ? "set" : "sets"} in 7 days</div>
        <div class="small muted num">avg ${((s?.sets28 ?? 0) / 4).toFixed(1)}/wk${s ? ` · last ${s.daysSince === 0 ? "today" : `${since(s.last)} ago`}` : ""}</div>
      </div>`;
  };
  const body = `
    ${weekCard(now)}
    <p class="small muted" style="margin:4px 4px 0">Secondary muscles count half. The bar fills at ${WEEKLY_SETS_GUIDE} sets.</p>
    <div class="muscles">${[...MUSCLES, ...MINOR_MUSCLES].map(tile).join("")}</div>`;
  return { title: "Muscles", tab: "muscles", body };
}
