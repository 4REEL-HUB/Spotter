// The exercise library and the built-in splits: data/exercises.csv, data/patterns.csv and
// data/splits.json. CSV fields contain no commas, so each line splits on commas directly.

const dataUrl = (name) => new URL(`../data/${name}`, import.meta.url);

async function readCsv(name) {
  const [header, ...lines] = (await (await fetch(dataUrl(name))).text()).trim().split(/\r?\n/);
  const keys = header.split(",");
  return lines.map((line) => Object.fromEntries(line.split(",").map((v, i) => [keys[i], v])));
}

/** Exercises and patterns by id, the built-in splits and the execution cues by exercise id
 *  (`{steps, images}`, built by tools/build_cues.py). Patterns in one `group` can stand in
 *  for each other in a slot. `secondary` lists the muscles a pattern trains indirectly, as
 *  muscle:share, where the share is the fraction of a set that counts for that muscle (0.5 when
 *  left out). */
export async function loadLibrary() {
  const [exercises, patterns, splits, cues] = await Promise.all([
    readCsv("exercises.csv"), readCsv("patterns.csv"), fetch(dataUrl("splits.json")).then((r) => r.json()),
    fetch(dataUrl("cues.json")).then((r) => r.json())]);
  return {
    cues: new Map(Object.entries(cues)),
    exercises: new Map(exercises.map((e) => [e.id, { ...e, increment: Number(e.increment) }])),
    patterns: new Map(patterns.map((p) => [p.pattern, {
      ...p, group: p.group || p.pattern,
      secondary: p.secondary ? p.secondary.split("|").map((m) => [m.split(":")[0], Number(m.split(":")[1] ?? 0.5)]) : [],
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
/** The distance of a first sprint, in meters. */
export const SPRINT_M = 50;
/** A new set of an exercise in the log. */
export const blankSet = (ex) => (isSprint(ex) ? { kg: 0, reps: 1, dist: SPRINT_M } : { kg: 0, reps: 8 });

export const MUSCLES = ["chest", "back", "shoulders", "biceps", "triceps", "quads", "hamstrings", "glutes"];
/** Muscles that the built-in days train only indirectly or not at all; direct work is optional. */
export const MINOR_MUSCLES = ["calves", "abs", "traps"];
