"use client";
import { useLayoutEffect, useRef } from "react";
import { activeBackSurface, backControlEnabled, backGestureElement, hasBackTextSelection, recordBackMotion, backDragVelocity, guardBackDragClick, type BackMotionSample } from "../lib/back-gesture";
import "./bottom-sheet.css";
import { createMotionTrack, nativeVisual, type MotionHandle } from "../lib/pos-motion";
import { dismissActiveKeyboard } from "../lib/keyboard-dismiss";

type Drag = {id:number; x:number; y:number; origin:number; control:HTMLButtonElement; fromGrip:boolean; engaged:boolean; keyboardFirst:boolean; motion:BackMotionSample[]};
import {detailMotionSeconds as sheetTransitionSeconds} from "../lib/motion-timing";
const dismissals=new WeakMap<HTMLElement,(close:()=>void,onAccepted?:()=>void)=>void>();
/** Only call after the existing cancel/unsaved guard has authorized closing.
 * Save/confirm/file-picker/scope invalidation paths still close directly. */
export function dismissBottomSheet(surface:HTMLElement|null|undefined,close:()=>void,onAccepted?:()=>void){
  const dismiss=surface&&dismissals.get(surface);
  if(dismiss)dismiss(close,onAccepted);else {onAccepted?.();close();}
}
const controls="input,textarea,select,label,[contenteditable],[role=slider],[role=checkbox],[role=radio],[role=switch],canvas,video,[inert],[data-sheet-gesture-ignore]";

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
    let closing=false,painted=0,releaseVelocity=0,shadeBase=.4,shadeDistance=1;
    let refusedClose:ReturnType<typeof setTimeout>|undefined;
    const track=createMotionTrack(0,value=>{
      painted=value;surface.style.setProperty("--sheet-offset",value+"px");
      surface.toggleAttribute("data-sheet-motion",value>.01);
      surface.style.setProperty("--sheet-dim",String(shadeBase*(1-Math.min(1,value/shadeDistance))));
    });
    let entrance:MotionHandle|undefined;
    const detachDrag=()=>{interruption?.abort();interruption=null;drag=null;surface.removeAttribute("data-sheet-dragging");};
    const returnToRest=(velocity=0)=>{
      track.jump(painted);
      track.settle(0,sheetTransitionSeconds,()=>{surface.style.removeProperty("--sheet-offset");surface.style.removeProperty("--sheet-dim");surface.removeAttribute("data-sheet-motion");},"easeOut",true,velocity*1000);
    };
    const clear=()=>{detachDrag();if(!closing)returnToRest();};
    const closed=()=>{clearTimeout(refusedClose);entrance?.cancel();entrance=undefined;surface.style.removeProperty("transform");detachDrag();closing=false;surface.removeAttribute("data-sheet-closing");track.jump(0);surface.style.removeProperty("--sheet-offset");surface.style.removeProperty("--sheet-dim");surface.removeAttribute("data-sheet-motion");};
    const openNow=()=>surface.isConnected&&(surface instanceof HTMLDialogElement?surface.open:surface.getClientRects().length>0);
    function dismiss(close:()=>void,onAccepted?:()=>void){
      if(closing||!openNow()||!activeBackSurface(surface))return;
      const b=control();
      if(!b||!backControlEnabled(b))return;

      detachDrag();closing=true;surface.dataset.sheetClosing="";
      onAccepted?.();
      track.jump(painted);const velocity=releaseVelocity;releaseVelocity=0;
      // Complete the *real* sheet's remaining travel; keep the top layer
      // and backdrop until departure. No stale motion after a forced close.
      const rect=surface.getBoundingClientRect();
      const bottom=(window.visualViewport?.offsetTop??0)+(window.visualViewport?.height??innerHeight);
      const target=Math.max(surface.clientHeight, bottom-rect.top+track.get())+8;shadeDistance=target;
      track.settle(target,sheetTransitionSeconds,()=>{
        if(!closing)return;
        if(!openNow()||!activeBackSurface(surface)||b!==control()||!backControlEnabled(b)){closing=false;surface.removeAttribute("data-sheet-closing");returnToRest();return;}
        // Keep the offscreen pose for this commit, without resetting to origin.
        close();
        // Keep the final pose/inactive controls until the actual native close
        // or React unmount. Only recover a refused close after a bounded wait.
        if(openNow())refusedClose=setTimeout(()=>{if(openNow()&&closing){closing=false;surface.removeAttribute("data-sheet-closing");returnToRest();}},450);
      },"easeOut",true,Math.max(0,Math.min(1700,velocity*1000)));
    }
    dismissals.set(surface,dismiss);
    // Observe the actual top-layer open state, including reused dialogs.
    // A 7px entrance retains the original grip's immediate hit target.
    let wasOpen=false;
    const syncOpen=()=>{
      const open=surface instanceof HTMLDialogElement&&surface.open;
      if(open&&!wasOpen){
        const alpha=getComputedStyle(surface,"::backdrop").backgroundColor.match(/^rgba\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\)$/);
        shadeBase=alpha?Number(alpha[1]):.4;shadeDistance=Math.max(1,surface.clientHeight);
        entrance?.cancel();
        entrance=nativeVisual(surface,"transform",["translateY(7px)","translateY(0px)"],{duration:sheetTransitionSeconds,ease:"easeOut",onComplete:()=>{surface.style.removeProperty("transform");entrance=undefined;}});
      }else if(!open&&wasOpen)closed();
      wasOpen=open;
    };
    const observer=new MutationObserver(syncOpen);observer.observe(surface,{attributes:true,attributeFilter:["open"]});syncOpen();
    const control=()=>surface.querySelector<HTMLButtonElement>("button[data-sheet-dismiss]");
    // Quantity/amount editors preselect their input on open. The dedicated grip
    // is outside that field; it must work without requiring a tap to blur.
    function selected(fromGrip:boolean){
      const focused=document.activeElement;
      if(document.documentElement.hasAttribute("data-pos-composing"))return true;
      return hasBackTextSelection(surface)&&!(fromGrip&&(focused instanceof HTMLInputElement||focused instanceof HTMLTextAreaElement));
    }
    function begin(id:number,x:number,y:number,t:number,rawTarget:EventTarget|null) {
      if(closing)return;
      if(drag)clear();
      const target=backGestureElement(rawTarget);
      if(!handle.getClientRects().length||!target||!surface.contains(target)||!activeBackSurface(surface)||
        target.closest("dialog,[role=dialog]")!==surface||target.closest(controls)||
        selected(handle.contains(target))||(!handle.contains(target)&&!atScrollStart(target,surface)))return;
      const r=surface.getBoundingClientRect();
      if(x<r.left||x>r.right||y<r.top||y>r.bottom)return; // native backdrop retargets to dialog
      const b=control();
      if(!b||!backControlEnabled(b))return;
      const touchedButton=target.closest<HTMLButtonElement>("button");
      if(touchedButton&&(!backControlEnabled(touchedButton)||touchedButton.classList.contains("danger")||touchedButton.form&&touchedButton.type==="submit"))return;
      track.cancel();
      shadeDistance=Math.max(1,surface.clientHeight);
      drag={id,x,y,origin:track.get(),control:b,fromGrip:handle.contains(target),engaged:false,keyboardFirst:document.documentElement.hasAttribute("data-pos-keyboard-open"),motion:[{dx:0,time:t}]};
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
      recordBackMotion(g.motion,dy,event.timeStamp);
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
      track.follow(Math.max(0,Math.min(g.origin+dy,surface.clientHeight)));
    }
    function end(id:number,x:number,y:number,t:number,event:Event){
      const g=drag;detachDrag();
      if(!g||g.id!==id||!g.engaged){if(!closing)returnToRest();return;}
      if(event.cancelable)event.preventDefault();
      const dy=y-g.y,velocity=backDragVelocity(g.motion,dy,t);
      if(Math.abs(x-g.x)>.55*dy||!(dy>=Math.min(110,Math.max(66,surface.clientHeight*.25))||
        (dy>=48&&velocity>=.55))){returnToRest(velocity);return;}
      if(g.keyboardFirst){returnToRest();dismissActiveKeyboard();return;}
      if(activeBackSurface(surface)&&g.control===control()&&backControlEnabled(g.control)&&!selected(g.fromGrip)){
        track.jump(painted);releaseVelocity=velocity;

        // Invoke the existing guard now. A confirmation needs the panel at
        // rest; accepted clean dismissals continue from this exact pose.
        g.control.click();
        if(!closing&&openNow()){releaseVelocity=0;returnToRest();}
      }else returnToRest();
    }
    const ts=(e:TouchEvent)=>{const p=e.touches[0];if(e.touches.length!==1||!p){clear();return;} begin(p.identifier,p.clientX,p.clientY,e.timeStamp,e.target);if(drag)guardBackDragClick(e);};
    const tm=(e:TouchEvent)=>{const p=e.touches[0];if(e.touches.length!==1||!p){clear();return;}move(p.identifier,p.clientX,p.clientY,e);};
    const te=(e:TouchEvent)=>{const p=e.changedTouches[0];if(e.touches.length||!p){clear();return;}end(p.identifier,p.clientX,p.clientY,e.timeStamp,e);};
    // On touch devices native vertical scroll wins unless the first movement was
    // a down-pull at the top. Only the grip captures desktop mouse/pen drags.
    const pd=(e:PointerEvent)=>{if(e.pointerType==="touch"||!e.isPrimary||e.button!==0)return;begin(e.pointerId,e.clientX,e.clientY,e.timeStamp,e.target);if(drag)grip.setPointerCapture(e.pointerId);};
    const pm=(e:PointerEvent)=>{if(e.pointerType!=="touch")move(e.pointerId,e.clientX,e.clientY,e);};
    const pu=(e:PointerEvent)=>{if(e.pointerType!=="touch")end(e.pointerId,e.clientX,e.clientY,e.timeStamp,e);};
    const pc=(e:PointerEvent)=>{if(e.pointerType!=="touch")clear();};
    const block=(e:Event)=>{if(closing){e.preventDefault();e.stopImmediatePropagation();}};
    const click=(e:MouseEvent)=>{if(closing){e.preventDefault();e.stopImmediatePropagation();}};
    const controller=new AbortController(),signal=controller.signal;
    surface.addEventListener("touchstart",ts,{passive:true,signal});
    surface.addEventListener("touchmove",tm,{passive:false,signal});
    surface.addEventListener("touchend",te,{passive:false,signal});
    surface.addEventListener("touchcancel",clear,{signal});
    surface.addEventListener("close",closed,{signal});
    surface.addEventListener("click",click,{capture:true,signal});
    for(const type of ["keydown","submit","input","change","cancel"])surface.addEventListener(type,block,{capture:true,signal});
    grip.addEventListener("pointerdown",pd,{signal});grip.addEventListener("pointermove",pm,{signal});
    grip.addEventListener("pointerup",pu,{signal});grip.addEventListener("pointercancel",pc,{signal});
    grip.addEventListener("lostpointercapture",pc,{signal});
    return()=>{dismissals.delete(surface);observer.disconnect();controller.abort();closed();track.destroy();surface.style.removeProperty("--sheet-offset");};
  },[]);
  return <div ref={ref} className="pos-sheet-grip" aria-hidden="true"><span/></div>;
}
