import { native } from "./platform";

type StartOptions = {allowLinks?:boolean;physicalTarget?:boolean};
export function topOpenDialog(){
  return Array.from(document.querySelectorAll<HTMLDialogElement>("dialog[open]")).findLast(d=>d.getClientRects().length>0);
}
export function activeBackSurface(surface:HTMLElement){
  if(!surface.isConnected||!surface.getClientRects().length||surface.closest("[inert]"))return false;
  const dialog=topOpenDialog();
  return !dialog||dialog===surface||dialog.contains(surface);
}
export function findBackControl(surface:HTMLElement, selector="button[data-back]"){
  const top=topOpenDialog();
  const visible=(b:HTMLElement)=>b.getClientRects().length>0&&getComputedStyle(b).visibility!=="hidden"&&(!top||top.contains(b));
  return Array.from(surface.querySelectorAll<HTMLElement>('[data-search-focus] button[aria-label="検索を閉じる"]')).findLast(visible)
    ??Array.from(surface.querySelectorAll<HTMLElement>(selector)).findLast(visible);
}
export function backControlEnabled(control:HTMLElement){
  return control.isConnected&&!control.matches(":disabled,[aria-disabled=true]")&&!control.closest("[inert]");
}
export function canStartBackGesture(surface:HTMLElement,target:Element,clientX:number,clientY:number,options:StartOptions={}){
  if(!activeBackSurface(surface)||!surface.contains(target)||window.getSelection()?.toString())return false;
  const hit=options.physicalTarget?document.elementFromPoint(clientX,clientY):target;
  if(!hit||!surface.contains(hit)||hit.closest("[inert]"))return false;
  const dialog=hit.closest("dialog[open]");
  if(dialog&&dialog!==surface&&!dialog.contains(surface))return false;
  const box=surface.getBoundingClientRect();
  const installed=document.documentElement.hasAttribute("data-ios-standalone");
  // Browser/OS owns its physical left edge. Everywhere else on the actual
  // application surface may begin a return, including the right half.
  if(clientX<box.left||clientX>box.right||clientY<box.top||clientY>box.bottom||(!native&&!installed&&clientX<32))return false;
  if(hit.closest("input,textarea,select,label,summary,[contenteditable],[role=slider],[role=checkbox],[role=radio],[role=switch],canvas,video,.product-swipe-row,.print-zoom-stage,.first-guide-art,.generic-drag,.print-picker-copy,.cart-quantity-stepper,.scanner.active .target,.scanFoot,.payment-completion-action,.checkout-sticky-cart,[data-back-swipe-ignore],[data-sheet-panel]"))return false;
  if(!options.allowLinks&&hit.closest("a"))return false;
  const button=hit.closest<HTMLButtonElement>("button");
  // Regular navigation buttons can act as a swipe origin without activating.
  // A submit/disabled/dangerous control keeps its own explicit operation.
  if(button&&(button.disabled||button.getAttribute("aria-disabled")==="true"||button.classList.contains("danger")||(button.form&&button.type==="submit")))return false;
  // A horizontal table/carousel owns its own gesture even in the left zone.
  for(let node:Element|null=hit;node&&node!==surface;node=node.parentElement){
    if(node.scrollWidth>node.clientWidth+2&&/auto|scroll/.test(getComputedStyle(node).overflowX))return false;
  }
  return true;
}
export function backDirection(dx:number,dy:number):"pending"|"reject"|"right"{
  if(Math.max(Math.abs(dx),Math.abs(dy))<8)return "pending";
  return dx>0&&Math.abs(dy)<=dx*.55?"right":"reject";
}
export function completedBackGesture(dx:number,dy:number,elapsed:number,width:number,startX=0){
  const fast=dx>=48&&dx>=elapsed*.45;
  // A start on the right has less physical room; do not demand a distance
  // larger than is usable. Still require a deliberate 48px motion.
  const deliberate=Math.max(48,Math.min(120,width*.3,(width-startX)*.7));
  return(fast||dx>=deliberate)&&Math.abs(dy)<=dx*.45;
}

/** Some WebViews synthesize a click even after a committed touch gesture.
 * Block just that compatibility click, not the guarded programmatic Back,
 * keyboard activation, or the user's *next* actual touch/pointer. */
let dismissCompatibilityClick:(()=>void)|undefined;
export function consumeBackGesture(event:TouchEvent){
  if(event.cancelable)event.preventDefault();
  event.stopPropagation();
  suppressCompatibilityClick();
}
export function suppressCompatibilityClick(){
  dismissCompatibilityClick?.();
  const stop=()=>{
    document.removeEventListener("click",click,true);
    window.removeEventListener("pointerdown",stop,true);
    window.removeEventListener("touchstart",stop,true);
    clearTimeout(timer);
    if(dismissCompatibilityClick===stop)dismissCompatibilityClick=undefined;
  };
  const click=(e:MouseEvent)=>{
    if(e.detail===0)return;
    e.preventDefault();e.stopImmediatePropagation();stop();
  };
  const timer=window.setTimeout(stop,350);
  dismissCompatibilityClick=stop;
  document.addEventListener("click",click,true);
  window.addEventListener("pointerdown",stop,{capture:true,passive:true});
  window.addEventListener("touchstart",stop,{capture:true,passive:true});
}

// Independent of return-direction acceptance. An ordinary button or blank
// part of the screen must not become a tap when a short/diagonal drag was
// rejected as Back by the navigation state machine. Keep touchmove passive
// so native vertical scrolling remains entirely browser-owned.
const guardedStarts=new WeakSet<TouchEvent>();
export function guardBackDragClick(event:TouchEvent){
  if(guardedStarts.has(event)||event.touches.length!==1)return;
  guardedStarts.add(event);
  const touch=event.touches[0];let dragged=false;
  const moved=(t:Touch)=>Math.max(Math.abs(t.clientX-touch.clientX),Math.abs(t.clientY-touch.clientY))>=8;
  const stop=()=>{
    document.removeEventListener("touchmove",move,true);
    document.removeEventListener("touchend",end,true);
    document.removeEventListener("touchcancel",stop,true);
    document.removeEventListener("touchstart",stop,true);
    window.removeEventListener("blur",stop);
  };
  const move=(e:TouchEvent)=>{const t=e.touches[0];if(e.touches.length!==1||t.identifier!==touch.identifier){stop();return;}dragged||=moved(t);};
  const end=(e:TouchEvent)=>{
    const t=e.changedTouches[0];stop();
    if(t?.identifier!==touch.identifier||e.touches.length||(!dragged&&!moved(t)))return;
    if(e.cancelable)e.preventDefault();
    suppressCompatibilityClick();
  };
  document.addEventListener("touchmove",move,{capture:true,passive:true});
  document.addEventListener("touchend",end,{capture:true,passive:false});
  document.addEventListener("touchcancel",stop,true);
  document.addEventListener("touchstart",stop,{capture:true,passive:true});
  window.addEventListener("blur",stop);
}
