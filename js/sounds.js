// Sounds for the end of the rest timer and for a record. The files are relative to the app and
// listed in the service worker's SHELL.
//
// The sounds mix with the music of other apps and never pause it. iOS mutes such sounds in silent
// mode and stops them while the app is off the screen.

/** The sounds by id. Those with a label are the choices for the end of the rest. */
export const SOUNDS = {
  bell: { label: "Boxing bell", file: "sounds/bell.mp3" },
  fahh: { label: "FAHHH", file: "sounds/fahhh.mp3" },
  beep: { label: "Two beeps", file: "sounds/beep.mp3" },
  explosion: { file: "sounds/explosion.mp3" },
};

export const DEFAULT_SOUND = "bell";

const CHECK = 250;  // ms between two checks of the audio clock
const STUCK = 8;    // the audio is stuck when the clock has stood still for this many checks

const buffers = new Map();
const loading = new Set();
let decoder = null;
let audio = null;    // the AudioContext, made in a tap because iOS starts none without one
let playing = null;  // the source node of the last sound
let clock = 0;       // the audio clock at the last check
let still = 0;       // the number of checks in a row at which it had not moved

/** Load the sounds and keep the audio going while the app is on the screen. */
export function startSound() {
  load();
  // iOS sends no click for a tap on plain text or the background, hence touchend.
  for (const type of ["touchend", "click"]) document.addEventListener(type, unlock, true);
  document.addEventListener("visibilitychange", () => { if (document.hidden) playing?.stop(); });
  setInterval(watch, CHECK);
}

/** Decode the sound files, so that they play without delay. A file that failed to load is tried
 *  again on the next tap. */
function load() {
  decoder ??= new OfflineAudioContext(1, 1, 48000);
  for (const [id, { file }] of Object.entries(SOUNDS)) {
    if (buffers.has(id) || loading.has(id)) continue;
    loading.add(id);
    fetch(file).then((res) => res.arrayBuffer()).then((data) => decoder.decodeAudioData(data))
      .then((buffer) => buffers.set(id, buffer)).catch(() => {}).finally(() => loading.delete(id));
  }
}

/** Start the audio, on every tap. Stuck audio gets a new AudioContext. */
function unlock() {
  load();
  try {
    if (still >= STUCK) {
      audio.close().catch(() => {});
      audio = null;
      still = 0;
    }
    if (!audio) {
      if (navigator.audioSession) navigator.audioSession.type = "transient";
      audio = new AudioContext();
    }
    if (audio.state !== "running") audio.resume().catch(() => {});
  } catch { audio = null; }
}

/** Get the audio clock going again when it stands still. iOS stops it while the app is off the
 *  screen, and afterwards it can stand still although the context's state is "running"; a suspend
 *  and a resume then restart it. A clock at 0 is left alone: it moves once the phone's audio has
 *  started. While the audio is stuck, a waiting sound is dropped, so that it does not play long
 *  after the rest has ended. */
function watch() {
  if (!audio || document.hidden) return;
  still = audio.currentTime === clock ? still + 1 : 0;
  clock = audio.currentTime;
  if (still >= STUCK) playing?.stop();
  if (audio.state === "running") {
    if (clock && still % STUCK === 2) audio.suspend().then(() => audio.resume()).catch(() => {});
  } else if (still % 2) audio.resume().catch(() => {});
}

/** Whether the next sound needs a tap on the screen first. */
export const needsTap = () => !audio || still >= STUCK;

/** Play a sound by id (a key of SOUNDS); unknown ids and "off" are silent, and so is every sound
 *  while the app is off the screen. A sound cuts off the one before it, so quick repeats don't add
 *  up in loudness. */
export function playSound(id) {
  const buffer = buffers.get(id);
  if (!audio || !buffer || document.hidden) return;
  if (audio.state !== "running") audio.resume().catch(() => {});
  playing?.stop();
  playing = Object.assign(audio.createBufferSource(), { buffer });
  playing.connect(audio.destination);
  playing.start();
}
