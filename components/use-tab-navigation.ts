import { animate } from "motion/mini";
import { useRef, useState, useLayoutEffect, type TouchEvent } from "react";
import { scrollToPageTop } from "../lib/scroll";

export function useTabNavigation(initial: number) {
  const [tab, setTab] = useState(initial);
  const history = useRef<number[]>([]);
  const pane = useRef<HTMLElement>(null);
  const start = useRef<React.Touch | null>(null);
  const direction = useRef(0);
  function visit(next: number) {
    if (next !== tab) {
      history.current = [...history.current.filter((t) => t !== tab), tab];
      direction.current = 1;
      setTab(next);
    }
    scrollToPageTop();
  }
  useLayoutEffect(() => {
    const node = pane.current;
    if (
      !node ||
      !direction.current ||
      matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return;
    const transition = animate(
      node,
      {
        opacity: [0.45, 1],
        transform: [`translateX(${direction.current * 12}px)`, "none"],
      },
      { duration: 0.16, ease: "easeOut" },
    );
    return () => transition.cancel();
  }, [tab]);
  function onTouchStart(event: TouchEvent<HTMLElement>) {
    start.current = null;
    const target = event.target as Element;
    const touch = event.touches[0];
    // Reserve the screen edges for browser and operating system navigation.
    if (
      event.touches.length !== 1 ||
      touch.clientX < 32 ||
      touch.clientX > innerWidth * 0.42 ||
      target.closest(
        "button,input,textarea,select,label,a,summary,dialog,[contenteditable]",
      ) ||
      window.getSelection()?.toString()
    )
      return;
    start.current = touch;
  }
  function onTouchEnd(event: TouchEvent<HTMLElement>) {
    const origin = start.current;
    start.current = null;
    const end = event.changedTouches[0];
    if (
      !origin ||
      end.identifier !== origin.identifier ||
      event.touches.length ||
      window.getSelection()?.toString()
    )
      return;
    const dx = end.clientX - origin.clientX;
    if (
      dx < Math.min(120, innerWidth * 0.24) ||
      Math.abs(end.clientY - origin.clientY) > dx * 0.35
    )
      return;
    const main =
      event.currentTarget.querySelector(".scanner.active") ??
      event.currentTarget;
    const back = Array.from(
      main.querySelectorAll<HTMLButtonElement>("button[data-back]"),
    )
      .reverse()
      .find((button) => button.getClientRects().length);
    if (back) {
      back.click();
      return;
    }
    const previous = history.current.pop();
    if (previous !== undefined) {
      direction.current = -1;
      setTab(previous);
      scrollToPageTop();
    }
  }
  return {
    tab,
    visit,
    gestures: {
      ref: pane,
      onTouchStart,
      onTouchEnd,
      onTouchCancel: () => {
        start.current = null;
      },
    },
  };
}
