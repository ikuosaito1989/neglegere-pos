/** Native and Web share one input gesture owner. Native supplies precise
 * keyboard visibility; browsers fall back to a real viewport size change. */
export function dismissActiveKeyboard(): boolean {
  if (!document.documentElement.hasAttribute("data-pos-keyboard-open")) return false;
  return !window.dispatchEvent(new Event("pos:dismiss-keyboard", {cancelable:true}));
}
