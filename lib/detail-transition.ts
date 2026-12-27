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
  const apply=()=>{if(!applied){applied=true;flushSync(update);root.setAttribute("data-pos-detail-ready","");}};
  const root=document.documentElement;
  root.removeAttribute("data-pos-detail-ready");
  root.dataset.posDetailSlide=direction;
  if(typeof document.startViewTransition==="function"){
    let transition:ViewTransition;
    try { transition=document.startViewTransition(apply); }
    catch { apply();root.removeAttribute("data-pos-detail-slide");root.removeAttribute("data-pos-detail-ready");return; }
    const entry={apply,transition};active=entry;
    const cancel=()=>{if(active===entry&&applied)transition.skipTransition();};
    window.addEventListener("pointerdown",cancel,{capture:true,passive:true});
    window.addEventListener("touchstart",cancel,{capture:true,passive:true});
    void transition.ready.catch(()=>undefined);
    void transition.finished.catch(()=>undefined).finally(()=>{
      window.removeEventListener("pointerdown",cancel,true);
      window.removeEventListener("touchstart",cancel,true);
      if(active===entry){active=undefined;root.removeAttribute("data-pos-detail-slide");root.removeAttribute("data-pos-detail-ready");}
    });
    await transition.updateCallbackDone;
    return;
  }
  // Older WebViews: keep navigation and state fully functional and animate
  // the arriving pane only. No duplicated DOM, hidden focus or snapshots.
  apply();
  try{
    const animation=pane.animate([{transform:direction==="forward"?"translateX(100%)":"translateX(-25%)"},{transform:"translateX(0)"}],{duration,easing});
    void animation.finished.catch(()=>undefined).finally(()=>{if(!active){root.removeAttribute("data-pos-detail-slide");root.removeAttribute("data-pos-detail-ready");}});
  }catch{root.removeAttribute("data-pos-detail-slide");root.removeAttribute("data-pos-detail-ready");}
}

/** Full-page dialogs remain genuine dialogs; do not animate confirmation
 * sheets or native browser history a second time. */
export function slideDetailDialog(node: HTMLDialogElement, direction: Direction, done?: () => void) {
  if (reduced() || typeof node.animate !== "function") { done?.(); return; }
  const frames = direction === "forward" ? [{transform:"translateX(100%)"},{transform:"translateX(0)"}] : [{transform:"translateX(0)"},{transform:"translateX(100%)"}];
  let complete = false;
  let timer: number | undefined;
  function finish() {
    if (complete) return;
    complete = true;
    clearTimeout(timer);
    if (node.isConnected && node.open) done?.();
  }
  try {
    for (const old of node.getAnimations()) old.cancel();
    const animation = node.animate(frames, {duration,easing,fill:direction === "back" ? "forwards" : "none"});
    // An interrupted or suspended animation must never trap a modal in place.
    timer = window.setTimeout(finish, duration + 40);
    void animation.finished.then(finish, finish);
    return animation;
  } catch { finish(); }
}
