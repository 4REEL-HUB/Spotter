// The reward for a set that brings an exercise back to the level it used to have (see backOnTop in
// goal.js): its circle is built from little bricks, then shines, while "Back on top!" comes out of it.
//
// It is drawn over the check mark and over the reps in reserve next to it, so nothing in the row moves.
// It follows the row when the page scrolls, and stops when the set is undone or the screen changes.

const BUILD = 750, SHINE = 550, FADE_AT = 1700, FADE = 350, TEXT_AT = 550, END = 3600;
const SIZE = 96, R = 18.5, ROWS = 6;
const COLORS = ["#b5502f", "#c65d38", "#a8472a", "#d06a42", "#bb5733"];
const FALL = 220;

const ease = (x) => 1 - (1 - x) ** 3;
const part = (t, from, length) => Math.min(1, Math.max(0, (t - from) / length));

/** The bricks that touch the circle, from the bottom row up, each with the moment it starts to fall. */
function wall() {
  const h = (2 * R) / ROWS, w = h * 1.9, bricks = [];
  for (let row = 0; row < ROWS; row++) {
    const y = R - (row + 1) * h;
    const reach = Math.sqrt(Math.max(0, R * R - Math.min(Math.abs(y), Math.abs(y + h)) ** 2));
    for (let x = -3 * w - (row % 2 ? w / 2 : 0); x < R; x += w) if (x + w > -reach && x < reach) bricks.push({ x, y, w, h });
  }
  return bricks.map((b, i) => ({ ...b, at: (i / (bricks.length - 1)) * (BUILD - FALL), color: COLORS[(i * 7) % COLORS.length] }));
}

let stop = () => {};

/** Play it on a check mark. */
export function backOnTop(mark) {
  stop();
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const box = Object.assign(document.createElement("div"), { className: "back-on-top" });
  box.innerHTML = `<b role="status">Back on top!</b><canvas width="${SIZE * 3}" height="${SIZE * 3}"></canvas>`;
  const [text, canvas] = box.children;
  if (calm) canvas.remove();
  document.body.append(box);
  const g = canvas.getContext("2d");
  const row = mark.closest(".set");
  const surface = getComputedStyle(row).backgroundColor;
  const glow = getComputedStyle(text).color;
  const bricks = wall();
  const begin = performance.now();
  let frame, place;
  stop = () => {
    cancelAnimationFrame(frame);
    box.remove();
    stop = () => {};
  };

  const circle = (r) => {
    g.beginPath();
    g.arc(0, 0, r, 0, 7);
  };
  const draw = (t) => {
    g.setTransform(3, 0, 0, 3, SIZE * 1.5, SIZE * 1.5);
    g.clearRect(-SIZE, -SIZE, 2 * SIZE, 2 * SIZE);
    const shine = part(t, BUILD, SHINE), out = part(t, FADE_AT, FADE);
    // The glow swells when the last brick is in, and dies away.
    const light = shine < 0.35 ? ease(shine / 0.35) : 1 - part(t, BUILD + SHINE * 0.35, FADE_AT + FADE - BUILD - SHINE * 0.35);
    if (light > 0 && shine) {
      g.save();
      g.globalAlpha = light;
      g.shadowColor = g.fillStyle = glow;
      g.shadowBlur = 36;
      circle(R);
      g.fill();
      g.fill();
      g.restore();
    }
    g.globalAlpha = 1 - out;
    // The mortar, which also hides the check mark underneath until the wall is up.
    circle(R);
    g.fillStyle = surface;
    g.fill();
    g.save();
    // Bricks fall in from above, so the circle only cuts off its lower half.
    g.beginPath();
    g.rect(-SIZE / 2, -SIZE / 2, SIZE, SIZE / 2);
    g.arc(0, 0, R, 0, 7);
    g.clip();
    for (const b of bricks) {
      const fall = part(t, b.at, FALL);
      if (!fall) continue;
      g.save();
      if (fall === 1) {
        circle(R);
        g.clip();
      }
      g.globalAlpha = Math.min(1, fall * 2) * (1 - out);
      g.fillStyle = b.color;
      g.fillRect(b.x + 0.4, b.y + 0.4 - 20 * (1 - fall * fall), b.w - 0.8, b.h - 0.8);
      g.restore();
    }
    g.restore();
    if (shine && shine < 1) {
      // A band of light that runs over the wall.
      g.save();
      circle(R);
      g.clip();
      const x = -2.4 * R + 4.8 * R * shine;
      const band = g.createLinearGradient(x - 12, -6, x + 12, 6);
      band.addColorStop(0, "#fff0");
      band.addColorStop(0.5, "#ffffffd9");
      band.addColorStop(1, "#fff0");
      g.fillStyle = band;
      g.fillRect(-R, -R, 2 * R, 2 * R);
      g.restore();
    }
    const check = ease(part(t, BUILD - 80, 260));
    if (check) {
      g.save();
      g.scale(0.6 + 0.4 * check, 0.6 + 0.4 * check);
      g.globalAlpha = check * (1 - out);
      g.strokeStyle = "#fff";
      g.lineWidth = 2.6;
      g.lineCap = g.lineJoin = "round";
      g.shadowColor = "#0008";
      g.shadowBlur = 6;
      g.beginPath();
      g.moveTo(-6.5, 0.5);
      g.lineTo(-2, 5);
      g.lineTo(6.5, -4.5);
      g.stroke();
      g.restore();
    }
    g.globalAlpha = 1;
  };

  const tick = (now) => {
    const t = Math.max(0, now - begin);
    if (t > END || !mark.isConnected || (t > 500 && !row.classList.contains("done"))) return stop();
    const m = mark.getBoundingClientRect();
    const at = `translate(${m.left + m.width / 2 + scrollX}px, ${m.top + m.height / 2 + scrollY}px)`;
    if (at !== place) box.style.transform = place = at;
    if (t >= FADE_AT + FADE) canvas.remove();
    else if (!calm) draw(t);
    const show = ease(part(t, calm ? 0 : TEXT_AT, 320)), hide = part(t, END - 300, 300);
    text.style.background = surface;
    text.style.opacity = show * (1 - hide);
    text.style.clipPath = `inset(0 0 0 ${100 - 100 * show}%)`;
    text.style.translate = calm ? "" : `${8 * (1 - show)}px 0`;
    frame = requestAnimationFrame(tick);
  };
  tick(begin);
}

/** Take it away, when its set is undone. */
export const stopBackOnTop = () => stop();
