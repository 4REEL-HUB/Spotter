// Small SVG charts in the app's accent color. Above each line or column chart, a readout shows
// the value under the finger and its date, and the latest value otherwise. Every mark carries
// its value and date as data-v and data-l (see markPoint in ui.js); heatmap cells carry a
// `data-tip` that a tap shows as a tooltip. Charts draw in a fixed
// viewBox and scale to the card width, so text keeps its proportions.

import { esc, fmtDate } from "./ui.js";

const W = 320;

/** The value and date of a tip "date: value", for a mark's data-v and data-l. */
const parts = (tip) => {
  const i = tip.indexOf(": ");
  return i < 0 ? [tip, ""] : [tip.slice(i + 2), tip.slice(0, i)];
};
const marks = (tip) => {
  const [v, l] = parts(tip);
  return `data-v="${esc(v)}" data-l="${esc(l)}"`;
};
/** A chart with its readout, which shows `latest` until a value is marked. */
const boxed = (svg, latest) => {
  const [v, l] = parts(latest);
  return `<div class="chart-box"><div class="readout"><b>${esc(v)}</b><span>${esc(l)}</span></div>${svg}</div>`;
};

/** Time ranges of the charts, in days. */
export const RANGES = { "3M": 91, "1Y": 365, All: Infinity };
/** The first date of a time range, or null for all time. */
export const rangeStart = (range, now = Date.now()) => (RANGES[range] === Infinity ? null : new Date(now - RANGES[range] * 86400000));
/** The range a chart opens with: three months, or the first longer one that has the two points a line needs. */
export const defaultRange = (dates, now = Date.now()) => Object.keys(RANGES)
  .find((r) => dates.filter((d) => now - d <= RANGES[r] * 86400000).length > 1) ?? "3M";
/** Chips that pick a time range; the chosen range arrives as data-v of the action. */
export const rangeChips = (action, current) => Object.keys(RANGES)
  .map((r) => `<button class="chip small ${r === current ? "on" : ""}" data-action="${action}" data-v="${r}">${r}</button>`).join("");

/** Up to four round tick values covering lo..hi. */
function ticks(lo, hi) {
  const span = hi - lo || Math.abs(hi) || 1;
  const step = [1, 2, 2.5, 5, 10].map((m) => m * 10 ** Math.floor(Math.log10(span / 3))).find((s) => span / s <= 4);
  const out = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(Math.round(v * 100) / 100);
  return out;
}

export const compact = (v) => (Math.abs(v) >= 1000 ? `${Math.round(v / 100) / 10}K`.replace(".0K", "K") : String(Math.round(v)));

/** Steps between the dates below a chart, in days, months or years, from fine to coarse. */
const DATE_STEPS = [...[1, 2, 3, 7, 14].map((n) => ({ n, unit: "day" })), ...[1, 2, 3, 6].map((n) => ({ n, unit: "month" })), ...[1, 2, 5, 10, 25].map((n) => ({ n, unit: "year" }))];

/**
 * The dates to name below a chart from t0 to t1 (ms): at most five, on days, starts of months or starts of
 * years, whichever fits how long that is. Days and months come with their `year` where it changes and on the
 * first one, so that "Dec 25" can never be taken for a day. Returns [{date, text, year}].
 */
export function dateTicks(t0, t1) {
  const a = new Date(t0);
  const at = ({ n, unit }, i) => (unit === "day" ? new Date(a.getFullYear(), a.getMonth(), a.getDate() + i * n)
    : unit === "month" ? new Date(a.getFullYear(), (Math.floor(a.getMonth() / n) + i) * n, 1)
      : new Date((Math.floor(a.getFullYear() / n) + i) * n, 0, 1));
  for (const step of DATE_STEPS) {
    const dates = [];
    for (let i = 0; dates.length <= 5 && at(step, i) <= t1; i++) if (at(step, i) >= t0) dates.push(at(step, i));
    if (dates.length > 5) continue;
    // A chart of a day or two has its ends named.
    const list = dates.length > 1 ? dates : [a, new Date(t1)];
    const unit = dates.length > 1 ? step.unit : "day";
    return list.map((date, i) => ({
      date, text: unit === "year" ? String(date.getFullYear()) : fmtDate(date, unit === "month" ? { month: "short" } : { day: "numeric", month: "short" }),
      year: unit !== "year" && (!i || date.getFullYear() !== list[i - 1].getFullYear()) ? String(date.getFullYear()) : null,
    }));
  }
  return [];
}

/** The dates below a chart whose plot ends at `base`, with a small mark at each. x(date) is its place. */
const dateAxis = (t0, t1, x, base) => dateTicks(t0, t1).map(({ date, text, year }) => {
  const at = x(date).toFixed(1);
  return `<line class="tick-mark" x1="${at}" x2="${at}" y1="${base}" y2="${base + 4}"/>
    <text class="axis" x="${at}" y="${base + 15}" text-anchor="middle">${esc(text)}</text>${year ? `
    <text class="axis year" x="${at}" y="${base + 27}" text-anchor="middle">${year}</text>` : ""}`;
}).join("");

