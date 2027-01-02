import { flushSync } from "react-dom";
import {captureDetailScroll} from "./scroll";
import {cancelBackDragPresentation,clearBackRelease,takeBackRelease} from "./back-drag-presentation";

type Direction = "forward" | "back";
type DetailUpdate=()=>void|false;
const duration=260;
const easing="cubic-bezier(.22,.76,.23,1)";
let active:{apply:()=>void;discard:()=>void;transition:ViewTransition}|undefined;
let cancelPreparation=()=>{};
export function setNavigationCancellation(handler:()=>void){cancelPreparation=handler;}
export function cancelPendingNavigation(){cancelPreparation();}

function reduced(){
  return document.hidden || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
function clearDetail(root:HTMLElement){
  root.removeAttribute("data-pos-detail-slide");
  root.removeAttribute("data-pos-detail-ready");
  root.style.removeProperty("--pos-back-from");root.style.removeProperty("--pos-back-new-from");root.style.removeProperty("--pos-detail-duration");
}
function interruptDetail(root:HTMLElement,apply=true){
  const prior=active;
  if(!prior)return;
  active=undefined;
  if(apply)prior.apply();else prior.discard();
  prior.transition.skipTransition();
  clearDetail(root);
}
/** Another tab/store/session must never keep an obsolete viewport snapshot. */
export function cancelDetailPresentation(){
  if(typeof document!=="undefined"){cancelBackDragPresentation();clearBackRelease();interruptDetail(document.documentElement,false);}
}
if(typeof window!=="undefined"){
  window.addEventListener("pagehide",()=>interruptDetail(document.documentElement));
  document.addEventListener("visibilitychange",()=>{if(document.hidden)interruptDetail(document.documentElement);});
  window.addEventListener("storage",event=>{
    if(event.key==="pos.remote"||event.key==="pos.session"||event.key?.startsWith("pos.sharedScopeBlocked:")||event.key?.startsWith("pos.sharedConfirmedRole:")||event.key==="neglegere-pos:registry"||event.key?.startsWith("neglegere-pos:active"))cancelDetailPresentation();
  });
}

/** Presentation only: never put persistence, camera permission, or network
 * requests inside the callback. The callback is guaranteed to run once. */
export async function detailTransition(direction:Direction,update:DetailUpdate,options:{scroll?:boolean;backSteps?:number;capturedScroll?:ReturnType<typeof captureDetailScroll>;immediate?:boolean}={}){
  if(typeof document==="undefined"){update();return;}
  if(direction==="back")cancelPendingNavigation();
  const root=document.documentElement;
  const gesture=direction==="back"?takeBackRelease():undefined;
  interruptDetail(root);
  const scroll=options.scroll===false?undefined:options.capturedScroll??captureDetailScroll(direction,options.backSteps);
  const commit=()=>scroll?scroll(()=>flushSync(update)):flushSync(update);
  // A visible save/read overlay is already the transition surface. Capturing
  // it as part of an outgoing snapshot keeps stale progress on screen after
  // the operation is complete, while capturing just after hiding it exposes
  // an intermediate old page. Commit the next screen immediately instead.
  const overlay=Array.from(document.querySelectorAll(".loading-overlay[data-loading],.navigation-preparation-overlay")).some(node=>node.getClientRects().length>0);
  if(gesture||options.immediate||overlay||reduced()||
    document.querySelector(".scanner.active")||!document.querySelector("body > main")||
    typeof document.startViewTransition!=="function"){
    // A single arriving-pane animation on old WebViews exposes blank space
    // on back and cannot reproduce a complete, opaque outgoing screen.
    // Prefer a correct immediate navigation if viewport snapshots are absent.
    clearDetail(root);
    // Gesture already moved the real surface. Starting a second asynchronous
    // viewport snapshot after restoring that surface can expose the old
    // frame at x=0 or a blank named snapshot before the destination paints.
    // Publish the ready destination synchronously in the same release task.
    if(gesture||scroll||options.immediate||overlay)commit();else update();return;
  }
  let applied=false;
  const discard=()=>{applied=true;};
  const apply=()=>{if(!applied){applied=true;commit();root.setAttribute("data-pos-detail-ready","");}};
  root.removeAttribute("data-pos-detail-ready");
  root.dataset.posDetailSlide=direction;
  let transition:ViewTransition;
  try { transition=document.startViewTransition(apply); }
  catch { try{apply();}finally{clearDetail(root);}return; }
  const entry={apply,discard,transition};active=entry;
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
  const gesture=direction==="back"?takeBackRelease(node):undefined;
  const currentTransform=gesture?"translate3d("+gesture.offset+"px,0,0)":direction==="back"?getComputedStyle(node).transform:undefined;
  dialogAnimations.get(node)?.();
  const swipeExit=direction==="back"&&!!gesture;
  const clearShade=()=>{node.removeAttribute("data-back-exit");node.style.removeProperty("--back-scrim");node.style.removeProperty("--back-scrim-duration");};
  clearShade();
  if(swipeExit){
    node.setAttribute("data-back-exit","");
    node.style.setProperty("--back-scrim",String(gesture.dim));
    node.addEventListener("close",clearShade,{once:true});
  }
  if (reduced() || typeof node.animate !== "function") { clearShade();done?.(); return; }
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
    clearShade();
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
    const runDuration=gesture?Math.max(110,Math.min(220,220*(1-gesture.offset/gesture.width))):duration;
    if(swipeExit){
      // Establish the released alpha before transitioning it to zero, while
      // the only actual foreground leaves and the single real page remains.
      void getComputedStyle(node,"::backdrop").backgroundColor;
      node.style.setProperty("--back-scrim-duration",runDuration+"ms");
      node.style.setProperty("--back-scrim","0");
    }
    animation=node.animate(frames,{duration:runDuration,easing,fill:"both"});
    dialogAnimations.set(node,cancel);
    timer=window.setTimeout(finish,runDuration+40);
    void animation.finished.then(finish,finish);
    return animation;
  }catch{finish();}
}
