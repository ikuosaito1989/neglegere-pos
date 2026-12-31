export const touchInitialization = `
// Touch navigation and dialog autofocus must not paint the
// browser's keyboard focus ring. Keep real focus and the caret;
// a hardware keyboard Tab restores visible focus immediately.
const root = document.documentElement;
const coarse = window.matchMedia("(hover: none) and (pointer: coarse)");
const touchFocus = () => root.setAttribute("data-pos-touch-focus", "");
if (coarse.matches) touchFocus();
window.addEventListener("pointerdown", event => {
  if (event.pointerType === "touch" || coarse.matches) touchFocus();
  else root.removeAttribute("data-pos-touch-focus");
}, { capture: true, passive: true });
window.addEventListener("keydown", event => {
  if (event.key === "Tab") root.removeAttribute("data-pos-touch-focus");
}, true);
let pressed;
let pressPointer;
const clearPress = () => {
  pressed?.removeAttribute("data-pressed");
  pressed = undefined;
  pressPointer = undefined;
};
window.addEventListener("pointerdown", event => {
  if (event.pointerType !== "touch" || !event.isPrimary) return;
  clearPress();
  const control = event.target.closest('button, a, summary, input[type="button"], input[type="submit"], input[type="reset"], [role="button"]');
  if (!control || control.matches(':disabled, [aria-disabled="true"]')) return;
  pressed = control;
  pressPointer = event.pointerId;
  pressed.setAttribute("data-pressed", "");
}, { capture: true, passive: true });
for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
  window.addEventListener(type, event => {
    if (event.pointerId === pressPointer) clearPress();
  }, true);
}
window.addEventListener("blur", clearPress);
if ("ontouchstart" in window && location.pathname !== "/lp" && location.pathname !== "/lp/") {
  for (const type of ["gesturestart", "gesturechange"]) {
    document.addEventListener(type, event => event.preventDefault(), { passive: false });
  }
}
`;
