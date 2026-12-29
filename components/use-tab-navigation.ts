import {guardUnsaved,hasUnsavedDrafts} from "../lib/unsaved-drafts";
import {withoutDetailTransition,cancelPendingNavigation} from "../lib/detail-transition";
import { flushSync } from "react-dom";
import { animate } from "motion/mini";
import { useRef, useState, useLayoutEffect, useSyncExternalStore, type TouchEvent } from "react";
import { scrollToPageTop, clearDetailScroll, captureTabPosition, restoreTabPosition } from "../lib/scroll";
import { useMenuDrag } from "./use-menu-drag";

type Gesture = {
  touch: React.Touch;
  time: number;
  back?: HTMLButtonElement;
  destination: number;
  moving: boolean;
  protectDraft: boolean;
};

function reduced() {
  return matchMedia("(prefers-reduced-motion: reduce)").matches;
}

const tabKey = "pos.tab";
const subscribe = () => () => {};

export function useTabNavigation(initial: number, count: number, disabled: number[],prepare?: (next:number,commit:()=>void)=>void) {
  const saved = useSyncExternalStore(
    subscribe,
    () => {
      try {
        const value = localStorage.getItem(tabKey);
        const index = Number(value);
        if (value !== null && Number.isInteger(index) && index >= 0 && index < count)
          return index;
      } catch {}
      return initial;
    },
    () => undefined,
  );
  const [visited, setVisited] = useState<number>();
  const selected = visited ?? saved ?? initial;
  const tab = disabled.includes(selected) ? initial : selected;

  function setTab(next: number) {
    setVisited(next);
    try {
      localStorage.setItem(tabKey, String(next));
    } catch {}
  }
  const [preview, showPreview] = useState<{ tab: number; top: number } | null>(
    null,
  );
  const history = useRef<{tab:number;position:ReturnType<typeof captureTabPosition>}[]>([]);
  const pane = useRef<HTMLElement>(null);
  const start = useRef<Gesture | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const fade = useRef(false);

  function clear() {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    start.current = null;
    document.body.removeAttribute("data-swiping");
    document.body.style.removeProperty("--swipe-x");
    showPreview(null);
  }
  function visit(next: number, before?:()=>void|boolean,prepared=false) {
    clear();
    if (disabled.includes(next)) return;
    if(!prepared)cancelPendingNavigation();
    if (next !== tab) guardUnsaved(() => {
      const commit=()=>{
        const position=captureTabPosition();
        if(before?.()===false)return;
        history.current = [...history.current.filter((entry) => entry.tab !== tab), {tab,position}];
        clearDetailScroll();
        fade.current = true;
        flushSync(()=>setTab(next));
        scrollToPageTop();
      };
      if(prepare&&!prepared)prepare(next,commit);
      else commit();
    });
    else {
      if(next===4)clearDetailScroll();
      scrollToPageTop();
    }
  }
  const menu = useMenuDrag(visit);
  useLayoutEffect(() => {
    const node = pane.current;
    if (!node || !fade.current || reduced()) return;
    fade.current = false;
    const transition = animate(
      node,
      { opacity: [0.45, 1] },
      { duration: 0.16, ease: "easeOut" },
    );
    return () => transition.cancel();
  }, [tab]);

  function onTouchStart(event: TouchEvent<HTMLElement>) {
    if (timer.current !== undefined) return;
    if (start.current) clear();
    const target = event.target as Element;
    const touch = event.touches[0];
    const { left, width } = event.currentTarget.getBoundingClientRect();
    const x = touch.clientX - left;
    // Safari reserves the edge for browser history outside Home Screen mode.
    const installedIOS = document.documentElement.hasAttribute(
      "data-ios-standalone",
    );
    if (
      event.touches.length !== 1 ||
      (!installedIOS && x < 32) ||
      x > width * 0.42 ||
      target.closest(
        "button,input,textarea,select,label,a,summary,dialog,[contenteditable],.product-swipe-row,.print-zoom-stage",
      ) ||
      window.getSelection()?.toString()
    )
      return;
    const main =
      target.closest(".scanner.active") ??
      event.currentTarget.querySelector(".scanner.active") ??
      event.currentTarget;
    const back = Array.from(
      main.querySelectorAll<HTMLButtonElement>("button[data-back]"),
    )
      .reverse()
      .find((button) => button.getClientRects().length);
    const destination = back ? tab : history.current.findLast((entry) => !disabled.includes(entry.tab))?.tab;
    if (destination === undefined || back?.disabled) return;
    start.current = {
      touch,
      time: event.timeStamp,
      back,
      destination,
      moving: false,
      protectDraft: hasUnsavedDrafts(),
    };
  }

  function onTouchMove(event: TouchEvent<HTMLElement>) {
    const g = start.current;
    if (!g) return;
    const touch = event.touches[0];
    if (event.touches.length !== 1 || touch.identifier !== g.touch.identifier)
      return clear();
    const dx = touch.clientX - g.touch.clientX;
    const dy = Math.abs(touch.clientY - g.touch.clientY);
    if (!g.moving) {
      if (Math.max(Math.abs(dx), dy) < 8) return;
      if (dx <= 0 || dy > dx * 0.55) return clear();
      // Native fullscreen and confirmation sheets stay in their own layer.
      if (
        reduced() ||
        g.protectDraft ||
        document.fullscreenElement ||
        (g.back && g.back.dataset.back !== "screen")
      )
        return;
      g.moving = true;
      showPreview({
        tab: g.destination,
        top: Math.max(
          0,
          document.querySelector("header")?.getBoundingClientRect().bottom ?? 0,
        ),
      });
      document.body.dataset.swiping = "drag";
    }
    document.body.style.setProperty("--swipe-x", Math.max(0, dx) + "px");
  }
  function finish(commit: boolean) {
    const g = start.current;
    if (!g) return;
    start.current = null;
    function done() {
      clear();
      if (!commit || !g) return;
      if (g.back) {
        if (g.back.isConnected && !g.back.disabled) withoutDetailTransition(()=>g.back!.click());
      } else guardUnsaved(() => {
        cancelPendingNavigation();
        const index=history.current.findLastIndex(entry=>entry.tab===g.destination);
        const position=index<0?undefined:history.current[index].position;
        if(index>=0)history.current.length=index;
        clearDetailScroll();
        flushSync(()=>setTab(g.destination));
        restoreTabPosition(position);
      });
    }
    if (!g.moving) return done();
    document.body.dataset.swiping = "settle";
    document.body.style.setProperty("--swipe-x", commit ? document.body.clientWidth + "px" : "0px");
    // Commit the destination and remove the swipe layer before the next paint.
    timer.current = window.setTimeout(() => flushSync(done), 180);
  }
  function onTouchEnd(event: TouchEvent<HTMLElement>) {
    const g = start.current;
    if (!g) return;
    const end = event.changedTouches[0];
    if (
      !end ||
      end.identifier !== g.touch.identifier ||
      event.touches.length ||
      window.getSelection()?.toString()
    )
      return finish(false);
    const dx = end.clientX - g.touch.clientX;
    const fast = dx >= 48 && dx >= (event.timeStamp - g.time) * 0.45;
    finish(
      (fast || dx >= Math.min(120, event.currentTarget.clientWidth * 0.3)) &&
        Math.abs(end.clientY - g.touch.clientY) <= dx * 0.45,
    );
  }
  return {
    tab,
    restored: saved !== undefined,
    visit,
    preview,
    menu,
    gestures: {
      ref: pane,
      onTouchStart,
      onTouchMove,
      onTouchEnd,
      onTouchCancel: () => finish(false),
    },
  };
}
