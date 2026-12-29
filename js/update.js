// Keeping the installed app up to date. The service worker (sw.js) fetches a new version as a whole, and
// this page then loads itself again to show it: at once while nobody has touched it yet, and otherwise
// when the app goes to the background, so that nothing changes under your fingers.

const worker = navigator.serviceWorker;
let touched = false;
let waiting = false;  // whether a new version is ready to be shown

const typing = () => document.activeElement?.matches("input, textarea");
function show() {
  if (!waiting || typing() || (touched && document.visibilityState === "visible")) return;
  waiting = false;
  location.reload();
}

if (worker) {
  // The first install has nothing to replace.
  const installed = Boolean(worker.controller);
  addEventListener("pointerdown", () => { touched = true; }, { capture: true, passive: true });
  worker.addEventListener("controllerchange", () => {
    waiting = installed;
    show();
  });
  worker.register("sw.js", { updateViaCache: "none" }).then((registration) => {
    document.addEventListener("visibilitychange", () => {
      // An app that comes back from the background was not opened anew, so it looks for a version itself.
      if (document.visibilityState === "visible") registration.update().catch(() => {});
      else show();
    });
  }).catch(() => {});
}
