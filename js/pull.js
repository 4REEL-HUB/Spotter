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
 * end(d, 0) when the system cancels the touch. A touch that pulled gives no click. With axis "x" it is
 * about pulls sideways, with the distance positive to the right.
 */
export function onPull(root, selector, side, { start = () => {}, move, end }, axis = "y") {
  const at = (event) => (axis === "y" ? event.clientY : event.clientX);
  const across = (event) => (axis === "y" ? 0 : event.clientY);
  let cross = 0;
  let from = null, d = 0, trace = [], pulled = false, ended = -Infinity;
  root.addEventListener("pointerdown", (event) => {
    pulled = false;
    ended = -Infinity;
    from = null;
    if (!event.target.closest(selector) || (event.pointerType === "mouse" && event.button !== 0)) return;
    from = at(event);
    cross = across(event);
    d = 0;
    trace = [];
  });
  root.addEventListener("pointermove", (event) => {
    if (from == null) return;
    if (!pulled) {
      const far = Math.abs(at(event) - from);
      if (far <= START || far < Math.abs(across(event) - cross)) return;
      pulled = true;
      event.target.closest(selector)?.setPointerCapture(event.pointerId);
      start();
    }
    trace = [...trace.filter((p) => event.timeStamp - p.t < RECENT), { y: at(event), t: event.timeStamp }];
    d = side ? Math.max(0, side * (at(event) - from)) : at(event) - from;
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
    if (!event.isTrusted || event.timeStamp - ended > CLICK) return;
    ended = -Infinity;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
}
