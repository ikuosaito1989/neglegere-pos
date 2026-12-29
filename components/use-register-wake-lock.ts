import { useEffect } from "react";

export function useRegisterWakeLock(enabled: boolean) {
  useEffect(() => {
    if (!enabled || !navigator.wakeLock) return;
    let active = true;
    let pending = false;
    let lock: WakeLockSentinel | undefined;
    async function acquire() {
      if (!active || pending || document.hidden || (lock && !lock.released))
        return;
      pending = true;
      try {
        const next = await navigator.wakeLock.request("screen");
        if (!active || document.hidden) await next.release();
        else lock = next;
      } catch {
        // Power saving mode or permissions can prevent acquisition.
      } finally {
        pending = false;
      }
    }
    void acquire();
    document.addEventListener("visibilitychange", acquire);
    window.addEventListener("pageshow", acquire);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", acquire);
      window.removeEventListener("pageshow", acquire);
      void lock?.release().catch(()=>console.warn("POS wake lock release failed",{code:"W01"}));
    };
  }, [enabled]);
}
