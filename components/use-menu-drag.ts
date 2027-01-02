import { createMotionTrack } from "../lib/pos-motion";
import { useLayoutEffect, useRef, type PointerEvent, type MouseEvent } from "react";

export const menuDragStart="pos-menu-drag-start";
export const menuDragEnd="pos-menu-drag-end";

export function useMenuDrag(visit: (index: number) => void) {
  const drag = useRef<{ id: number; x: number; y:number; moved: boolean; rejected:boolean; tapEligible:boolean; button:HTMLButtonElement|null } | null>(null);
  const suppressUntil = useRef(0);
  const track=useRef<ReturnType<typeof createMotionTrack>|null>(null);
  useLayoutEffect(()=>()=>{track.current?.destroy();track.current=null;},[]);
  function move(event: PointerEvent<HTMLDivElement>) {
    const start = drag.current;
    if (!start || start.id !== event.pointerId) return;
    const bar = event.currentTarget;
    const dx=Math.abs(event.clientX-start.x),dy=Math.abs(event.clientY-start.y);
    if(dy>=8)start.tapEligible=false;
    if(!start.moved&&dy>=8&&dy>dx)start.rejected=true;
    if(start.rejected)return;
    const starting=!start.moved;
    if (starting) {
      if (Math.abs(event.clientX - start.x) < 6) return;
      bar.setPointerCapture(start.id);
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
  function reset(event: PointerEvent<HTMLDivElement>) {
    if (drag.current?.id !== event.pointerId) return;
    if(drag.current.moved)event.currentTarget.dispatchEvent(new Event(menuDragEnd));
    if(drag.current.moved||drag.current.rejected||!drag.current.tapEligible)suppressUntil.current=performance.now()+350;
    track.current?.destroy();track.current=null;
    delete event.currentTarget.dataset.dragging;
    event.currentTarget.style.removeProperty("--drag-x");
    drag.current = null;
  }
  return {
    onPointerDown(event: PointerEvent<HTMLDivElement>) {
      if(!event.isPrimary){if(drag.current){drag.current.tapEligible=false;drag.current.rejected=true;}return;}
      if(event.button!==0)return;
      suppressUntil.current = 0;
      const target=event.target instanceof Element?event.target.closest<HTMLButtonElement>("button"):null;
      const button=target?.parentElement===event.currentTarget&&!target.disabled?target:null;
      drag.current = {id:event.pointerId,x:event.clientX,y:event.clientY,moved:false,rejected:false,tapEligible:true,button};
    },
    onPointerMove: move,
    onPointerUp(event: PointerEvent<HTMLDivElement>) {
      const start=drag.current;
      const index = move(event);
      const hit=document.elementFromPoint(event.clientX,event.clientY)?.closest("button");
      const touchTap=start?.id===event.pointerId&&!start.moved&&start.tapEligible&&event.pointerType!=="mouse"&&
        start.button&&hit===start.button&&!start.button.disabled&&Math.abs(event.clientX-start.x)<6;
      reset(event);
      if(index!==undefined){visit(index);return;}
      if(touchTap){
        // Chromium/WebView can omit the compatibility click for the next
        // legitimate tap following a drag. Complete a short primary touch
        // through the real button's existing click/authorization handler.
        // Suppress its possible later compatibility click only; a new
        // pointerdown, keyboard or AT activation remains independent.
        suppressUntil.current=performance.now()+350;
        start.button!.click();
      }
    },
    onLostPointerCapture(event: PointerEvent<HTMLDivElement>) {
      if (event.target === event.currentTarget) reset(event);
    },
    onPointerCancel: reset,
    onClickCapture(event: MouseEvent<HTMLDivElement>) {
      if(event.detail&&suppressUntil.current>performance.now()){
        event.preventDefault();event.stopPropagation();suppressUntil.current=0;
      }
    },
  };
}
