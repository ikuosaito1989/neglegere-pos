/** Optional, native-only tactile acknowledgement. It is never a prerequisite
 * for a sale or a scan. The native host may not contain the plugin yet (OTA). */
export type FeedbackKind = "scan" | "checkout" | "error" | "menu";
type Bridge = (kind: FeedbackKind) => Promise<void>;
let bridge: Bridge | undefined;
let last = -Infinity;
let lastTouch = -Infinity;
const acknowledged = new Set<string>();
export function installInteractionFeedback(send: Bridge) {
  bridge = send;
  window.addEventListener("pointerdown", () => { lastTouch = performance.now(); }, {capture:true,passive:true});
}
export function interactionFeedback(kind: FeedbackKind, checkoutId?: string) {
  if (!bridge || typeof document === "undefined" || document.hidden) return;
  const now = performance.now();
  // A background read/retry is not a user-facing error notification.
  if (kind === "error" && now - lastTouch > 15000) return;
  if (kind === "checkout" && checkoutId) {
    if (acknowledged.has(checkoutId)) return;
    acknowledged.add(checkoutId);
    if (acknowledged.size > 128) acknowledged.delete(acknowledged.values().next().value!);
  } else if (now - last < 220) return;
  last = now;
  // Errors from the optional bridge are intentionally silent and separate
  // from operation handling, including synchronous rejection on old hosts.
  try { void bridge(kind).catch(() => {}); } catch { /* optional feedback */ }
}