/** A number of a line chart: to one decimal, so that 87.5 kg does not read 88; thousands are shortened. */
const exact = (v) => (v < 1000 ? String(Math.round(v * 10) / 10) : compact(v));

/**
 * A line over time with a light area wash, an end dot labeled with the last value, and a
 * tappable point per value. points: [{date, value, tip}], oldest first.
 */
export function lineChart(points, { height = 162, unit = "kg", from = null } = {}) {
  if (points.length < 2) return `<div class="empty small">Not enough data in this range</div>`;
  const left = 34, right = 40, top = 10, bottom = 34;
  const vals = points.map((p) => p.value);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const pad = (hi - lo) * 0.12 || Math.max(2, hi * 0.05);
  lo -= pad; hi += pad;
  const t0 = (from ?? points[0].date).getTime(), t1 = points.at(-1).date.getTime();
  const x = (d) => left + ((d.getTime() - t0) / Math.max(1, t1 - t0)) * (W - left - right);
  const y = (v) => top + (1 - (v - lo) / (hi - lo)) * (height - top - bottom);
  const line = points.map((p, i) => `${i ? "L" : "M"}${x(p.date).toFixed(1)},${y(p.value).toFixed(1)}`).join("");
  const base = height - bottom;
  const area = `${line}L${x(points.at(-1).date).toFixed(1)},${base}L${x(points[0].date).toFixed(1)},${base}Z`;
  const grid = ticks(lo, hi).map((v) => `
    <line class="grid" x1="${left}" x2="${W - right}" y1="${y(v)}" y2="${y(v)}"/>
    <text class="axis" x="${left - 6}" y="${y(v) + 3.5}" text-anchor="end">${exact(v)}</text>`).join("");
  const end = points.at(-1);
  const hits = points.map((p) => `<circle class="hit" cx="${x(p.date)}" cy="${y(p.value)}" r="10" ${marks(p.tip)}/>`).join("");
  return boxed(`
    <svg class="chart" viewBox="0 0 ${W} ${height}" role="img" aria-label="Line chart, last value ${Math.round(end.value)} ${unit}">
      ${grid}
      <path class="area" d="${area}"/>
      <path class="line" d="${line}"/>
      ${points.filter((p) => p.isNew).map((p) => `<circle class="best" cx="${x(p.date)}" cy="${y(p.value)}" r="4.5"/>`).join("")}
      ${end.isNew ? "" : `<circle class="dot" cx="${x(end.date)}" cy="${y(end.value)}" r="4"/>`}
      <text class="label" x="${x(end.date) + 8}" y="${y(end.value) + 4}">${exact(end.value)}</text>
      ${dateAxis(t0, t1, x, base)}
      ${hits}
    </svg>`, end.tip);
}

/**
 * Bodyweight: each weigh-in as a dot, the trend as a line ending in a labeled dot, and behind
 * them a light tint for each bulk or cut phase. points: [{date, kg, trend, tip}], oldest first;
 * phases: [{from, to, phase}] with dates.
 */
export function weightChart(points, phases, { height = 172, from = null } = {}) {
  if (points.length < 2) return `<div class="empty small">Not enough data in this range</div>`;
  const left = 34, right = 40, top = 10, bottom = 34;
  const vals = points.flatMap((p) => [p.kg, p.trend]);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const pad = (hi - lo) * 0.12 || 1;
  lo -= pad; hi += pad;
  const t0 = (from ?? points[0].date).getTime(), t1 = Math.max(points.at(-1).date.getTime(), ...phases.map((b) => b.to.getTime()));
  const x = (d) => left + ((d.getTime() - t0) / Math.max(1, t1 - t0)) * (W - left - right);
  const y = (v) => top + (1 - (v - lo) / (hi - lo)) * (height - top - bottom);
  const base = height - bottom;
  const bands = phases.filter((b) => b.to > new Date(t0)).map((b) => {
    const x0 = x(new Date(Math.max(b.from, t0))), x1 = x(b.to);
    return `<rect class="phase ${b.phase}" x="${x0.toFixed(1)}" y="${top}" width="${Math.max(0, x1 - x0).toFixed(1)}" height="${base - top}"/>`;
  }).join("");
  const grid = ticks(lo, hi).map((v) => `
    <line class="grid" x1="${left}" x2="${W - right}" y1="${y(v)}" y2="${y(v)}"/>
    <text class="axis" x="${left - 6}" y="${y(v) + 3.5}" text-anchor="end">${compact(v)}</text>`).join("");
  const line = points.map((p, i) => `${i ? "L" : "M"}${x(p.date).toFixed(1)},${y(p.trend).toFixed(1)}`).join("");
  const dots = points.map((p) => `<circle class="raw" cx="${x(p.date).toFixed(1)}" cy="${y(p.kg).toFixed(1)}" r="2.5"/>`).join("");
  const hits = points.map((p) => `<circle class="hit" cx="${x(p.date)}" cy="${y(p.kg)}" r="10" ${marks(p.tip)}/>`).join("");
  const end = points.at(-1);
  return boxed(`
    <svg class="chart" viewBox="0 0 ${W} ${height}" role="img" aria-label="Bodyweight with trend, last trend ${end.trend.toFixed(1)} kg">
      ${bands}${grid}${dots}
      <path class="line" d="${line}"/>
      <circle class="dot" cx="${x(end.date)}" cy="${y(end.trend)}" r="4"/>
      <text class="label" x="${x(end.date) + 8}" y="${y(end.trend) + 4}">${end.trend.toFixed(1)}</text>
      ${dateAxis(t0, t1, x, base)}
      ${hits}
    </svg>`, end.tip);
}

