// Sounds for the end of the rest timer and for a record. The files are relative to the app and
// listed in the service worker's SHELL.
//
// The sounds mix with the music of other apps and never pause it: the page declares its audio as
// "ambient", and the audio runs only while a sound plays, because iOS can take audio that keeps
// running for a music player. iOS mutes such sounds in silent mode and stops them while the app is
// off the screen.

/** The sounds by id. Those with a label are the choices for the end of the rest. */
export const SOUNDS = {
  bell: { label: "Boxing bell", file: "sounds/bell.mp3" },
  fahh: { label: "FAHHH", file: "sounds/fahhh.mp3" },
  explosion: { file: "sounds/explosion.mp3" },
};

export const DEFAULT_SOUND = "bell";

const VOLUME = 0.4;  // gain on every sound
const START = 2000;  // ms in which new audio has to start
const TAIL = 500;    // ms the audio runs on after a sound, for a phone that starts it with a delay

const buffers = new Map();
const loading = new Set();
let decoder = null;
let audio = null;    // the AudioContext, made in a tap because iOS starts none without one
let playing = null;  // the source node of the last sound
let timer = 0;       // the timeout that ends the current run of the audio
let left = false;    // whether the app went off the screen since the audio last ran

/** Load the sounds, and make the audio ready in the first tap at which `wanted()` holds. */
export function startSound(wanted) {
  load();
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden || !audio) return;
    rest();
    left = true;
  });
  // Audio from before the app went off the screen can stay silent on iOS until it is closed. The
  // touch closes it, and the end of the same tap makes new audio.
  document.addEventListener("pointerdown", () => { if (left && !playing) drop(); }, true);
  // iOS sends no click for a tap on plain text or the background, hence touchend.
  for (const type of ["touchend", "click"]) document.addEventListener(type, () => { if (wanted()) unlock(); }, true);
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

/** Make the audio ready; call it in a tap. Audio that has run once in a tap can run again without
 *  one, for the end of the rest. */
export function unlock() {
  load();
  if (audio?.currentTime) return;
  try {
    if (!audio) {
      if (navigator.audioSession) navigator.audioSession.type = "ambient";
      audio = new AudioContext();
    }
    run(START);
  } catch { audio = null; }
}

/** Run the audio for `ms`. When its clock has not moved by then, the audio is stuck, and the next
 *  tap makes new audio. */
function run(ms) {
  const from = audio.currentTime;
  clearTimeout(timer);
  audio.resume().catch(() => {});
  timer = setTimeout(() => {
    if (audio.currentTime === from) return drop();
    left = false;
    rest();
  }, ms);
}

/** Stop the sound and the audio. */
function rest() {
  clearTimeout(timer);
  playing?.stop();
  playing = null;
  audio.suspend().catch(() => {});
}

/** Close the audio. iOS lets go of it only when the page's audio type is back to "auto". */
function drop() {
  clearTimeout(timer);
  if (navigator.audioSession) navigator.audioSession.type = "auto";
  audio.close().catch(() => {});
  audio = playing = null;
  left = false;
}

/** Whether the next sound needs a tap on the screen first. */
export const needsTap = () => !audio;

/** Play a sound by id (a key of SOUNDS); unknown ids and "off" are silent, and so is every sound
 *  while the app is off the screen. A sound cuts off the one before it, so quick repeats don't add
 *  up in loudness. */
export function playSound(id) {
  const buffer = buffers.get(id);
  if (!audio || !buffer || document.hidden) return;
  playing?.stop();
  playing = new AudioBufferSourceNode(audio, { buffer });
  playing.connect(new GainNode(audio, { gain: VOLUME })).connect(audio.destination);
  playing.start();
  run(buffer.duration * 1000 + TAIL);
}
