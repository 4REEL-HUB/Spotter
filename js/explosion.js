// An explosion on the check mark of a set that beats the best estimated one-rep max of its exercise.
//
// Image: "Explosion" by BenHickling, https://opengameart.org/content/explosion-7 (CC0), with a round
// underside added to the frames that stand on the ground. The stylesheet plays its 10 x 5 frames in a
// second (.boom).
// Sound: an overdriven cut of "Explosions" by EZduzziteh, https://opengameart.org/content/explosions-4 (CC0).

import { state } from "./state.js";
import { playSound } from "./sounds.js";

/** Blow up a check mark. Until the smoke has cleared, the explosion's <i> covers the check mark, and
 *  every tap on it sets off another explosion. */
export function explode(mark) {
  const { left, top, width, height } = mark.getBoundingClientRect();
  const blast = () => {
    const boom = Object.assign(document.createElement("div"), { className: "boom", innerHTML: "<i></i>" });
    Object.assign(boom.style, { left: `${left + width / 2}px`, top: `${top + height / 2}px` });
    boom.addEventListener("pointerdown", blast);
    boom.addEventListener("animationend", () => boom.remove());
    document.body.append(boom);
    if (state.settings.sound !== "off") playSound("explosion");
  };
  blast();
}
