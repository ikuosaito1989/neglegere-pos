import { flushSync } from "react-dom";

type Direction = "forward" | "back";
const duration = 240;
const easing = "cubic-bezier(.22,.76,.23,1)";
let suppressed = 0;
let cancelCurrent: (() => void) | undefined;

function reduced() {
  return document.hidden || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** A completed interactive swipe already moved the outgoing screen. */
export function withoutDetailTransition(action: () => void) {
  cancelCurrent?.();
  suppressed++;
  try { action(); } finally { suppressed--; }
}

/** Commit navigation synchronously. Animate the visible content, not its
 * scroll container, so the original edge-swipe and scroll restoration remain
 * interactive even if a user starts a new gesture before the animation ends. */
export async function detailTransition(direction: Direction, update: () => void) {
  if (typeof document === "undefined") { update(); return; }
  cancelCurrent?.();
  if (suppressed || reduced() || document.body.hasAttribute("data-swiping") || document.querySelector(".scanner.active")) {
    update(); return;
  }
  const pane = document.querySelector<HTMLElement>("body > main");
  if (!pane) { update(); return; }
  flushSync(update);
  const next = document.querySelector<HTMLElement>("body > main");
  if (!next || next !== pane || next.querySelector(".scanner.active")) return;
  const root = document.documentElement;
  root.dataset.posDetailSlide = direction;
  const animations: Animation[] = [];
  let timer: number | undefined;
  const clear = () => {
    if (cancelCurrent !== clear) return;
    cancelCurrent = undefined;
    clearTimeout(timer);
    for (const animation of animations) animation.cancel();
    window.removeEventListener("pointerdown", clear, true);
    window.removeEventListener("touchstart", clear, true);
    window.removeEventListener("keydown", clear, true);
    root.removeAttribute("data-pos-detail-slide");
  };
  cancelCurrent = clear;
  // All visible children move together; the main hit target and bottom tabs
  // keep their layout. Do not duplicate forms, store records, or dialog DOM.
  for (const node of Array.from(next.children)) {
    if (!(node instanceof HTMLElement) || node.matches(".pull-refresh,.loading-overlay,dialog,script") || !node.getClientRects().length) continue;
    try {
      animations.push(node.animate(
        [{transform: direction === "forward" ? "translate3d(100%,0,0)" : "translate3d(-25%,0,0)"}, {transform:"translate3d(0,0,0)"}],
        {duration,easing}
      ));
    } catch { /* A browser without WAAPI still navigates normally. */ }
  }
  window.addEventListener("pointerdown", clear, {capture:true,passive:true});
  window.addEventListener("touchstart", clear, {capture:true,passive:true});
  window.addEventListener("keydown", clear, true);
  timer = window.setTimeout(clear, duration + 40);
  void Promise.allSettled(animations.map(animation => animation.finished)).then(clear);
}

/** Full-page dialogs remain genuine dialogs; do not animate confirmation
 * sheets or native browser history a second time. */
export function slideDetailDialog(node: HTMLDialogElement, direction: Direction, done?: () => void) {
  if (reduced() || typeof node.animate !== "function") { done?.(); return; }
  const frames = direction === "forward" ? [{transform:"translateX(100%)"},{transform:"translateX(0)"}] : [{transform:"translateX(0)"},{transform:"translateX(100%)"}];
  let complete = false;
  let timer: number | undefined;
  function finish() {
    if (complete) return;
    complete = true;
    clearTimeout(timer);
    if (node.isConnected && node.open) done?.();
  }
  try {
    for (const old of node.getAnimations()) old.cancel();
    const animation = node.animate(frames, {duration,easing,fill:direction === "back" ? "forwards" : "none"});
    // An interrupted or suspended animation must never trap a modal in place.
    timer = window.setTimeout(finish, duration + 40);
    void animation.finished.then(finish, finish);
    return animation;
  } catch { finish(); }
}
