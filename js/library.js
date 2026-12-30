// The exercise library and the built-in splits: data/exercises.csv, data/patterns.csv and
// data/splits.json. CSV fields contain no commas, so each line splits on commas directly.

const dataUrl = (name) => new URL(`../data/${name}`, import.meta.url);

async function readCsv(name) {
  const [header, ...lines] = (await (await fetch(dataUrl(name))).text()).trim().split(/\r?\n/);
  const keys = header.split(",");
  return lines.map((line) => Object.fromEntries(line.split(",").map((v, i) => [keys[i], v])));
}

/** "triceps|glutes:1" as [["triceps", 0.5], ["glutes", 1]]. */
const shares = (text) => (text ? text.split("|").map((m) => [m.split(":")[0], Number(m.split(":")[1] ?? 0.5)]) : []);

/** Exercises and patterns by id, the built-in splits and the execution cues by exercise id
 *  (`{steps, images}`, built by tools/build_cues.py). Patterns in one `group` can stand in
 *  for each other in a slot. `secondary` lists the muscles a pattern trains indirectly, as
 *  muscle:share, where the share is the fraction of a set that counts for that muscle (0.5 when
 *  left out). An exercise can have more of them in `also`, such as the grip of a pull-up.
 *
 *  `body` is the part of the bodyweight that an exercise lifts, for its volume (a percentage in the CSV). It is an
 *  estimate from the parts that move: head, trunk and arms are about 68% of the body, the thighs 20%, the lower legs
 *  and feet 12% (Winter, Biomechanics and Motor Control of Human Movement), and the hands of a push-up carry about
 *  64% (Ebben et al. 2011). It is 0 where the body only stands, sits, lies or walks. */
export async function loadLibrary() {
  const [exercises, patterns, splits, cues] = await Promise.all([
    readCsv("exercises.csv"), readCsv("patterns.csv"), fetch(dataUrl("splits.json")).then((r) => r.json()),
    fetch(dataUrl("cues.json")).then((r) => r.json())]);
  return {
    cues: new Map(Object.entries(cues)),
    exercises: new Map(exercises.map((e) => [e.id, { ...e, increment: Number(e.increment), also: shares(e.also), body: Number(e.body ?? 0) / 100 }])),
    patterns: new Map(patterns.map((p) => [p.pattern, {
      ...p, group: p.group || p.pattern,
      secondary: shares(p.secondary),
    }])),
    splits,
  };
}

/**
 * Whether an exercise is a sprint. One sprint is one set, and it is logged by its distance in meters
 * (`dist`) with one rep and no weight. Its muscles are an estimate from research on sprinting: the
 * hamstrings and glutes work hardest (Miller et al. 2021, Med. Sci. Sports Exerc. 53:804) and count
 * fully, and the quads and calves count half. After five months of sprint training the hamstrings had
 * grown by 10% and the quads by 6% (Nuell et al. 2020, Eur. J. Sport Sci. 20:793). It is done outside, so
 * Spotter never suggests it.
 */
export const isSprint = (ex) => ex?.pattern === "sprint";
/** Whether an exercise is a weight that is carried over a distance: a set has both, with one rep. */
export const isCarry = (ex) => ex?.pattern === "carry";
/** Exercises whose sets have a distance. */
export const byDistance = (ex) => isSprint(ex) || isCarry(ex);
/** The steps of a first carry. Its sets hold their steps in `dist`, where a sprint holds its meters. */
export const CARRY_STEPS = 40;
/** The distance of a first sprint, in meters. */
export const SPRINT_M = 50;
/** Whether an exercise is only ever done with the body, such as a crunch: its sets have no weight to enter,
 *  unless its page gives it a weight step. Exercises where weight comes on top of the body (load "add"),
 *  such as a pull-up, do have one. */
export const bodyOnly = (ex) => ex?.equipment === "bodyweight" && ex.load === "none" && !ex.increment && !isSprint(ex);
/** Whether an exercise is a pull-up of any kind with the body, which warms up on the lat pulldown. */
export const isPullUp = (ex) => ex?.pattern === "vertical-pull" && ex.equipment === "bodyweight";
/** A new set of an exercise in the log. */
export const blankSet = (ex) => (isSprint(ex) ? { kg: 0, reps: 1, dist: SPRINT_M } : isCarry(ex) ? { kg: 0, reps: 1, dist: CARRY_STEPS } : { kg: 0, reps: 8 });

export const MUSCLES = ["chest", "back", "shoulders", "biceps", "triceps", "quads", "hamstrings", "glutes"];
/** Muscles that the built-in days train only indirectly or not at all; direct work is optional. */
export const MINOR_MUSCLES = ["calves", "abs", "traps", "grip"];
