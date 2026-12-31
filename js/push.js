// Alerts while Spotter is in the background or the phone is locked: the end of a rest, a reminder when the
// workout is idle, and one after some days without a workout (see next.js). This device's choice (`alert`, not synced) is "off" or "push".
//
// With "push", the app asks the push server (push/worker.js) for a push when it goes to the background, and
// cancels that request when it comes back. The service worker shows the push as a notification. The iPhone
// plays its own notification sound with it, over music and not in silent mode; a web app cannot choose that
// sound. The app encrypts the notification text for this device (RFC 8291), so the push server and the push
// service see only when an alert is due.

import { kv } from "./db.js";
import { state, exercise } from "./state.js";
import { fmtKg } from "./ui.js";
import { reminder } from "./next.js";

/** The push server (see wrangler.jsonc); empty while there is none. */
export const PUSH_SERVER = "https://spotter-push.4reel-hub.workers.dev";

let device = { alert: "off", push: null };
export const alertMode = () => device.alert;
export async function loadDevice() {
  device = { ...device, ...(await kv.get("device")) };
  if (device.alert !== "push") device.alert = "off";
  // After a move to another push server the device subscribes to it with the first tap.
  if (device.alert === "push" && PUSH_SERVER && device.server !== PUSH_SERVER) document.addEventListener("click", () => setAlertMode("push").catch(() => {}), { once: true });
  if (document.visibilityState === "visible") shown();
}

/** Whether this browser can receive push: on an iPhone only in the app on the home screen. */
export const pushSupported = () => Boolean(PUSH_SERVER) && "PushManager" in window && "serviceWorker" in navigator && "Notification" in window;

/** Choose how rests end in the background. "push" asks for notification permission and
 *  subscribes this device to the push server's key; must run in the handler of a tap. */
export async function setAlertMode(mode) {
  const registration = "serviceWorker" in navigator ? await navigator.serviceWorker.ready : null;
  if (mode === "push") {
    if (await Notification.requestPermission() !== "granted") throw new Error("Allow notifications for Spotter in the iPhone's Settings first");
    // The server belongs to the first phone that claims it. The secret stays on this one.
    device.secret ??= toBase64(crypto.getRandomValues(new Uint8Array(32)));
    await kv.set("device", device);
    const claim = await fetch(`${PUSH_SERVER}/claim`, { method: "POST", body: JSON.stringify({ secret: device.secret }) });
    if (!claim.ok) throw new Error("The notification server belongs to another phone");
    const { key } = await claim.json();
    await (await registration.pushManager.getSubscription())?.unsubscribe();
    device.push = (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromBase64(key) })).toJSON();
    device.server = PUSH_SERVER;
  } else if (device.push) {
    if (pushing()) send("cancel", {});
    await (await registration?.pushManager.getSubscription())?.unsubscribe();
    device.push = null;
  }
  device.alert = mode;
  await kv.set("device", device);
}

// --- The alerts of a workout ---------------------------------------------------------------------

/** Minutes without a touch after which a workout in progress reminds of itself: after 20, and again 40 later. */
export const IDLE_MINUTES = [20, 60];

/**
 * The alerts still to come for a workout in progress, soonest first, as {at, tag, title, body}: the end of its
 * rest, and the reminders that it is idle, counted from the last touch (`touched`). While cardio runs there
 * are no reminders.
 */
export function alertsOf(active, touched, now = Date.now()) {
  if (!active) return [];
  const list = [];
  if (active.rest) {
    const next = active.focus && active.exercises[active.focus.e];
    const set = next?.sets[active.focus.s];
    list.push({ at: active.rest.endsAt, tag: "rest", title: "Rest is over",
      body: next ? `Next: ${exercise(set?.as ?? next.ex).name}${set?.kg != null ? `, ${set.dist ? (set.kg ? `${set.dist} steps × ${fmtKg(set.kg)} kg` : `${set.dist} m`) : `${set.reps} × ${fmtKg(set.kg)} kg`}` : ""}` : "" });
  }
  if (!active.cardio?.some((c) => c.end == null)) {
    for (const min of IDLE_MINUTES) {
      list.push({ at: touched + min * 60000, tag: "idle", title: "Still working out?", body: `No activity for ${min === 60 ? "an hour" : `${min} minutes`}. Carry on, or finish your workout.` });
    }
  }
  return list.filter((x) => x.at - now >= 3000).sort((a, b) => a.at - b.at);
}

let touched = Date.now();
function pending() {
  if (!state.program || !state.library) return [];
  if (state.active) return alertsOf(state.active, touched);
  const next = reminder();
  return next ? [next] : [];
}
const pushing = () => device.alert === "push" && device.push && PUSH_SERVER && device.server === PUSH_SERVER;

// --- Push: the alerts are requested when the app is hidden and cancelled when it is shown --------
//
// The push server keeps one alert per device. So each alert carries the one after it, encrypted already,
// and the service worker requests that one when it shows the first (see sw.js).

let prepared = null; // {key, at, body}: the first alert, encrypted, with the others inside
const keyOf = (list) => list.map((x) => `${x.at} ${x.body}`).join();

