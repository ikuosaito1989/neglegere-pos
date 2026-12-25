import { useSyncExternalStore } from "react";
import { isRateOneActive, rateOneEnd, rateOneStart } from "../lib/tax-rate";

function subscribe(notify: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  function update() {
    clearTimeout(timer);
    notify();
    const now = Date.now();
    const boundary = now < rateOneStart ? rateOneStart : now < rateOneEnd ? rateOneEnd : undefined;
    if (boundary !== undefined)
      timer = setTimeout(update, Math.min(0x7fffffff, Math.max(1, boundary - now)));
  }
  update();
  window.addEventListener("focus", update);
  document.addEventListener("visibilitychange", update);
  return () => {
    clearTimeout(timer);
    window.removeEventListener("focus", update);
    document.removeEventListener("visibilitychange", update);
  };
}
export const useRateOneActive = () => useSyncExternalStore(subscribe, isRateOneActive, () => false);
