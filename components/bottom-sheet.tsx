"use client";
import { useLayoutEffect, useRef } from "react";
import { activeBackSurface, backControlEnabled } from "../lib/back-gesture";
import "./bottom-sheet.css";
import { createMotionTrack, nativeVisual, type MotionHandle } from "../lib/pos-motion";
import { dismissActiveKeyboard } from "../lib/keyboard-dismiss";

type Drag = {id:number; x:number; y:number; t:number; control:HTMLButtonElement; fromGrip:boolean; engaged:boolean; keyboardFirst:boolean};
const controls="button,a,input,textarea,select,label,summary,[contenteditable],[role=button],[role=slider],canvas,[inert],[data-sheet-gesture-ignore]";

function atScrollStart(target:Element,surface:HTMLElement) {
  for(let node:Element|null=target;node&&surface.contains(node);node=node.parentElement){
    if(node.scrollTop>1&&node.scrollHeight>node.clientHeight+1)return false;
    if(node.scrollWidth>node.clientWidth+2&&/auto|scroll/.test(getComputedStyle(node).overflowX))return false;
  }
  return true;
}

/** One gesture owner per sheet. Never close a dialog directly: invoke exactly the existing
 * guarded cancel button, not a form submit, history.back(), or a mutation. */
export function BottomSheetGrip(){
  const ref=useRef<HTMLDivElement>(null);
  // Install gesture listeners before the first visible frame, not after paint.
  useLayoutEffect(()=>{
    const grip=ref.current;
    const node=grip?.closest<HTMLElement>("dialog,[role=dialog]");
    if(!node||!grip)return;
    const surface:HTMLElement=node;
    const handle:HTMLElement=grip;
    let drag:Drag|null=null;
    let interruption:AbortController|null=null;
    let blockClickUntil=0;
    const track=createMotionTrack(0,value=>surface.style.setProperty("--sheet-offset",value+"px"));
    let entrance:MotionHandle|undefined;
    const clear=()=>{interruption?.abort();interruption=null;drag=null;surface.removeAttribute("data-sheet-dragging");track.settle(0,.13,()=>surface.style.removeProperty("--sheet-offset"));};
    const closed=()=>{entrance?.cancel();entrance=undefined;surface.style.removeProperty("transform");clear();track.jump(0);};
    // Observe the actual top-layer open state, including reused dialogs.
    // A 7px entrance retains the original grip's immediate hit target.
    let wasOpen=false;
    const syncOpen=()=>{
      const open=surface instanceof HTMLDialogElement&&surface.open;
      if(open&&!wasOpen){
        entrance?.cancel();
        entrance=nativeVisual(surface,"transform",["translateY(7px)","translateY(0px)"],{duration:.11,ease:"easeOut",onComplete:()=>{surface.style.removeProperty("transform");entrance=undefined;}});
      }else if(!open&&wasOpen)closed();
      wasOpen=open;
    };
    const observer=new MutationObserver(syncOpen);observer.observe(surface,{attributes:true,attributeFilter:["open"]});syncOpen();
    const control=()=>surface.querySelector<HTMLButtonElement>("button[data-sheet-dismiss]");
    // Quantity/amount editors preselect their input on open. The dedicated grip
    // is outside that field; it must work without requiring a tap to blur.
    function selected(fromGrip:boolean){
      const focused=document.activeElement;
      return Boolean(document.getSelection()?.toString())&&!(fromGrip&&(focused instanceof HTMLInputElement||focused instanceof HTMLTextAreaElement));
    }
    function begin(id:number,x:number,y:number,t:number,target:EventTarget|null) {
      clear();track.jump(0);
      if(!handle.getClientRects().length||!(target instanceof Element)||!surface.contains(target)||!activeBackSurface(surface)||
        target.closest("dialog,[role=dialog]")!==surface||target.closest(controls)||
        selected(handle.contains(target))||(!handle.contains(target)&&!atScrollStart(target,surface)))return;
      const r=surface.getBoundingClientRect();
      if(x<r.left||x>r.right||y<r.top||y>r.bottom)return; // native backdrop retargets to dialog
      const b=control();
      if(!b||!backControlEnabled(b))return;
      drag={id,x,y,t,control:b,fromGrip:handle.contains(target),engaged:false,keyboardFirst:document.documentElement.hasAttribute("data-pos-keyboard-open")};
      // Only an active candidate needs document-wide interruption observation.
      // A second contact may start outside the panel while the first is down.
      interruption=new AbortController();
      const signal=interruption.signal;
      window.addEventListener("blur",clear,{signal});
      window.addEventListener("pagehide",clear,{signal});
      document.addEventListener("visibilitychange",()=>{if(document.hidden)clear();},{signal});
      document.addEventListener("touchstart",e=>{if(e.touches.length!==1)clear();},{capture:true,passive:true,signal});
    }
    function move(id:number,x:number,y:number,event:Event) {
      const g=drag;
      if(!g||g.id!==id)return;
      const dx=x-g.x, dy=y-g.y;
      if(!g.engaged){
        if(Math.max(Math.abs(dx),Math.abs(dy))<8)return;
        // A grip owns its gesture via touch-action:none, including the first
        // noncancelable move occasionally emitted just after native scroll momentum.
        if(dy<=0||Math.abs(dx)>.55*dy||(!event.cancelable&&!g.fromGrip)){clear();return;}
        g.engaged=true;
      }
      if(!backControlEnabled(g.control)||!activeBackSurface(surface)||selected(g.fromGrip)){clear();return;}
      if(event.cancelable)event.preventDefault();
      // Motion follows the finger; no fading, content remount, or rerender per pixel.
      if(g.keyboardFirst)return;
      surface.dataset.sheetDragging="";
      track.jump(Math.max(0,Math.min(dy,surface.clientHeight)));
    }
    function end(id:number,x:number,y:number,t:number,event:Event){
      const g=drag;clear();
      if(!g||g.id!==id||!g.engaged)return;
      if(event.cancelable)event.preventDefault();
      const dy=y-g.y;
      blockClickUntil=performance.now()+350;
      if(Math.abs(x-g.x)>.55*dy||!(dy>=Math.min(110,Math.max(66,surface.clientHeight*.25))||
        (dy>=48&&dy/Math.max(t-g.t,1)>=.55)))return;
      if(g.keyboardFirst){dismissActiveKeyboard();return;}
      if(activeBackSurface(surface)&&g.control===control()&&backControlEnabled(g.control)&&!selected(g.fromGrip))g.control.click();
    }
    const ts=(e:TouchEvent)=>{const p=e.touches[0];if(e.touches.length!==1||!p){clear();return;} begin(p.identifier,p.clientX,p.clientY,e.timeStamp,e.target);};
    const tm=(e:TouchEvent)=>{const p=e.touches[0];if(e.touches.length!==1||!p){clear();return;}move(p.identifier,p.clientX,p.clientY,e);};
    const te=(e:TouchEvent)=>{const p=e.changedTouches[0];if(e.touches.length||!p){clear();return;}end(p.identifier,p.clientX,p.clientY,e.timeStamp,e);};
    // On touch devices native vertical scroll wins unless the first movement was
    // a down-pull at the top. Only the grip captures desktop mouse/pen drags.
    const pd=(e:PointerEvent)=>{if(e.pointerType==="touch"||!e.isPrimary||e.button!==0)return;begin(e.pointerId,e.clientX,e.clientY,e.timeStamp,e.target);if(drag)grip.setPointerCapture(e.pointerId);};
    const pm=(e:PointerEvent)=>{if(e.pointerType!=="touch")move(e.pointerId,e.clientX,e.clientY,e);};
    const pu=(e:PointerEvent)=>{if(e.pointerType!=="touch")end(e.pointerId,e.clientX,e.clientY,e.timeStamp,e);};
    const pc=(e:PointerEvent)=>{if(e.pointerType!=="touch")clear();};
    const click=(e:MouseEvent)=>{if(e.detail&&performance.now()<blockClickUntil&&e.target instanceof Element&&!e.target.closest(controls)){e.preventDefault();e.stopPropagation();}};
    const controller=new AbortController(),signal=controller.signal;
    surface.addEventListener("touchstart",ts,{passive:true,signal});
    surface.addEventListener("touchmove",tm,{passive:false,signal});
    surface.addEventListener("touchend",te,{passive:false,signal});
    surface.addEventListener("touchcancel",clear,{signal});
    surface.addEventListener("close",closed,{signal});
    surface.addEventListener("click",click,{capture:true,signal});
    grip.addEventListener("pointerdown",pd,{signal});grip.addEventListener("pointermove",pm,{signal});
    grip.addEventListener("pointerup",pu,{signal});grip.addEventListener("pointercancel",pc,{signal});
    grip.addEventListener("lostpointercapture",pc,{signal});
    return()=>{observer.disconnect();controller.abort();closed();track.destroy();surface.style.removeProperty("--sheet-offset");};
  },[]);
  return <div ref={ref} className="pos-sheet-grip" aria-hidden="true"><span/></div>;
}
