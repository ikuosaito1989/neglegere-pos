import { useEffect, useRef } from "react";
import { createMotionTrack } from "../lib/pos-motion";
import { refresh } from "../lib/shared";

const threshold = 64;

export function usePullToRefresh(
  pane: React.RefObject<HTMLElement | null>,
  enabled: boolean,
  tab: number,
) {
  const refreshing = useRef(false);

  useEffect(() => {
    const main = pane.current;
    const indicator = main?.querySelector<HTMLElement>(".pull-refresh");
    if (!enabled || !main || !indicator) return;

    let start: Touch | undefined;
    let distance = 0;
    const track=createMotionTrack(0,height=>{indicator!.style.height=height?height+"px":"";});
    let disposed=false;
    function show(height: number,animate=false) {
      if(disposed)return;
      if(animate)track.settle(height,.13);else track.jump(height);
    }
    function reset() {
      start = undefined;
      distance = 0;
      if (!refreshing.current) show(0,true);
    }
    function touchStart(event: TouchEvent) {
      reset();
      const target = event.target as Element;
      if (
        refreshing.current ||
        event.touches.length !== 1 ||
        main!.scrollTop > 0 ||
        window.scrollY > 0 ||
        document.activeElement?.matches("input, textarea, [contenteditable]") ||
        main!.querySelector(".scanner.active, dialog[open], [role=dialog]") ||
        target.closest("input, textarea, select, summary, [contenteditable], [role=dialog]")
      ) return;
      start = event.touches[0];
    }
    function touchMove(event: TouchEvent) {
      if (!start) return;
      const touch = event.touches[0];
      if (event.touches.length !== 1 || touch.identifier !== start.identifier) {
        reset();
        return;
      }
      const dx = touch.clientX - start.clientX;
      const dy = touch.clientY - start.clientY;
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 8 && !distance) return;
      if (dy <= Math.abs(dx) || !event.cancelable || document.body.hasAttribute("data-back-gesture")) {
        reset();
        return;
      }
      event.preventDefault();
      distance = Math.min(dy * 0.6, 80);
      show(distance);
    }
    function touchEnd() {
      if (distance < threshold || refreshing.current) {
        reset();
        return;
      }
      refreshing.current = true;
      reset();
      show(44,true);
      indicator!.setAttribute("data-refreshing", "");
      void refresh().catch(() => {
        // The shared store screen displays the refresh error.
      }).finally(() => {
        refreshing.current = false;
        indicator!.removeAttribute("data-refreshing");
        show(0,true);
      });
    }

    main.addEventListener("touchstart", touchStart, { passive: true });
    main.addEventListener("touchmove", touchMove, { passive: false });
    main.addEventListener("touchend", touchEnd);
    main.addEventListener("touchcancel", reset);
    return () => {
      disposed=true;track.destroy();indicator.style.removeProperty("height");
      main.removeEventListener("touchstart", touchStart);
      main.removeEventListener("touchmove", touchMove);
      main.removeEventListener("touchend", touchEnd);
      main.removeEventListener("touchcancel", reset);
    };
  }, [pane, enabled, tab]);
}
