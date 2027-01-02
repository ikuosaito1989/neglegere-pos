import {activeBackSurface,backControlEnabled,backDirection,backGestureInput,backInputMoveAllowed,backInputProtected,backGestureElement,hasBackTextSelection,canStartBackGesture,completedBackGesture,backDragVelocity,recordBackMotion,type BackMotionSample,consumeBackGesture,findBackControl,guardBackDragClick} from "../lib/back-gesture";
import {cancelBackDragPresentation,clearBackRelease,moveMainBackDrag,finishBackDragPresentation,settleBackDragPresentation,hasBackReleaseAwaitingHistory,completeBackDragPresentation,interruptBackDragForTouch} from "../lib/back-drag-presentation";
import {guardUnsaved,hasUnsavedDrafts} from "../lib/unsaved-drafts";
import {cancelPendingNavigation,cancelDetailPresentation} from "../lib/detail-transition";
import { flushSync } from "react-dom";
import { useCallback, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { scrollToPageTop, clearDetailScroll, captureTabPosition, restoreTabPosition } from "../lib/scroll";
import { createMotionTrack } from "../lib/pos-motion";
import { useMenuDrag } from "./use-menu-drag";
import {tabNavigationPreparationKey,useNavigationPreparation} from "../lib/navigation-preparation";

type Gesture = {
  touch: Touch;
  time: number;
  surfaceStartX:number;
  back?: HTMLButtonElement;
  destination: number;
  scope: string;
  input?:ReturnType<typeof backGestureInput>;
  inputDrag:boolean;
  engaged:boolean;
  motion:BackMotionSample[];
};

const tabKey = "pos.tab";
const subscribe = () => () => {};

export function useTabNavigation(initial: number, count: number, disabled: number[],prepare?: (next:number,commit:()=>void)=>void,scope:()=>string=()=>"",nativeInitialTab?:number) {
  const saved = useSyncExternalStore(
    subscribe,
    () => {
      if(nativeInitialTab!==undefined)return nativeInitialTab;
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
  const history = useRef<{tab:number;position:ReturnType<typeof captureTabPosition>}[]>([]);
  const pane = useRef<HTMLElement>(null);
  const menuPreparation=useRef<{next:number;scope:string;key:string}|null>(null);
  useLayoutEffect(()=>useNavigationPreparation.subscribe(state=>{
    if(menuPreparation.current&&state.pendingKey!==menuPreparation.current.key)menuPreparation.current=null;
  }),[]);
  const start = useRef<Gesture | null>(null);
  const cue=useRef<ReturnType<typeof createMotionTrack>|null>(null);
  const clear=useCallback((keepPresentation?:unknown)=>{
    if(keepPresentation!==true)cancelBackDragPresentation();
    start.current=null;cue.current?.destroy();cue.current=null;
    document.body.removeAttribute("data-back-gesture");
    document.body.style.removeProperty("--back-gesture-x");
  },[]);
  useLayoutEffect(()=>{
    // A scope/tab change or native interruption cannot finish a stale gesture.
    const clearHistory=()=>clear(hasBackReleaseAwaitingHistory());
    window.addEventListener("popstate",clearHistory);
    window.addEventListener("pagehide",clear);
    window.addEventListener("blur",clear);
    window.addEventListener("storage",clear);
    return()=>{
      clear();
      window.removeEventListener("popstate",clearHistory);
      window.removeEventListener("pagehide",clear);
      window.removeEventListener("blur",clear);
      window.removeEventListener("storage",clear);
    };
  },[clear,tab]);
  useLayoutEffect(()=>{
    if(start.current&&(!pane.current||!activeBackSurface(pane.current)||start.current.scope!==scope()))clear();
  });
  function visit(next: number, before?:()=>void|boolean,prepared=false,menuRequest=false) {
    clear();
    if (disabled.includes(next)) return;
    // Repeated taps on the same still-pending authorized read must not
    // restart it or churn the selected lens. A new target may supersede.
    const pendingMenu=menuPreparation.current;
    if(!prepared&&menuRequest&&pendingMenu?.next===next&&pendingMenu.scope===scope()&&useNavigationPreparation.getState().pendingKey===pendingMenu.key)return;
    if(!prepared){cancelPendingNavigation();menuPreparation.current=null;}
    if (next !== tab) guardUnsaved(() => {
      const commit=()=>{
        menuPreparation.current=null;
        const position=captureTabPosition();
        if(before?.()===false)return;
        history.current = [...history.current.filter((entry) => entry.tab !== tab), {tab,position}];
        clearDetailScroll();
        cancelDetailPresentation();
        flushSync(()=>setTab(next));
        scrollToPageTop();
      };
      if(prepare&&!prepared){
        const key=menuRequest?tabNavigationPreparationKey(next):undefined;
        if(key)menuPreparation.current={next,scope:scope(),key};
        prepare(next,commit);
        if(menuPreparation.current&&useNavigationPreparation.getState().pendingKey!==key)menuPreparation.current=null;
      }else commit();
    });
    else {
      if(next===4)clearDetailScroll();
      scrollToPageTop();
    }
  }
  const menu = useMenuDrag();

  function onTouchStart(event: TouchEvent) {
    if(hasBackReleaseAwaitingHistory())return;
    const interrupted=interruptBackDragForTouch();clearBackRelease();
    if(start.current)clear();
    const surface=pane.current,touch=event.touches[0];
    if(event.touches.length!==1||!touch||!surface||!activeBackSurface(surface))return;
    let target=interrupted?document.elementFromPoint(touch.clientX,touch.clientY):backGestureElement(event.target);
    // Chromium/WebKit can still hit the View Transition snapshot as <html>
    // on a rapid second gesture. The destination is already committed. Drop
    // presentation synchronously, then re-hit-test the *real* control; do not
    // guess from coordinates or bypass input/scroll/authorization checks.
    if(target===document.documentElement){
      const box=surface.getBoundingClientRect();
      if(touch.clientX<box.left||touch.clientX>box.right||touch.clientY<box.top||touch.clientY>box.bottom)return;
      if(document.documentElement.hasAttribute("data-pos-detail-ready"))cancelDetailPresentation();
      target=document.elementFromPoint(touch.clientX,touch.clientY);
    }
    if(!target||!canStartBackGesture(surface,target,touch.clientX,touch.clientY))return;
    const main=target.closest<HTMLElement>(".scanner.active")??surface.querySelector<HTMLElement>(".scanner.active")??surface;
    const back = findBackControl(main) as HTMLButtonElement|undefined;
    const destination = back ? tab : history.current.findLast((entry) => !disabled.includes(entry.tab))?.tab;
    if (destination === undefined || (back&&!backControlEnabled(back))) return;
    if(!backGestureInput(target))guardBackDragClick(event);
    start.current = {
      touch,
      time: event.timeStamp,
      surfaceStartX:touch.clientX-surface.getBoundingClientRect().left,
      back,
      destination,
      scope: scope(),
      input:backGestureInput(target),inputDrag:false,engaged:false,motion:[{dx:0,time:event.timeStamp}],
    };
  }

  function onTouchMove(event: TouchEvent) {
    const g=start.current,touch=event.touches[0];
    if(!g)return;
    if(event.touches.length!==1||!touch||touch.identifier!==g.touch.identifier||g.scope!==scope())return clear();
    const dx=touch.clientX-g.touch.clientX,dy=touch.clientY-g.touch.clientY;
    recordBackMotion(g.motion,dx,event.timeStamp);
    if(!backInputMoveAllowed(g.input)||pane.current&&hasBackTextSelection(pane.current))return clear();
    // Once the horizontal slop is owned, keep following reversals until
    // release; a vertical/left start never steals native scrolling.
    if(!g.engaged){
      const direction=backDirection(dx,dy);
      if(direction==="reject")return clear();
      if(direction==="pending")return;
      g.engaged=true;
    }
    if(g.input)g.inputDrag=true;
    if(event.cancelable)event.preventDefault();
    if(document.fullscreenElement||matchMedia("(prefers-reduced-motion: reduce)").matches)return;
    // Move the actual surface; do not clone screens or shift fixed-child geometry.
    document.body.dataset.backGesture="";
    const following=pane.current&&moveMainBackDrag(pane.current,Math.max(0,dx),g.back);
    if(!cue.current)cue.current=createMotionTrack(0,value=>document.body.style.setProperty("--back-gesture-x",value+"px"));
    cue.current.jump(following?0:Math.max(0,Math.min(36,dx/5)));
  }
  function finish(g:Gesture,commit:boolean){
    clear();
    if(!commit||!g||g.scope!==scope()||!pane.current||!activeBackSurface(pane.current))return;
    if (g.back) {
      const surface=pane.current.querySelector<HTMLElement>(".scanner.active")??pane.current;
      if(findBackControl(surface)===g.back&&backControlEnabled(g.back))g.back.click();
      return;
    }
    if(disabled.includes(g.destination))return;
    guardUnsaved(()=>{
      if(g.scope!==scope())return;
      cancelPendingNavigation();
      const commitDestination=()=>{
        if(g.scope!==scope())return;
        const index=history.current.findLastIndex(entry=>entry.tab===g.destination);
        if(index<0)return;
        const position=history.current[index].position;
        history.current.length=index;
        clearDetailScroll();
        cancelDetailPresentation();
        flushSync(()=>setTab(g.destination));
        restoreTabPosition(position);
      };
      // A detached tab uses the ordinary single authorized preparation. A
      // cancelled gesture never starts IndexedDB/image/network work.
      if(prepare)prepare(g.destination,commitDestination);
      else commitDestination();
    });
  }
  function onTouchEnd(event: TouchEvent) {
    const g=start.current,surface=pane.current;
    if(!g||!surface)return;
    const end=event.changedTouches[0];
    if (
      !activeBackSurface(surface) ||
      !end ||
      end.identifier !== g.touch.identifier ||
      event.touches.length ||
      hasBackTextSelection(surface)||backInputProtected(g.input)||g.input&&!g.inputDrag
    )
      return finish(g,false);
    const dx = end.clientX - g.touch.clientX;
    const velocity=backDragVelocity(g.motion,dx,event.timeStamp);
    const committed=completedBackGesture(dx,end.clientY-g.touch.clientY,event.timeStamp-g.time,surface.clientWidth,g.surfaceStartX,Math.max(0,velocity));
    if(committed){
      consumeBackGesture(event);
      const valid=()=>g.scope===scope()&&pane.current===surface&&activeBackSurface(surface)&&
        !!g.back&&findBackControl(surface)===g.back&&backControlEnabled(g.back)&&!hasUnsavedDrafts()&&!backInputProtected(g.input);
      // Keep the actual outgoing and authorized rear panes in their final
      // geometry until the spring finishes, then invoke the one real Back.
      clear(true);
      const animate=()=>completeBackDragPresentation(velocity,valid,()=>finish(g,true));
      if(valid()&&(animate()||moveMainBackDrag(surface,0,g.back)&&animate()))return;
      finishBackDragPresentation(false);finish(g,true);
    }else {settleBackDragPresentation(velocity);clear(true);}
  }
  // Use document capture like the independent full-screen surfaces. A second
  // swipe that began on a browser snapshot has <html> as its original target,
  // so React's main-only bubbling handler cannot receive its move or end.
  const handlers=useRef({onTouchStart,onTouchMove,onTouchEnd});
  useLayoutEffect(()=>{handlers.current={onTouchStart,onTouchMove,onTouchEnd};});
  useLayoutEffect(()=>{
    const begin=(e:TouchEvent)=>handlers.current.onTouchStart(e);
    const move=(e:TouchEvent)=>handlers.current.onTouchMove(e);
    const end=(e:TouchEvent)=>handlers.current.onTouchEnd(e);
    document.addEventListener("touchstart",begin,{capture:true,passive:true});
    document.addEventListener("touchmove",move,{capture:true,passive:false});
    document.addEventListener("touchend",end,{capture:true,passive:false});
    const cancelTouch=()=>{if(start.current){settleBackDragPresentation();clear(true);}};
    document.addEventListener("touchcancel",cancelTouch,true);
    return()=>{
      document.removeEventListener("touchstart",begin,true);
      document.removeEventListener("touchmove",move,true);
      document.removeEventListener("touchend",end,true);
      document.removeEventListener("touchcancel",cancelTouch,true);
    };
  },[clear]);
  return {
    tab,
    restored: saved !== undefined,
    visit,
    menu,
    gestures: {ref:pane},
  };
}
