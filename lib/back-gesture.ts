import { native } from "./platform";

type StartOptions = {allowLinks?:boolean;physicalTarget?:boolean};
type BackInput=HTMLInputElement|HTMLTextAreaElement;
// A text control may start a deliberate horizontal return, but not while
// composing, selecting text, or using a native picker/slider/stepper.
export function backGestureInput(target:Element):BackInput|undefined {
  const el=target.closest("input,textarea");
  if(el instanceof HTMLTextAreaElement&&!el.disabled&&!el.readOnly)return el;
  if(el instanceof HTMLInputElement&&!el.disabled&&!el.readOnly&&/^(text|search|tel|url|email|password)$/.test(el.type))return el;
}
export function backInputProtected(input:BackInput|undefined) {
  if(document.documentElement.hasAttribute("data-pos-composing"))return true;
  return !!input&&(!input.isConnected||input.disabled||input.readOnly||
    (document.activeElement===input&&input.selectionStart!==null&&input.selectionEnd!==input.selectionStart));
}
export function backInputMoveAllowed(input:BackInput|undefined){
  // A collapsed caret remains a normal text field even after a pause. A
  // real selection/composition (not elapsed time) owns its native gesture.
  return !backInputProtected(input);
}

// WebKit can deliver the text node itself as a touch origin. Resolve it to
// its real parent, never to an unrelated element inferred from coordinates.
export function backGestureElement(target:EventTarget|null){
  return target instanceof Element?target:target instanceof Node&&target.nodeType===Node.TEXT_NODE?target.parentElement:null;
}
export function hasBackTextSelection(surface:HTMLElement){
  const selected=window.getSelection();
  return !!selected&&!selected.isCollapsed&&!!selected.toString()&&[selected.anchorNode,selected.focusNode].some(node=>node&&surface.contains(node));
}
export function topOpenDialog(){
  return Array.from(document.querySelectorAll<HTMLDialogElement>("dialog[open]")).findLast(d=>d.getClientRects().length>0);
}
export function activeBackSurface(surface:HTMLElement){
  if(!surface.isConnected||!surface.getClientRects().length||surface.closest("[inert]"))return false;
  const dialog=topOpenDialog();
  return !dialog||dialog===surface||dialog.contains(surface);
}
export function findBackControl(surface:HTMLElement){
  const top=topOpenDialog();
  const visible=(b:HTMLElement)=>b.getClientRects().length>0&&!b.closest("[inert]")&&getComputedStyle(b).visibility!=="hidden"&&(!top||top.contains(b));
  return Array.from(surface.querySelectorAll<HTMLElement>('[data-search-focus] button[data-back=search]')).findLast(visible)
    ??Array.from(surface.querySelectorAll<HTMLElement>("button[data-back],a[data-back]")).findLast(visible);
}
export function backControlEnabled(control:HTMLElement){
  return control.isConnected&&!control.matches(":disabled,[aria-disabled=true]")&&!control.closest("[inert]");
}
// Only Apple's mobile browser/PWA compositor has an independent physical
// history swipe even when CSS scroll overshoot is disabled. Native POS
// explicitly disables WKWebView history gestures. Other touch hosts may
// start from the edge; OS interruptions deliver touchcancel instead.
export function osOwnsBackEdge(){
  return !native&&(/iPhone|iPad|iPod/i.test(navigator.userAgent)||
    navigator.platform==="MacIntel"&&navigator.maxTouchPoints>1);
}
export function canStartBackGesture(surface:HTMLElement,target:Element,clientX:number,clientY:number,options:StartOptions={}){
  if(!activeBackSurface(surface)||!surface.contains(target)||hasBackTextSelection(surface))return false;
  const hit=options.physicalTarget?document.elementFromPoint(clientX,clientY):target;
  if(!hit||!surface.contains(hit)||hit.closest("[inert]"))return false;
  const dialog=hit.closest("dialog[open]");
  if(dialog&&dialog!==surface&&!dialog.contains(surface))return false;
  const box=surface.getBoundingClientRect();

  // Do not reserve the edge on Android, native, or desktop touch surfaces
  // simply because a standalone layout attribute is present.
  if(clientX<box.left||clientX>box.right||clientY<box.top||clientY>box.bottom||(osOwnsBackEdge()&&clientX<32))return false;
  if(hit.closest("select,[contenteditable],[role=slider],[role=checkbox],[role=radio],[role=switch],canvas,video,.product-swipe-row[data-open],.product-swipe-delete,.print-zoom-stage[data-zoomed],.first-guide-art,.generic-drag,.print-picker-copy,.cart-quantity-stepper,.scanNumber,.scanner.active[data-number-entry] .target,.scanner.active[data-number-entry] .scanCamera,.scanFoot,.payment-completion-action,.checkout-sticky-cart,[data-back-swipe-ignore],[data-sheet-panel]"))return false;
  if(hit.closest("input,textarea")&&!backGestureInput(hit))return false;
  if(backInputProtected(backGestureInput(hit)))return false;
  // A label's ordinary text and a disclosure/link title are swipe origins.
  // Their taps remain native; only a moved touch suppresses activation.
  const label=hit.closest<HTMLLabelElement>("label");
  if(label?.control?.matches("input[type=file],input[type=range],input[type=color]"))return false;
  if(options.allowLinks===false&&hit.closest("a"))return false;
  // A closed product row has no right-hand action; let that direction Back.
  // An open row owns rightward dismissal, and left remains its own reveal.
  if(hit.closest(".product-swipe-row")?.querySelector("[data-dragging]"))return false;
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
  const x=Math.abs(dx),y=Math.abs(dy),travel=Math.max(x,y);
  // A fingertip often shifts by a few pixels before its intended direction.
  // Let a small initial diagonal settle, but never take over a vertical drag.
  if(travel<8)return "pending";
  if(dx<=-8&&x>=y*.7||y>=13&&y>Math.max(8,dx*.8))return "reject";
  if(dx>=8&&y<=dx*.68)return "right";
  return travel>=23?"reject":"pending";
}
export type BackMotionSample={dx:number;time:number};
export function recordBackMotion(samples:BackMotionSample[],dx:number,time:number){
  const last=samples.at(-1);
  if(!Number.isFinite(dx)||!Number.isFinite(time)||last&&(time<last.time||Math.abs(dx-last.dx)<1))return;
  samples.push({dx,time});
  while(samples.length>2&&samples[1].time<time-120)samples.shift();
  if(samples.length>20)samples.shift();
}
export function backDragVelocity(samples:BackMotionSample[],dx:number,time:number){
  const last=samples.at(-1);
  // A stationary hold or reversal near release must not inherit an earlier fast flick.
  if(!last||time-last.time>90||time<last.time)return 0;
  const windowStart=time-70;
  const at=samples.findIndex(sample=>sample.time>=windowStart);
  if(at<0)return 0;
  let first=samples[at];
  if(at>0){
    const previous=samples[at-1],duration=first.time-previous.time;
    if(duration>0)first={time:windowStart,dx:previous.dx+(first.dx-previous.dx)*(windowStart-previous.time)/duration};
  }
  const velocity=(dx-first.dx)/Math.max(16,time-first.time);
  const previous=samples.at(-2);
  // A reversal in the final measured segment cannot inherit a faster earlier pull.
  if(previous&&last.dx<previous.dx&&dx<=last.dx)return Math.min(0,velocity);
  return velocity;
}
export function backReleaseVelocity(samples:BackMotionSample[],dx:number,time:number){return Math.max(0,backDragVelocity(samples,dx,time));}
export function completedBackGesture(dx:number,dy:number,elapsed:number,width:number,startX=0,releaseVelocity=elapsed>0?dx/elapsed:0){
  // Small slow pulls return to the same screen; a deliberate short fast flick
  // may still navigate. Use recent release speed, not total travel ÷ hold time.
  const fast=dx>=28&&releaseVelocity>=.28;
  const deliberate=Math.min(width*.42,Math.max(width*.24,(width-startX)*.86));
  return elapsed>=0&&(fast||dx>=deliberate)&&Math.abs(dy)<=dx*.58;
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
