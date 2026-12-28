// Pulling a panel up or down by a part of it, as for the calendar and the workout screen.

const START = 6;       // px a finger moves before the touch counts as a pull
const RECENT = 80;     // ms before letting go that count for the speed, so that a pause gives none
const CLICK = 100;     // ms after a pull in which a click still belongs to it

/** The speed in px per ms from which letting go counts as a flick. */
export const FLICK = 0.5;

/**
 * Report pulls that begin on `selector` within `root`, toward one side: down (side 1) or up (-1), or
 * both ways (side 0), in which case the distance is positive downward.
 * start() runs once the finger has moved, move(d) with the distance pulled in px, never below 0 for one side, and
 * end(d, speed) when it lets go, with the speed in px per ms toward the side it is measured in, or
 * end(d, 0) when the system cancels the touch. A touch that pulled gives no click.
 */
export function onPull(root, selector, side, { start = () => {}, move, end }) {
  let from = null, d = 0, trace = [], pulled = false, ended = -Infinity;
  root.addEventListener("pointerdown", (event) => {
    pulled = false;
    ended = -Infinity;
    from = null;
    if (!event.target.closest(selector) || (event.pointerType === "mouse" && event.button !== 0)) return;
    from = event.clientY;
    d = 0;
    trace = [];
  });
  root.addEventListener("pointermove", (event) => {
    if (from == null) return;
    if (!pulled) {
      if (Math.abs(event.clientY - from) <= START) return;
      pulled = true;
      event.target.closest(selector)?.setPointerCapture(event.pointerId);
      start();
    }
    trace = [...trace.filter((p) => event.timeStamp - p.t < RECENT), { y: event.clientY, t: event.timeStamp }];
    d = side ? Math.max(0, side * (event.clientY - from)) : event.clientY - from;
    move(d);
  });
  const stop = (event) => {
    if (from == null) return;
    from = null;
    if (!pulled) return;
    ended = event.timeStamp;
    const recent = trace.filter((p) => event.timeStamp - p.t < RECENT);
    const [a, b] = [recent[0], recent.at(-1)];
    end(d, event.type === "pointerup" && b?.t > a?.t ? ((side || 1) * (b.y - a.y)) / (b.t - a.t) : 0);
  };
  root.addEventListener("pointerup", stop);
  root.addEventListener("pointercancel", stop);
  root.addEventListener("click", (event) => {
    if (event.timeStamp - ended > CLICK) return;
    ended = -Infinity;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
}
