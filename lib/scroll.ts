function pagePane() {
  return document.querySelector<HTMLElement>("body > main");
}
function installed() {
  return document.documentElement.hasAttribute("data-ios-standalone");
}
export function getPageScrollPosition() {
  return installed() ? pagePane()?.scrollTop ?? 0 : window.scrollY;
}

export function scrollToPagePosition(top: number) {
  if (installed()) pagePane()?.scrollTo({top,behavior:"instant"});
  else window.scrollTo({top,behavior:"instant"});
}

export function scrollToPageTop() {
  scrollToPagePosition(0);
}

/** Scroll just the nearest scrolling region; scrollIntoView can move both
 * the print picker and the underlying page (or a parent dialog). */
export function scrollToListStart(anchor: HTMLElement) {
  const margin=parseFloat(getComputedStyle(anchor).scrollMarginTop)||0;
  const rect=anchor.getBoundingClientRect();
  for(let node=anchor.parentElement;node&&node!==document.body;node=node.parentElement){
    if(!/^(auto|scroll|overlay)$/.test(getComputedStyle(node).overflowY))continue;
    if(node===pagePane()&&!installed()&&node.scrollHeight<=node.clientHeight)continue;
    const box=node.getBoundingClientRect();
    node.scrollTo({top:Math.max(0,node.scrollTop+rect.top-box.top-node.clientTop-margin),behavior:"instant"});
    return;
  }
  scrollToPagePosition(Math.max(0,getPageScrollPosition()+rect.top-margin));
}

type Scope = string;
type Frame = {top:number};
type ScrollHistory={scope:Scope;frames:Frame[]};
const histories=new WeakMap<HTMLElement,ScrollHistory>();
let applying=0;
function scope():Scope {
  // This is an in-memory equality witness only. Never write it to the URL,
  // DOM, persisted state, telemetry, or logs.
  try {
    const remote=localStorage.getItem("pos.remote")??sessionStorage.getItem("pos.remote");
    const registry=localStorage.getItem("neglegere-pos:registry");
    let generation="";
    try {generation=JSON.parse(registry??"null")?.generation??"";}catch{}
    const selected=localStorage.getItem(generation?"neglegere-pos:active:"+generation:"neglegere-pos:active");
    return JSON.stringify([location.pathname,remote,remote?localStorage.getItem("pos.session"):null,remote?localStorage.getItem("pos.sharedConfirmedRole:"+remote):null,remote?localStorage.getItem("pos.sharedScopeBlocked:"+remote):null,registry,selected]);
  } catch {return location.pathname;}
}
function history(pane:HTMLElement,stamp:Scope){
  const prior=histories.get(pane);
  if(prior?.scope===stamp)return prior;
  const next={scope:stamp,frames:[] as Frame[]};
  histories.set(pane,next);
  return next;
}
export function clearDetailScroll() {
  const pane=pagePane();
  if(pane)histories.delete(pane);
}
/** For an existing non-animated successful exit that restores its own view,
 * drop the old frame so a later unrelated Back cannot restore it. */
export function discardDetailScroll() {
  if(applying)return;
  const pane=pagePane();
  if(pane)history(pane,scope()).frames.pop();
}
export function captureDetailScroll(direction:"forward"|"back",steps=1) {
  const pane=pagePane();
  if(!pane||pane.classList.contains("op-guide"))return undefined;
  const stamp=scope(),stack=history(pane,stamp);
  const from=getPageScrollPosition();
  let target:number|undefined;
  const after=()=>{
    if(target!==undefined&&pane.isConnected&&pagePane()===pane&&stamp===scope()&&histories.get(pane)===stack&&Math.abs(getPageScrollPosition()-target)>1)scrollToPagePosition(target);
  };
  const apply=(commit:()=>unknown)=>{
    applying++;
    let committed:unknown;
    try {committed=commit();} finally {applying--;}
    if(committed===false)return;
    if(!pane.isConnected||pagePane()!==pane||stamp!==scope()){
      // An account/shop/role change cannot restore the former scope's view.
      histories.delete(pane);
      scrollToPageTop();
      return;
    }
    if(direction==="forward"){
      stack.frames.push({top:from});
      if(stack.frames.length>32)stack.frames.shift();
      target=0;
      scrollToPageTop();
    }else{
      let restored:Frame|undefined;
      for(let i=0;i<steps;i++)restored=stack.frames.pop();
      target=restored?.top??0;
      scrollToPagePosition(target);
    }
  };
  return Object.assign(apply,{after});
}

type TabPosition={scope:Scope;view:string;top:number};
function rootView(pane:HTMLElement) {
  if(Array.from(pane.querySelectorAll('button[data-back="screen"]')).some(button=>button.getClientRects().length))return undefined;
  // The root tab is remounted. Only restore a position if its visible list
  // identity (filters and pages included) matches the old root. A stale
  // numerical offset must not be applied to a different detail or dataset.
  const groups=Array.from(pane.querySelectorAll<HTMLElement>('[aria-label$="のページ切り替え"]')).filter(el=>el.getClientRects().length).map(el=>[el.getAttribute("aria-label"),el.querySelector("small")?.textContent]);
  const filters=Array.from(pane.querySelectorAll<HTMLInputElement|HTMLSelectElement>('input[type="search"],select')).filter(el=>el.getClientRects().length).map(el=>[el.getAttribute("aria-label"),el.value]);
  const rows=Array.from(pane.querySelectorAll<HTMLElement>('[data-product-id],.quick-product-tile,details>summary,.cart .line'))
    .filter(el=>el.getClientRects().length).map(el=>el.getAttribute("data-product-id")??el.getAttribute("aria-label")??el.textContent);
  return JSON.stringify([pane.getAttribute("aria-label"),pane.querySelector("h2")?.textContent,groups,filters,rows]);
}
export function captureTabPosition():TabPosition|undefined{
  const pane=pagePane(),view=pane?rootView(pane):undefined;
  return view===undefined?undefined:{scope:scope(),view,top:getPageScrollPosition()};
}
export function restoreTabPosition(position:TabPosition|undefined){
  const pane=pagePane();
  scrollToPagePosition(position&&pane&&scope()===position.scope&&rootView(pane)===position.view?position.top:0);
}

/** Scoped nested-step return position, without altering the outer navigation
 * stack. The parent pane and authorized scope must still be current. */
export function rememberPageScrollPosition() {
  const pane=pagePane(),stamp=scope(),top=getPageScrollPosition();
  return ()=>{
    if(pane&&pane.isConnected&&pagePane()===pane&&scope()===stamp){
      scrollToPagePosition(top);
      return true;
    }
    return false;
  };
}

const freshScrollKey="pos.freshScrollAfterReload";
export function prepareFreshScrollReload(){
  try {
    sessionStorage.setItem(freshScrollKey,window.history.scrollRestoration);
    window.history.scrollRestoration="manual";
  }catch{}
  scrollToPageTop();
}
if(typeof window!=="undefined"){
  try {
    const previous=sessionStorage.getItem(freshScrollKey);
    if(previous==="auto"||previous==="manual"){
      sessionStorage.removeItem(freshScrollKey);
      window.history.scrollRestoration="manual";
      scrollToPageTop();
      const finish=()=>requestAnimationFrame(()=>{
        scrollToPageTop();
        window.history.scrollRestoration=previous;
      });
      if(document.readyState==="complete")finish();
      else window.addEventListener("pageshow",finish,{once:true});
    }
  }catch{}
}