/**
 * Columns from one baseline, in groups with a gap between them and the group's name below. The last
 * column is the one still going on, and is lighter. bars: [{value, tip, group}].
 */
export function barChart(bars, { height = 130 } = {}) {
  const left = 26, right = 6, top = 12, bottom = 20, gap = 6;
  const hi = Math.max(1, ...bars.map((b) => b.value));
  const before = [];  // the number of gaps left of each column
  bars.forEach((b, i) => before.push(i ? before[i - 1] + (b.group !== bars[i - 1].group) : 0));
  const band = (W - left - right - gap * before.at(-1)) / bars.length;
  const bw = Math.min(24, band - 2);
  const y = (v) => top + (1 - v / hi) * (height - top - bottom);
  const x = (i) => left + i * band + before[i] * gap;
  const base = height - bottom;
  const grid = ticks(0, hi).filter(Number.isInteger).map((v) => `
    <line class="grid" x1="${left}" x2="${W - right}" y1="${y(v)}" y2="${y(v)}"/>
    <text class="axis" x="${left - 6}" y="${y(v) + 3.5}" text-anchor="end">${compact(v)}</text>`).join("");
  const groups = before.at(-1) + 1;
  const names = Array.from({ length: groups }, (_, g) => {
    const from = before.indexOf(g), to = before.lastIndexOf(g);
    // A single column at an end is too narrow for a name.
    return to === from && groups > 1 ? "" : `<text class="axis" x="${(x(from) + x(to) + band) / 2}" y="${height - 6}" text-anchor="middle">${esc(bars[from].group)}</text>`;
  }).join("");
  const cols = bars.map((b, i) => {
    const now = i === bars.length - 1;
    const x0 = x(i) + (band - bw) / 2;
    const h = base - y(b.value);
    const r = Math.min(4, h / 2, bw / 2);
    const shape = h <= 0 ? "" : `<path class="${now ? "bar now" : "bar"}" d="M${x0},${base}V${base - h + r}q0,-${r} ${r},-${r}h${bw - 2 * r}q${r},0 ${r},${r}V${base}Z"/>`;
    return `<g class="col">${shape}
      <rect class="hit" x="${x(i)}" y="${top}" width="${band}" height="${base - top}" ${marks(b.tip)}/></g>`;
  }).join("");
  return boxed(`<svg class="chart bars" viewBox="0 0 ${W} ${height}" role="img" aria-label="Column chart">${grid}${cols}${names}</svg>`, bars.at(-1).tip);
}

/**
 * A grid of cells shaded by value in five steps of the accent color, with optional `columns` heads, an
 * outline around column `now` and a class `name`. rows: [{label, cells:
 * [{value, tip}]}]; `steps` are the lower bounds of shades 1 to 4 (shade 0 is below the first), and
 * a row can have `steps` of its own.
 */
export function heatmap(rows, { steps = [0.5, 3, 6, 10], columns = [], name = "", now = -1 } = {}) {
  const shade = (v, own) => (own ?? steps).filter((s) => v >= s).length;
  const head = columns.length ? `<div></div>${columns.map((c, i) => `<div class="hm-col ${i === now ? "now" : ""}">${esc(c)}</div>`).join("")}` : "";
  const outline = now < 0 ? "" : `<div class="hm-now" style="grid-column:${now + 2} / ${now + 3}"></div>`;
  const body = rows.map((r) => `
    <div class="hm-label">${esc(r.label)}</div>
    ${r.cells.map((c) => `<div class="hm-cell s${shade(c.value, r.steps)}" data-tip="${esc(c.tip)}"></div>`).join("")}`).join("");
  return `<div class="heatmap ${name}" style="grid-template-columns: 84px repeat(${rows[0]?.cells.length ?? 0}, 1fr)">${head}${body}${outline}</div>`;
}
