import { flushSync } from "react-dom";

type Direction = "forward" | "back";
const duration=260;
const easing="cubic-bezier(.22,.76,.23,1)";
let suppressed=0;
let active:{apply:()=>void;transition:ViewTransition}|undefined;

function reduced(){
  return document.hidden || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** A completed interactive swipe already moved the outgoing screen. */
export function withoutDetailTransition(action:()=>void){
  suppressed++;
  try { action(); } finally { suppressed--; }
}

/** Presentation only: never put persistence, camera permission, or network
 * requests inside the callback. The callback is guaranteed to run once. */
export async function detailTransition(direction:Direction,update:()=>void){
  if(typeof document==="undefined"||suppressed||reduced()||document.body.hasAttribute("data-swiping")||document.querySelector(".scanner.active")){
    update();return;
  }
  const pane=document.querySelector<HTMLElement>("body > main");
  if(!pane){update();return;}
  if(active){active.apply();active.transition.skipTransition();active=undefined;}
  let applied=false;
  const apply=()=>{if(!applied){applied=true;flushSync(update);}};
  const root=document.documentElement;
  root.dataset.posDetailSlide=direction;
  if(typeof document.startViewTransition==="function"){
    let transition:ViewTransition;
    try { transition=document.startViewTransition(apply); }
    catch { apply();root.removeAttribute("data-pos-detail-slide");return; }
    const entry={apply,transition};active=entry;
    void transition.ready.catch(()=>undefined);
    void transition.finished.catch(()=>undefined).finally(()=>{
      if(active===entry){active=undefined;root.removeAttribute("data-pos-detail-slide");}
    });
    await transition.updateCallbackDone;
    return;
  }
  // Older WebViews: keep navigation and state fully functional and animate
  // the arriving pane only. No duplicated DOM, hidden focus or snapshots.
  apply();
  try{
    const animation=pane.animate([{transform:direction==="forward"?"translateX(100%)":"translateX(-25%)"},{transform:"translateX(0)"}],{duration,easing});
    void animation.finished.catch(()=>undefined).finally(()=>{if(!active)root.removeAttribute("data-pos-detail-slide");});
  }catch{root.removeAttribute("data-pos-detail-slide");}
}

/** Full-page dialogs remain genuine dialogs; do not animate confirmation
 * sheets or native browser history a second time. */
export function slideDetailDialog(node:HTMLDialogElement,direction:Direction,done?:()=>void){
  if(reduced()||typeof node.animate!=="function"){done?.();return;}
  const frames=direction==="forward"?[{transform:"translateX(100%)"},{transform:"translateX(0)"}]:[{transform:"translateX(0)"},{transform:"translateX(100%)"}];
  try {
    for(const old of node.getAnimations())old.cancel();
    const animation=node.animate(frames,{duration,easing,fill:direction==="back"?"forwards":"none"});
    void animation.finished.then(()=>{done?.();},()=>undefined);
    return animation;
  }catch{done?.();}
}
