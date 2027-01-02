import {activeBackSurface,backControlEnabled,backDirection,canStartBackGesture,completedBackGesture,findBackControl} from "../lib/back-gesture";
import {guardUnsaved,hasUnsavedDrafts} from "../lib/unsaved-drafts";
import {withoutDetailTransition,cancelPendingNavigation,cancelDetailPresentation} from "../lib/detail-transition";
import { flushSync } from "react-dom";
import { useCallback, useLayoutEffect, useRef, useState, useSyncExternalStore, type TouchEvent } from "react";
import { scrollToPageTop, clearDetailScroll, captureTabPosition, restoreTabPosition } from "../lib/scroll";
import { useMenuDrag } from "./use-menu-drag";

type Gesture = {
  touch: React.Touch;
  time: number;
  back?: HTMLButtonElement;
  destination: number;
  moving: boolean;
  protectDraft: boolean;
  pending?: AbortController;
  dispose?:()=>void;
  dx?:number;
};

function reduced() {
  return matchMedia("(prefers-reduced-motion: reduce)").matches;
}

const tabKey = "pos.tab";
const subscribe = () => () => {};

export function useTabNavigation(initial: number, count: number, disabled: number[],prepare?: (next:number,commit:()=>void)=>void,canPreviewTab?:(next:number)=>boolean,preparePreviewTab?:(next:number,signal:AbortSignal,ready:(install:()=>void,dispose:()=>void)=>void)=>void) {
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
  const settling=useRef<Gesture|null>(null);

  const clear=useCallback((keepPrepared=false)=>{
    window.clearTimeout(timer.current);
    timer.current = undefined;
    start.current?.pending?.abort();
    if(!keepPrepared){start.current?.dispose?.();settling.current?.dispose?.();}
    settling.current=null;
    start.current = null;
    document.body.removeAttribute("data-swiping");
    document.body.style.removeProperty("--swipe-x");
    showPreview(null);
  },[]);
  useLayoutEffect(()=>()=>{ // Account/scope gates can unmount the POS during a drag.
    window.clearTimeout(timer.current);
    start.current?.pending?.abort();settling.current?.pending?.abort();
    document.body.removeAttribute("data-swiping");
    document.body.style.removeProperty("--swipe-x");
  },[]);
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
        cancelDetailPresentation();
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

  function onTouchStart(event: TouchEvent<HTMLElement>) {
    if (timer.current !== undefined) return;
    if (start.current) clear();
    const target = event.target as Element;
    const touch = event.touches[0];
    if(event.touches.length!==1||!touch||!(target instanceof Element)||!canStartBackGesture(event.currentTarget,target,touch.clientX,touch.clientY))return;
    const main =
      target.closest<HTMLElement>(".scanner.active") ??
      event.currentTarget.querySelector<HTMLElement>(".scanner.active") ??
      event.currentTarget;
    const back = findBackControl(main) as HTMLButtonElement|undefined;
    const destination = back ? tab : history.current.findLast((entry) => !disabled.includes(entry.tab))?.tab;
    if (destination === undefined || (back&&!backControlEnabled(back))) return;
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
    g.dx=dx;
    if (!g.moving) {
      const direction=backDirection(dx,dy);
      if(direction==="pending")return;
      if(direction==="reject")return clear();
      // Native fullscreen and confirmation sheets stay in their own layer.
      if (
        reduced() ||
        g.protectDraft ||
        document.fullscreenElement ||
        (g.back && g.back.dataset.back !== "screen")
      )
        return;
      const reveal=()=>{
        g.moving=true;
        showPreview({
          tab:g.destination,
          top:Math.max(0,document.querySelector("header")?.getBoundingClientRect().bottom??0),
        });
        document.body.dataset.swiping="drag";
        document.body.style.setProperty("--swipe-x",Math.max(0,g.dx??0)+"px");
      };
      // Read a detached catalog only after an actual back gesture starts.
      // The departing pane remains still until the authorized destination
      // can be painted, so no loading placeholder is ever dragged into view.
      if(!g.back&&canPreviewTab&&!canPreviewTab(g.destination)){
        if(!g.pending&&preparePreviewTab){
          const controller=new AbortController();g.pending=controller;
          preparePreviewTab(g.destination,controller.signal,(install,dispose)=>{
            if(start.current!==g||g.moving||controller.signal.aborted||!(g.dx&&g.dx>=8))return;
            g.dispose=dispose;
            flushSync(()=>{install();reveal();});
          });
        }
        return;
      }
      reveal();
    }
    document.body.style.setProperty("--swipe-x", Math.max(0, dx) + "px");
  }
  function finish(commit: boolean) {
    const g = start.current;
    if (!g) return;
    start.current = null;
    g.pending?.abort();
    settling.current=g;
    function done() {
      clear(commit);
      if (!commit || !g)return;
      if (g.back) {
        if (backControlEnabled(g.back)&&pane.current&&activeBackSurface(pane.current)) withoutDetailTransition(()=>g.back!.click());
      } else guardUnsaved(() => {
        cancelPendingNavigation();
        const commitDestination=()=>{
          const index=history.current.findLastIndex(entry=>entry.tab===g.destination);
          const position=index<0?undefined:history.current[index].position;
          if(index>=0)history.current.length=index;
          clearDetailScroll();
          cancelDetailPresentation();
          flushSync(()=>setTab(g.destination));
          restoreTabPosition(position);
        };
        // A visibly completed preview already has a destination payload.
        // Otherwise retain the old view until normal preparation succeeds.
        if(prepare&&(!g.moving||canPreviewTab?.(g.destination)===false)){g.dispose?.();prepare(g.destination,commitDestination);}
        else commitDestination();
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
      !activeBackSurface(event.currentTarget) ||
      !end ||
      end.identifier !== g.touch.identifier ||
      event.touches.length ||
      window.getSelection()?.toString()
    )
      return finish(false);
    const dx = end.clientX - g.touch.clientX;
    finish(completedBackGesture(dx,end.clientY-g.touch.clientY,event.timeStamp-g.time,event.currentTarget.clientWidth));
  }
  return {
    tab,
    restored: saved !== undefined,
    visit,
    preview,
    cancelPreview:clear,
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
