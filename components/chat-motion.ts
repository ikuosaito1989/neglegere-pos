"use client";
import { useCallback, useLayoutEffect, useRef, useState } from "react";

function enter(node: HTMLElement | null, name: string) {
  if (!node || document.hidden || !node.closest("[data-active]") ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const stop = () => {
    node.classList.remove(name);
    node.removeEventListener("animationend", stop);
    node.removeEventListener("animationcancel", stop);
  };
  node.addEventListener("animationend", stop);
  node.addEventListener("animationcancel", stop);
  node.classList.add(name);
  return stop;
}
// Stable callback refs ensure historical answers never replay the animation.
export const popReply = (node: HTMLDivElement | null) => enter(node, "reply-enter");
export const popQuestion = (node: HTMLParagraphElement | null) => enter(node, "question-enter");

type Turn = { id: string };
const endOf = (node: HTMLElement) => Math.max(0, node.scrollHeight - node.clientHeight);

// One scroll controller for both engines. Typing, input growth and viewport
// changes share the current target rather than fighting separate scrollTop
// writers. A user's scroll always cancels the animation.
export function useConversationScroll(active: boolean, turns: Turn[]) {
  const log = useRef<HTMLDivElement>(null);
  const [away, setAway] = useState(false);
  const follow = useRef(true), previousTop = useRef(0);
  const pending = useRef<{ id: string; animate: boolean; typingSeen: boolean } | null>(null);
  const anchor = useRef<string | null>(null);
  const animation = useRef(0);
  const cancel = useCallback(() => {
    if (animation.current) cancelAnimationFrame(animation.current);
    animation.current = 0;
  }, []);
  const scroll = useCallback((target: () => number, animate: boolean) => {
    cancel();
    const node = log.current;
    if (!node) return;
    const from = node.scrollTop;
    const apply = (top: number) => {
      node.scrollTop = Math.max(0, Math.min(endOf(node), top));
      previousTop.current = node.scrollTop;
    };
    const finish = () => {
      animation.current = 0;
      setAway(!follow.current && endOf(node) - node.scrollTop > 40);
    };
    if (!animate || document.hidden ||
        window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
        Math.abs(target() - from) < 2) {
      apply(target()); finish(); return;
    }
    const start = performance.now();
    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / 200);
      const eased = 1 - Math.pow(1 - progress, 3);
      apply(from + (target() - from) * eased);
      if (progress < 1) animation.current = requestAnimationFrame(tick);
      else finish();
    };
    animation.current = requestAnimationFrame(tick);
  }, [cancel]);
  const startTurn = useCallback((id: string) => {
    cancel();
    anchor.current = null;
    pending.current = { id, animate: true, typingSeen: false };
    follow.current = true;
    setAway(false);
  }, [cancel]);
  const restoreTurns = useCallback((id?: string) => {
    cancel();
    anchor.current = null;
    pending.current = id ? { id, animate: false, typingSeen: true } : null;
    follow.current = true;
    setAway(false);
  }, [cancel]);
  const bottom = useCallback(() => {
    const node = log.current;
    if (!node) return;
    anchor.current = null;
    follow.current = true;
    setAway(false);
    scroll(() => endOf(node), true);
  }, [scroll]);
  const interrupt = useCallback(() => {
    const node = log.current;
    if (!node) return;
    cancel();
    anchor.current = null;
    follow.current = endOf(node) - node.scrollTop < 40;
    previousTop.current = node.scrollTop;
    setAway(!follow.current);
  }, [cancel]);
  const onScroll = useCallback((node: HTMLDivElement) => {
    // Programmatic writes update previousTop immediately. If a different
    // scroll position arrives, the user (or native scroll) moved the viewport.
    const moved = Math.abs(node.scrollTop - previousTop.current) > 1;
    if (animation.current && !moved) return;
    if (animation.current && moved) cancel();
    const far = endOf(node) - node.scrollTop > 48;
    if (!far) {
      follow.current = true;
      anchor.current = null;
    } else if (moved && node.scrollTop < previousTop.current - 1) {
      follow.current = false;
      anchor.current = null;
    } else if (moved && anchor.current) anchor.current = null;
    previousTop.current = node.scrollTop;
    setAway(far && !follow.current);
  }, [cancel]);

  useLayoutEffect(() => {
    const node = log.current;
    if (!active || !node) return;
    if (!turns.length) {
      cancel();
      node.scrollTop = previousTop.current = 0;
      follow.current = true;
      pending.current = null;
      anchor.current = null;
      return;
    }
    let frame = 0;
    const align = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const last = node.lastElementChild as HTMLElement | null;
        const next = pending.current;
        const reply = last?.dataset.turnId === next?.id
          ? last?.querySelector<HTMLElement>(".reply:not(.help-typing)") : null;
        if (reply && next) {
          pending.current = null;
          if (!follow.current) {
            setAway(endOf(node) - node.scrollTop > 40);
            return;
          }
          // The log is the offset parent, so layout coordinates are independent
          // of the new bubble's visual entry transform.
          const top = () => Math.max(0, reply.offsetTop - 8);
          if (top() < endOf(node) + 8) {
            anchor.current = next.id;
            follow.current = false;
            scroll(top, next.animate);
          } else {
            scroll(() => endOf(node), next.animate);
          }
          return;
        }
        if (next && last?.dataset.turnId === next.id && !next.typingSeen) {
          next.typingSeen = true;
          if (follow.current) {const question=last.querySelector<HTMLElement>(".mine");scroll(()=>question?question.offsetTop-8:endOf(node),false);}
          return;
        }
        if (animation.current) return;
        if (follow.current) scroll(() => endOf(node), false);
        else if (anchor.current && last?.dataset.turnId === anchor.current) {
          const reply = last.querySelector<HTMLElement>(".reply:not(.help-typing)");
          if (reply) scroll(() => reply.offsetTop - 8, false);
        } else setAway(endOf(node) - node.scrollTop > 40);
      });
    };
    align();
    const observer = new ResizeObserver(align);
    observer.observe(node);
    if (node.lastElementChild) observer.observe(node.lastElementChild);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [active, turns, scroll, cancel]);
  useLayoutEffect(() => {
    if (!active) cancel();
    return cancel;
  }, [active, cancel]);

  return { log, away, startTurn, restoreTurns, bottom, onScroll, interrupt };
}
