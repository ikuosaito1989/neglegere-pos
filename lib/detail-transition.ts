import { flushSync } from "react-dom";
import {captureDetailScroll} from "./scroll";

type Direction = "forward" | "back";
const duration=260;
const easing="cubic-bezier(.22,.76,.23,1)";
let suppressed=0;
let active:{apply:()=>void;transition:ViewTransition}|undefined;
let cancelPreparation=()=>{};
export function setNavigationCancellation(handler:()=>void){cancelPreparation=handler;}
export function cancelPendingNavigation(){cancelPreparation();}

function reduced(){
  return document.hidden || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
function clearDetail(root:HTMLElement){
  root.removeAttribute("data-pos-detail-slide");
  root.removeAttribute("data-pos-detail-ready");
}
function interruptDetail(root:HTMLElement){
  const prior=active;
  if(!prior)return;
  active=undefined;
  prior.apply();
  prior.transition.skipTransition();
  clearDetail(root);
}

/** A completed interactive swipe already moved the outgoing screen. */
export function withoutDetailTransition(action:()=>void){
  suppressed++;
  try { action(); } finally { suppressed--; }
}

/** Presentation only: never put persistence, camera permission, or network
 * requests inside the callback. The callback is guaranteed to run once. */
export async function detailTransition(direction:Direction,update:()=>void,options:{scroll?:boolean;backSteps?:number;capturedScroll?:ReturnType<typeof captureDetailScroll>}={}){
  if(typeof document==="undefined"){update();return;}
  if(direction==="back")cancelPendingNavigation();
  const root=document.documentElement;
  interruptDetail(root);
  const scroll=options.scroll===false?undefined:options.capturedScroll??captureDetailScroll(direction,options.backSteps);
  const commit=()=>scroll?scroll(()=>flushSync(update)):flushSync(update);
  if(suppressed||reduced()||document.body.hasAttribute("data-swiping")||
    document.querySelector(".scanner.active")||!document.querySelector("body > main")||
    typeof document.startViewTransition!=="function"){
    // A single arriving-pane animation on old WebViews exposes blank space
    // on back and cannot reproduce a complete, opaque outgoing screen.
    // Prefer a correct immediate navigation if viewport snapshots are absent.
    clearDetail(root);
    if(scroll)commit();else update();return;
  }
  let applied=false;
  const apply=()=>{if(!applied){applied=true;commit();root.setAttribute("data-pos-detail-ready","");}};
  root.removeAttribute("data-pos-detail-ready");
  root.dataset.posDetailSlide=direction;
  let transition:ViewTransition;
  try { transition=document.startViewTransition(apply); }
  catch { try{apply();}finally{clearDetail(root);}return; }
  const entry={apply,transition};active=entry;
  let interacted=false;
  const cancel=()=>{if(active===entry&&applied){interacted=true;transition.skipTransition();}};
  window.addEventListener("pointerdown",cancel,{capture:true,passive:true});
  window.addEventListener("touchstart",cancel,{capture:true,passive:true});
  window.addEventListener("wheel",cancel,{capture:true,passive:true});
  void transition.ready.catch(()=>undefined);
  void transition.finished.catch(()=>undefined).finally(()=>{
    window.removeEventListener("pointerdown",cancel,true);
    window.removeEventListener("touchstart",cancel,true);
    window.removeEventListener("wheel",cancel,true);
    if(active===entry){active=undefined;clearDetail(root);if(!interacted)scroll?.after();}
  });
  await transition.updateCallbackDone;
}

const dialogAnimations=new WeakMap<HTMLDialogElement,()=>void>();
/** Full-page dialogs slide one opaque surface. Confirmation/input sheets
 * and native browser history keep their original behavior. */
export function slideDetailDialog(node: HTMLDialogElement, direction: Direction, done?: () => void) {
  const currentTransform=direction==="back"?getComputedStyle(node).transform:undefined;
  dialogAnimations.get(node)?.();
  if (reduced() || typeof node.animate !== "function") { done?.(); return; }
  const frames = direction === "forward"
    ? [{transform:"translate3d(100%,0,0)",opacity:1},{transform:"translate3d(0,0,0)",opacity:1}]
    : [{transform:currentTransform&&currentTransform!=="none"?currentTransform:"translate3d(0,0,0)",opacity:1},{transform:"translate3d(100%,0,0)",opacity:1}];
  let complete=false;
  let timer:number|undefined;
  let animation:Animation|undefined;
  function cancel(){
    if(complete)return;
    complete=true;
    clearTimeout(timer);
    dialogAnimations.delete(node);
    animation?.cancel();
  }
  function finish(){
    if(complete)return;
    // Restore the normal layout after entry, and retain the exit position
    // until the close callback runs. A stale animation cannot close a new dialog.
    complete=true;
    clearTimeout(timer);
    dialogAnimations.delete(node);
    if(node.isConnected&&node.open)done?.();
    if(direction==="forward")animation?.cancel();
  }
  try {
    animation=node.animate(frames,{duration,easing,fill:"both"});
    dialogAnimations.set(node,cancel);
    timer=window.setTimeout(finish,duration+40);
    void animation.finished.then(finish,finish);
    return animation;
  }catch{finish();}
}
