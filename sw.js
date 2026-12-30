// Service worker: keeps the app usable offline. Each version has a cache of its own, which is
// filled as a whole and past the browser's cache, where files can be 10 minutes old. So the files of two
// versions never mix, and the page shows a new version once it is complete (see js/update.js).

const CACHE = "spotter-Fv1.28.1";
const SHELL = [
  "./", "index.html", "manifest.webmanifest", "css/app.css",
  "js/app.js", "js/back-on-top.js", "js/cardio.js", "js/carry.js", "js/charts.js", "js/db.js", "js/goal.js", "js/history.js", "js/library.js", "js/next.js", "js/program.js", "js/progression.js",
  "js/patch.js", "js/pull.js", "js/push.js", "js/reorder.js", "js/rest.js", "js/confetti.js", "js/explosion.js", "js/sounds.js", "js/state.js", "js/strong.js", "js/sync.js", "js/ui.js", "js/update.js", "js/version.js", "js/workout.js",
  "js/views/calendar.js", "js/views/cardio.js", "js/views/editor.js", "js/views/library-view.js", "js/views/log.js", "js/views/muscles.js", "js/views/progress.js", "js/views/settings.js",
  "js/views/sheet.js", "js/views/star.js", "js/views/suggest.js", "js/views/today.js", "js/views/training.js", "js/views/workout-view.js",
  "data/cues.json", "data/exercises.csv", "data/patterns.csv", "data/splits.json", "sounds/bell.mp3", "sounds/explosion.mp3", "sounds/fahhh.mp3", "img/explosion.png", "icons/icon.svg", "icons/icon-180.png", "icons/icon-192.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((path) => new Request(path, { cache: "reload" })))).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== location.origin) return;
  event.respondWith(caches.open(CACHE).then(async (cache) => {
    const cached = await cache.match(event.request, { ignoreSearch: true });
    if (cached) return cached;
    // Files outside SHELL, such as the exercise photos, are kept once they were shown.
    const res = await fetch(event.request);
    if (res.ok) event.waitUntil(cache.put(event.request, res.clone()));
    return res;
  }));
});

// An alert from the push server (see js/push.js), shown also when the app is closed. It can hold the one after
// it, which is requested now, unless the app is on the screen again.
self.addEventListener("push", (event) => {
  let message = {};
  try {
    message = event.data?.json() ?? {};
  } catch {}
  const { title = "Rest is over", body = "", tag = "rest", next, server, secret } = message;
  event.waitUntil(Promise.all([
    self.registration.showNotification(title, { body, tag, renotify: true, icon: "icons/icon-192.png" }),
    next && requestNext(next, server, secret).catch(() => {}),
  ]));
});

async function requestNext(next, server, secret) {
  const windows = await self.clients.matchAll({ type: "window" });
  if (windows.some((w) => w.visibilityState === "visible")) return;
  const subscription = await self.registration.pushManager.getSubscription();
  if (subscription) await fetch(`${server}/schedule`, { method: "POST", body: JSON.stringify({ endpoint: subscription.endpoint, secret, ...next }) });
}

// Tapping an alert opens the app.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(self.clients.matchAll({ type: "window" })
    .then((windows) => windows[0]?.focus() ?? self.clients.openWindow("./#workout")));
});
