// The workout calendar: a sheet from the top of the screen with every month since January 2020,
// which scrolls up and down and opens with the current month in full. A day with a workout has a check mark,
// and today has an outline around both. A tap on a day with a workout opens it, or asks which one when there are more.
// The bar at its foot drags it to any size up to the whole screen, which it keeps until it closes. Let
// go in motion, it glides on a little; a strong swipe down fills the screen and one up closes the
// sheet. A tap on the bar or beside the sheet closes it too, and so does letting go near the top.

import { state } from "../state.js";
import { actions, choose, esc, fmtDate, icon, overlay } from "../ui.js";
import { onPull } from "../pull.js";

/** The height in px under which the sheet closes when the bar is let go. */
const CLOSE_BELOW = 180;
/** The speed in px per ms from which a swipe goes all the way. */
const STRONG = 1;
/** The time in ms that a glide lasts at most. It goes a third as far as the speed would in that time,
 *  so that it starts at the speed of the finger and slows down to a stop. */
const GLIDE = 300;

/** The first month of the calendar, unless the first workout is from before it. */
const START = "2020-01";

const pad = (n) => String(n).padStart(2, "0");

/** One month as a grid of weeks that start on Monday. `days` holds the dates with a workout, and `today` is a date like them. */
function monthHtml(year, month, days, today) {
  const first = new Date(year, month, 1);
  const cells = Array.from({ length: new Date(year, month + 1, 0).getDate() }, (_, i) => {
    const date = `${year}-${pad(month + 1)}-${pad(i + 1)}`;
    const on = days.has(date);
    const tag = on ? "button" : "div";
    return `<${tag} class="cal-day ${on ? "on" : ""} ${date === today ? "today" : ""}" ${on ? `data-day="${date}"` : ""} ${date === today ? `aria-current="date"` : ""} ${i ? "" : `style="grid-column-start:${((first.getDay() + 6) % 7) + 1}"`}>
      ${i + 1}<span class="cal-check" ${on ? `role="img" aria-label="Workout"` : ""}>${on ? icon.check : ""}</span></${tag}>`;
  }).join("");
  return `<section class="cal-month"><div class="eyebrow">${esc(fmtDate(first, { month: "long", year: "numeric" }))}</div><div class="cal-grid">${cells}</div></section>`;
}

export function openCalendar() {
  const days = new Set(state.sessions.map((s) => s.start.slice(0, 10)));
  const now = new Date();
  const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const [year, month] = [state.sessions[0]?.start ?? START, START].sort()[0].split("-").map(Number);
  const count = (now.getFullYear() - year) * 12 + now.getMonth() - (month - 1) + 1;
  const months = Array.from({ length: count }, (_, i) => new Date(now.getFullYear(), now.getMonth() - (count - 1 - i), 1));
  // 1 January 2024 was a Monday.
  const weekdays = Array.from({ length: 7 }, (_, i) => `<span>${esc(fmtDate(new Date(2024, 0, i + 1), { weekday: "short" }))}</span>`).join("");
  const bg = document.createElement("div");
  bg.className = "sheet-bg";
  bg.innerHTML = `
    <div class="sheet calendar" role="dialog" aria-modal="true" aria-label="Calendar">
      <div class="cal-head">
        <h2 style="margin:0">Calendar</h2>
        <div class="cal-grid cal-week small muted">${weekdays}</div>
      </div>
      <div class="sheet-scroll">${months.map((m) => monthHtml(m.getFullYear(), m.getMonth(), days, today)).join("")}</div>
      <div class="cal-foot"><div class="grabber" aria-hidden="true"></div></div>
    </div>`;
  overlay(bg);
  const sheet = bg.firstElementChild;
  const scroller = bg.querySelector(".sheet-scroll");
  const resize = (height) => sheet.style.setProperty("--height", `${Math.min(innerHeight, Math.max(CLOSE_BELOW / 2, height))}px`);
  resize(sheet.offsetHeight - scroller.clientHeight + scroller.lastElementChild.offsetHeight);
  scroller.scrollTop = scroller.scrollHeight;

  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const motion = { duration: still ? 0 : 200, easing: "ease-out" };
  const clear = { backgroundColor: "transparent" };
  sheet.animate([{ transform: "translateY(-100%)" }, { transform: "none" }], motion);
  bg.animate([clear, {}], motion);

  let closing = false;
  const close = (then) => {
    if (closing) return;
    closing = true;
    bg.style.pointerEvents = "none";
    bg.animate([{}, clear], { ...motion, fill: "forwards" });
    sheet.animate([{}, { transform: "translateY(-100%)" }], { ...motion, fill: "forwards" }).finished.then(() => { bg.remove(); then?.(); });
  };
  const show = async (date) => {
    const list = state.sessions.filter((s) => s.start.startsWith(date));
    const id = list.length === 1 ? list[0].id : await choose(fmtDate(new Date(list[0].start), { weekday: "long", day: "numeric", month: "long" }),
      list.map((s) => ({ key: s.id, label: `${s.name} · ${s.start.slice(11, 16)}` })));
    if (id) close(() => { location.hash = `#session-${encodeURIComponent(id)}`; });
  };
  bg.addEventListener("click", (event) => {
    event.stopPropagation();
    const day = event.target.closest("[data-day]");
    if (day && !closing) return show(day.dataset.day);
    if (event.target === bg || (event.target.closest(".cal-foot") && !stopped)) close();
  });
  let gliding = 0;      // the frame of a glide that is under way, else 0
  let stopped = false;  // whether the last touch of the bar stopped a glide, and so is no tap to close
  const glide = (to, speed) => {
    const from = sheet.offsetHeight, start = performance.now();
    const time = still ? 0 : Math.min(GLIDE, Math.max(120, (3 * Math.abs(to - from)) / Math.abs(speed)));
    const frame = (now) => {
      const p = time ? Math.min(1, Math.max(0, now - start) / time) : 1;
      resize(from + (to - from) * (1 - (1 - p) ** 3));
      gliding = p < 1 && !closing ? requestAnimationFrame(frame) : 0;
    };
    frame(start);
  };
  // A touch of the bar stops a glide.
  bg.querySelector(".cal-foot").addEventListener("pointerdown", () => {
    stopped = Boolean(gliding);
    cancelAnimationFrame(gliding);
    gliding = 0;
  });

  let height = 0;
  onPull(sheet, ".cal-foot", 0, {
    start: () => { height = sheet.offsetHeight; },
    move: (d) => { if (!closing) resize(height + d); },
    end: (d, speed) => {
      const to = sheet.offsetHeight + (speed * GLIDE) / 3;
      if (speed < -STRONG || to < CLOSE_BELOW) close();
      else if (speed) glide(speed > STRONG ? innerHeight : Math.min(innerHeight, to), speed);
    },
  });
}

actions.calendar = () => {
  openCalendar();
  return "keep";
};
/** Go to History with the calendar open. The router closes open sheets on a change of page, and its
 *  listener comes first, so the calendar opens after it. */
actions["history-calendar"] = () => {
  window.addEventListener("hashchange", openCalendar, { once: true });
  location.hash = "#history";
  return "keep";
};
