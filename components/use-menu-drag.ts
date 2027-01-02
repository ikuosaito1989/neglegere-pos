import { createMotionTrack } from "../lib/pos-motion";
import { useCallback, useLayoutEffect, useRef, type PointerEvent, type MouseEvent } from "react";

export const menuDragStart="pos-menu-drag-start";
export const menuDragEnd="pos-menu-drag-end";
export type MenuDragEndDetail={index?:number};
const slop=12;
type Drag={id:number;x:number;y:number;moved:boolean;rejected:boolean;tapEligible:boolean;button:HTMLButtonElement|null;bar:HTMLDivElement};

export function useMenuDrag() {
  const drag = useRef<Drag|null>(null);
  const suppressUntil = useRef(0);
  const track=useRef<ReturnType<typeof createMotionTrack>|null>(null);
  const reset=useCallback((start:Drag,index?:number)=>{
    if(drag.current!==start)return;
    drag.current=null;
    const bar=start.bar;
    if(start.moved)bar.dispatchEvent(new CustomEvent<MenuDragEndDetail>(menuDragEnd,{detail:{index}}));
    if(start.moved||start.rejected||!start.tapEligible)suppressUntil.current=performance.now()+350;
    track.current?.destroy();track.current=null;
    delete bar.dataset.dragging;
    bar.style.removeProperty("--drag-x");
    if(bar.hasPointerCapture(start.id))try{bar.releasePointerCapture(start.id);}catch{}
  },[]);
  useLayoutEffect(()=>{
    const cancel=()=>{if(drag.current)reset(drag.current);};
    const visibility=()=>{if(document.hidden)cancel();};
    window.addEventListener("blur",cancel);window.addEventListener("pagehide",cancel);document.addEventListener("visibilitychange",visibility);
    return()=>{window.removeEventListener("blur",cancel);window.removeEventListener("pagehide",cancel);document.removeEventListener("visibilitychange",visibility);cancel();track.current?.destroy();track.current=null;};
  },[reset]);
  function move(event: PointerEvent<HTMLDivElement>) {
    const start = drag.current;
    if (!start || start.id !== event.pointerId) return;
    const bar = event.currentTarget;
    const dx=Math.abs(event.clientX-start.x),dy=Math.abs(event.clientY-start.y);
    if(dy>=slop)start.tapEligible=false;
    if(!start.moved&&dy>=slop&&dy>dx*.75)start.rejected=true;
    if(start.rejected)return;
    const starting=!start.moved;
    if (starting) {
      if(dx<slop||dy>dx*.68)return;
      // A final position can arrive only on pointerup in WebView. There is
      // no longer an active pointer to capture then.
      if(event.type!=="pointerup")try{bar.setPointerCapture(start.id);}catch{}
      start.moved = true;
      bar.dataset.dragging = "";
      suppressUntil.current = Infinity;
    }
    const rect = bar.getBoundingClientRect();
    const count = bar.querySelectorAll(":scope > button").length;
    const css=getComputedStyle(bar);
    const left=Number.parseFloat(css.paddingLeft),right=Number.parseFloat(css.paddingRight);
    const width=bar.clientWidth-left-right;
    if(!count||!width)return;
    const position = Math.max(0,Math.min(count-1,((event.clientX-rect.left-bar.clientLeft-left)*count)/width-.5));
    if(!track.current)track.current=createMotionTrack(position,value=>bar.style.setProperty("--drag-x",value*100+"%"));
    track.current.jump(position);
    if(starting)bar.dispatchEvent(new Event(menuDragStart));
    return Math.round(position);
  }
  function cancelled(event:PointerEvent<HTMLDivElement>){const start=drag.current;if(start?.id===event.pointerId)reset(start);}
  return {
    onPointerDown(event: PointerEvent<HTMLDivElement>) {
      if(!event.isPrimary){if(drag.current){drag.current.tapEligible=false;drag.current.rejected=true;}return;}
      if(event.button!==0)return;
      if(drag.current)reset(drag.current);
      suppressUntil.current = 0;
      const target=event.target instanceof Element?event.target.closest<HTMLButtonElement>("button"):null;
      const button=target?.parentElement===event.currentTarget&&!target.disabled?target:null;
      drag.current = {id:event.pointerId,x:event.clientX,y:event.clientY,moved:false,rejected:false,tapEligible:true,button,bar:event.currentTarget};
    },
    onPointerMove: move,
    onPointerUp(event: PointerEvent<HTMLDivElement>) {
      const start=drag.current;
      if(!start||start.id!==event.pointerId)return;
      const index = move(event);
      const candidate=index===undefined?undefined:event.currentTarget.querySelectorAll<HTMLButtonElement>(":scope > button")[index];
      const destination=candidate&&!candidate.disabled?candidate:undefined;
      const hit=document.elementFromPoint(event.clientX,event.clientY)?.closest("button");
      const touchTap=!start.moved&&start.tapEligible&&!start.rejected&&event.pointerType!=="mouse"&&
        start.button&&hit===start.button&&!start.button.disabled&&Math.abs(event.clientX-start.x)<slop;
      if(event.pointerType!=="mouse"&&!touchTap&&!start.moved)start.tapEligible=false;
      reset(start,destination?index:undefined);
      // Both drag and tap activate exactly the real button's existing
      // authorization/unsaved/settings callback, never a parallel route.
      if(destination){destination.click();return;}
      if(touchTap){suppressUntil.current=performance.now()+350;start.button!.click();}
    },
    onLostPointerCapture(event: PointerEvent<HTMLDivElement>) {
      if (event.target === event.currentTarget) cancelled(event);
    },
    onPointerCancel: cancelled,
    onClickCapture(event: MouseEvent<HTMLDivElement>) {
      if(event.detail&&suppressUntil.current>performance.now()){
        event.preventDefault();event.stopPropagation();suppressUntil.current=0;
      }
    },
  };
}
