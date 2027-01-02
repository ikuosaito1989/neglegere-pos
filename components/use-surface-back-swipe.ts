"use client";
import {useEffect,useLayoutEffect,useRef} from "react";
import {cancelBackDragPresentation,clearBackRelease,moveSurfaceBackDrag,moveExistingBackDrag,finishBackDragPresentation,settleBackDragPresentation,hasBackReleaseAwaitingHistory} from "../lib/back-drag-presentation";
import {hasUnsavedDrafts} from "../lib/unsaved-drafts";
import {activeBackSurface,backControlEnabled,backDirection,backGestureInput,backInputMoveAllowed,backInputProtected,backGestureElement,hasBackTextSelection,canStartBackGesture,completedBackGesture,backReleaseVelocity,recordBackMotion,type BackMotionSample,consumeBackGesture,guardBackDragClick} from "../lib/back-gesture";

// Fullscreen dialog/routes are outside the tab pane and have no tab preview.
// Use their existing Back action, never history.back blindly. Capture the
// selected surface/control at touchstart; nested modals and scope changes
// must not cause the same gesture to navigate a different screen.
export function useSurfaceBackSwipe(active:boolean,getSurface:()=>HTMLElement|null,getBack:(surface:HTMLElement)=>HTMLElement|undefined,allowLinks=true,physicalTarget=false){
  const current=useRef({getSurface,getBack,allowLinks,physicalTarget});
  useLayoutEffect(()=>{current.current={getSurface,getBack,allowLinks,physicalTarget};},[getSurface,getBack,allowLinks,physicalTarget]);
  useEffect(()=>{
    if(!active)return;
    let start:{surface:HTMLElement;control:HTMLElement;touch:Touch;time:number;surfaceStartX:number;input?:ReturnType<typeof backGestureInput>;inputDrag:boolean;motion:BackMotionSample[]}|null=null;
    const cancel=()=>{start=null;cancelBackDragPresentation();};
    function begin(e:TouchEvent){
      const interrupted=cancelBackDragPresentation();cancel();clearBackRelease();const touch=e.touches[0],surface=current.current.getSurface(),target=interrupted&&touch?document.elementFromPoint(touch.clientX,touch.clientY):backGestureElement(e.target);
      if(e.touches.length!==1||!touch||!surface||!target||!canStartBackGesture(surface,target,touch.clientX,touch.clientY,{allowLinks:current.current.allowLinks,physicalTarget:current.current.physicalTarget}))return;
      const control=current.current.getBack(surface);
      if(control&&backControlEnabled(control)){if(!backGestureInput(target))guardBackDragClick(e);start={surface,control,touch,time:e.timeStamp,surfaceStartX:touch.clientX-surface.getBoundingClientRect().left,input:backGestureInput(target),inputDrag:false,motion:[{dx:0,time:e.timeStamp}]};}
    }
    function move(e:TouchEvent){
      if(!start)return;const touch=e.touches[0];
      if(!activeBackSurface(start.surface)||current.current.getSurface()!==start.surface){cancel();return;}
      if(e.touches.length!==1||touch.identifier!==start.touch.identifier){cancel();return;}
      const dx=touch.clientX-start.touch.clientX,dy=touch.clientY-start.touch.clientY;
      recordBackMotion(start.motion,dx,e.timeStamp);
      const direction=backDirection(dx,dy);
      if(direction==="reject"||!backInputMoveAllowed(start.input,e.timeStamp-start.time,start.inputDrag)){cancel();return;}
      if(direction==="right"){if(start.input){start.inputDrag=true;if(e.cancelable)e.preventDefault();}moveSurfaceBackDrag(start.surface,start.control,dx);}
      else moveExistingBackDrag(Math.max(0,dx));
    }
    function end(e:TouchEvent){
      const g=start;start=null;const touch=e.changedTouches[0];
      if(!g)return;
      if(!touch||e.touches.length||touch.identifier!==g.touch.identifier||hasBackTextSelection(g.surface)||backInputProtected(g.input)||g.input&&!g.inputDrag||!activeBackSurface(g.surface)||
        current.current.getSurface()!==g.surface||current.current.getBack(g.surface)!==g.control||!backControlEnabled(g.control)){cancelBackDragPresentation();return;}
      if(completedBackGesture(touch.clientX-g.touch.clientX,touch.clientY-g.touch.clientY,e.timeStamp-g.time,g.surface.clientWidth,g.surfaceStartX,backReleaseVelocity(g.motion,touch.clientX-g.touch.clientX,e.timeStamp))){
        consumeBackGesture(e);
        const manualHistory=g.control.matches(".guide-toolbar > a[aria-label=戻る]")&&(Number(history.state?.guideDepth)>0||history.state?.posManual===true);
        finishBackDragPresentation(!hasUnsavedDrafts(),manualHistory,g.surface);g.control.click();
      }else settleBackDragPresentation();
    }
    document.addEventListener("touchstart",begin,{capture:true,passive:true});
    document.addEventListener("touchmove",move,{capture:true,passive:false});
    document.addEventListener("touchend",end,{capture:true,passive:false});
    document.addEventListener("touchcancel",cancel,true);
    const historyChanged=()=>{start=null;if(!hasBackReleaseAwaitingHistory())cancelBackDragPresentation();};
    window.addEventListener("popstate",historyChanged);window.addEventListener("blur",cancel);window.addEventListener("storage",cancel);
    return()=>{document.removeEventListener("touchstart",begin,true);document.removeEventListener("touchmove",move,true);document.removeEventListener("touchend",end,true);document.removeEventListener("touchcancel",cancel,true);window.removeEventListener("popstate",historyChanged);window.removeEventListener("blur",cancel);window.removeEventListener("storage",cancel);};
  },[active]);
}
