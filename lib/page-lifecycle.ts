/** A page may be suspended or enter the back/forward cache between any two
 * asynchronous operations. A navigation interruption is not proof of a
 * connectivity loss. The generation changes only on pagehide (including
 * BFCache); the initial pageshow must not invalidate startup work. */
let generation = 0;
let leaving = false;
let installed = false;
function install() {
  if (installed || typeof window === "undefined") return;
  installed = true;
  window.addEventListener("pagehide", () => { generation++; leaving = true; });
  window.addEventListener("pageshow", () => { leaving = false; });
}
export function capturePageLifecycle() { install(); return generation; }
export function pageLifecycleEnded(start?: number) {
  install();
  return leaving || (start !== undefined && start !== generation);
}
export function isNavigationInterruption(error: unknown, start?: number) {
  if (!error || typeof error !== "object") return false;
  const {name, message} = error as {name?: unknown;message?:unknown};
  if (name === "SharedNavigationInterrupted") return true;
  // Safari/WebKit can reject a Web Lock before the callback starts, with
  // this specific error even before pagehide is observable.
  if (typeof message === "string" && /browsing context is going away|document is no longer active|execution context was destroyed/i.test(message)) return true;
  return (name === "AbortError" || name === "InvalidStateError") &&
    (pageLifecycleEnded(start) || (typeof document !== "undefined" && document.hidden));
}
/** Use only in the low-level fetch/body reader catch. Defer an aborted
 * background read while still nominally online, and revalidate on resume.
 * A visible-page failure or a real offline state is never suppressed. */
export function isInterruptedNetworkRead(error: unknown, start: number) {
  return isNavigationInterruption(error, start) || pageLifecycleEnded(start) ||
    (typeof document !== "undefined" && document.hidden &&
      navigator.onLine && error instanceof Error && error.name === "TypeError");
}
