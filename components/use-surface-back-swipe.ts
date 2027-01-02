"use client";
import {useEffect,useLayoutEffect,useRef} from "react";
import {activeBackSurface,backControlEnabled,backDirection,canStartBackGesture,completedBackGesture} from "../lib/back-gesture";

// Fullscreen dialog/routes are outside the tab pane and have no tab preview.
// Use their existing Back action, never history.back blindly. Capture the
// selected surface/control at touchstart; nested modals and scope changes
// must not cause the same gesture to navigate a different screen.
export function useSurfaceBackSwipe(active:boolean,getSurface:()=>HTMLElement|null,getBack:(surface:HTMLElement)=>HTMLElement|undefined,allowLinks=false){
  const current=useRef({getSurface,getBack,allowLinks});
  useLayoutEffect(()=>{current.current={getSurface,getBack,allowLinks};},[getSurface,getBack,allowLinks]);
  useEffect(()=>{
    if(!active)return;
    let start:{surface:HTMLElement;control:HTMLElement;touch:Touch;time:number}|null=null;
    const cancel=()=>{start=null;};
    function begin(e:TouchEvent){
      cancel();const touch=e.touches[0],surface=current.current.getSurface();
      if(e.touches.length!==1||!touch||!surface||!(e.target instanceof Element)||!canStartBackGesture(surface,e.target,touch.clientX,touch.clientY,{allowLinks:current.current.allowLinks}))return;
      const control=current.current.getBack(surface);
      if(control&&backControlEnabled(control))start={surface,control,touch,time:e.timeStamp};
    }
    function move(e:TouchEvent){
      if(!start)return;const touch=e.touches[0];
      if(e.touches.length!==1||touch.identifier!==start.touch.identifier||backDirection(touch.clientX-start.touch.clientX,touch.clientY-start.touch.clientY)==="reject")cancel();
    }
    function end(e:TouchEvent){
      const g=start;cancel();const touch=e.changedTouches[0];
      if(!g||!touch||e.touches.length||touch.identifier!==g.touch.identifier||window.getSelection()?.toString()||!activeBackSurface(g.surface)||
        current.current.getSurface()!==g.surface||current.current.getBack(g.surface)!==g.control||!backControlEnabled(g.control))return;
      if(completedBackGesture(touch.clientX-g.touch.clientX,touch.clientY-g.touch.clientY,e.timeStamp-g.time,g.surface.clientWidth)){
        if(e.cancelable)e.preventDefault();
        e.stopPropagation();g.control.click();
      }
    }
    document.addEventListener("touchstart",begin,{capture:true,passive:true});
    document.addEventListener("touchmove",move,{capture:true,passive:true});
    document.addEventListener("touchend",end,{capture:true,passive:false});
    document.addEventListener("touchcancel",cancel,true);
    window.addEventListener("popstate",cancel);window.addEventListener("blur",cancel);window.addEventListener("storage",cancel);
    return()=>{document.removeEventListener("touchstart",begin,true);document.removeEventListener("touchmove",move,true);document.removeEventListener("touchend",end,true);document.removeEventListener("touchcancel",cancel,true);window.removeEventListener("popstate",cancel);window.removeEventListener("blur",cancel);window.removeEventListener("storage",cancel);};
  },[active]);
}
