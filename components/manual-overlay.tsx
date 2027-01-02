"use client";
import { useLayoutEffect, useRef } from "react";
import { Manual } from "../app/manual/manual";
import "../app/manual/manual.css";
import {findBackControl} from "../lib/back-gesture";
import { slideDetailDialog } from "../lib/detail-transition";

export default function ManualOverlay({open, close}: {open:boolean;close:()=>void}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const closing = useRef(false);
  const desiredOpen = useRef(open);
  const saved = useRef<{focus:HTMLElement|null;scroll:number;pane:HTMLElement|null;paneScroll:number;restoration:ScrollRestoration}|null>(null);
  useLayoutEffect(()=>{
    desiredOpen.current = open;
    const node = dialog.current;
    if (!node) return;
    if (open) {
      if (!node.open) {
        const pane=document.querySelector<HTMLElement>("body > main");
        saved.current={focus:document.activeElement instanceof HTMLElement?document.activeElement:null,
          scroll:window.scrollY,pane,paneScroll:pane?.scrollTop??0,restoration:history.scrollRestoration};
        history.scrollRestoration="manual";
        node.showModal();
        slideDetailDialog(node,"forward");
      } else if (closing.current) slideDetailDialog(node,"forward");
      closing.current=false;
    } else if (node.open && !closing.current) {
      closing.current=true;
      if(document.activeElement instanceof HTMLElement) document.activeElement.blur();
      slideDetailDialog(node,"back",()=>{
        if(desiredOpen.current||!node.isConnected)return;
        node.close();
        for(const animation of node.getAnimations()) animation.cancel();
        closing.current=false;
        const prior=saved.current;saved.current=null;
        if(prior){
          prior.focus?.focus({preventScroll:true});
          const restore=()=>{
            if(desiredOpen.current)return;
            window.scrollTo({top:prior.scroll,behavior:"instant"});
            if(prior.pane?.isConnected)prior.pane.scrollTop=prior.paneScroll;
          };
          restore();
          // Browser history restores its viewport after popstate handlers.
          // Restore the mounted settings viewport after that step as well.
          requestAnimationFrame(()=>{restore();history.scrollRestoration=prior.restoration;});
        }
      });
    }
  },[open]);
  return <dialog className="pos-manual-dialog" aria-label="操作マニュアル" ref={dialog}
    onCancel={event=>{if(event.target!==event.currentTarget)return;event.preventDefault();if(dialog.current)findBackControl(dialog.current,'.guide-toolbar > a[aria-label="戻る"]')?.click();}}>
    <Manual embedded={true} active={open} onExit={close} />
  </dialog>;
}