/** Spaces fill a message up, so that its length says nothing about what is in it. */
const padded = (json) => json.padEnd(Math.ceil(json.length / 512) * 512);

async function prepare(list) {
  let next = null;
  for (const { at, tag, title, body, ttl } of list.toReversed()) {
    const message = { title, body, tag, ...(next ? { next, server: PUSH_SERVER, secret: device.secret } : {}) };
    next = { at, ...(ttl ? { ttl } : {}), body: toBase64(await encryptPush(new TextEncoder().encode(padded(JSON.stringify(message))), device.push.keys)) };
  }
  prepared = next && { key: keyOf(list), ...next };
}

/** Get the alerts ready shortly after a change, since there is little time once the app is hidden. */
let soon;
export function restChanged() {
  clearTimeout(soon);
  soon = setTimeout(() => {
    const list = pushing() ? pending() : [];
    if (list.length && prepared?.key !== keyOf(list)) prepare(list).catch(() => {});
  }, 300);
}

/** Send a request that also arrives when the app is closed right after it. The page hides its address from other
 *  sites, so the request names its site itself (`referrerPolicy`), for the server's check of it. */
const send = (path, data) => fetch(`${PUSH_SERVER}/${path}`, { method: "POST", keepalive: true, referrerPolicy: "strict-origin", body: JSON.stringify({ ...data, secret: device.secret }) }).catch(() => {});

/** Remove the alerts shown so far from the phone's notification list. */
const clearAlerts = () => navigator.serviceWorker?.ready.then((r) => r.getNotifications())
  .then((shown) => shown.forEach((n) => n.close())).catch(() => {});

/** The app is on the screen: what was requested is not needed any more, and the workout is not idle. */
function shown() {
  clearAlerts();
  if (pushing()) send("cancel", {});
  touch();
}

function touch() {
  touched = Date.now();
  if (reminded) clearAlerts();
  reminded = 0;
  restChanged();
}

document.addEventListener("visibilitychange", async () => {
  if (document.visibilityState === "visible") return shown();
  if (!pushing()) return;
  const list = pending();
  if (!list.length) return;
  if (prepared?.key !== keyOf(list)) await prepare(list).catch(() => {});
  if (prepared?.key === keyOf(list) && document.visibilityState === "hidden") send("schedule", { endpoint: device.push.endpoint, at: prepared.at, body: prepared.body, ttl: prepared.ttl });
});
for (const type of ["pointerdown", "input"]) document.addEventListener(type, touch, { passive: true, capture: true });

// A phone that lies there with the workout on its screen gets the reminders from the app itself.
let reminded = 0;
setInterval(async () => {
  if (document.visibilityState !== "visible" || !pushing()) return;
  const due = alertsOf(state.active, touched, 0).filter((x) => x.tag === "idle" && x.at <= Date.now());
  if (due.length <= reminded) return;
  reminded = due.length;
  const { title, body, tag } = due.at(-1);
  (await navigator.serviceWorker.ready).showNotification(title, { body, tag, renotify: true, icon: "icons/icon-192.png" }).catch(() => {});
}, 10000);

// --- Message encryption for web push (RFC 8291, aes128gcm content coding of RFC 8188) ----------

const toBase64 = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const fromBase64 = (text) => Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  parts.reduce((at, p) => (out.set(p, at), at + p.length), 0);
  return out;
};
async function hkdf(salt, ikm, info, length) {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, length * 8));
}

/**
 * Encrypt a push message for the subscription keys {p256dh, auth} (base64url) as one record:
 * salt (16 bytes), record size (4), key id length (1), the sender's public key (65), and the
 * AES-GCM ciphertext of the message followed by the padding delimiter 2. `fixed` sets the salt
 * and the sender's ECDH key pair {publicKey (raw bytes), privateKey}, for tests; they are random
 * otherwise.
 */
export async function encryptPush(message, { p256dh, auth }, fixed = {}) {
  const salt = fixed.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const ecdh = { name: "ECDH", namedCurve: "P-256" };
  const own = fixed.privateKey ? fixed : await crypto.subtle.generateKey(ecdh, true, ["deriveBits"]);
  const ownPublic = fixed.publicKey ?? new Uint8Array(await crypto.subtle.exportKey("raw", own.publicKey));
  const theirPublic = fromBase64(p256dh);
  const theirKey = await crypto.subtle.importKey("raw", theirPublic, ecdh, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: theirKey }, own.privateKey, 256));
  const text = (s) => new TextEncoder().encode(s);
  const ikm = await hkdf(fromBase64(auth), shared, concat(text("WebPush: info\0"), theirPublic, ownPublic), 32);
  const cek = await crypto.subtle.importKey("raw", await hkdf(salt, ikm, text("Content-Encoding: aes128gcm\0"), 16), "AES-GCM", false, ["encrypt"]);
  const nonce = await hkdf(salt, ikm, text("Content-Encoding: nonce\0"), 12);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, cek, concat(message, new Uint8Array([2]))));
  const header = new Uint8Array(21);
  header.set(salt);
  new DataView(header.buffer).setUint32(16, 4096);
  header[20] = ownPublic.length;
  return concat(header, ownPublic, cipher);
}
