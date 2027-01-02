import { createMotionTrack } from "./pos-motion";
import { detailMotionSeconds } from "./motion-timing";

/** Live presentation only. Never construct another React screen, touch IndexedDB,
 * change the selected tab, or authorize an operation. */
type Geometry={x:number;top:number;width:number;bottom:number;viewportWidth:number;viewportHeight:number;display:string};
type Release={node:HTMLElement;offset:number;width:number;retained:boolean;dim:number;expires:number};
let release:Release|undefined;
let historyReleaseTimer=0;
export function hasBackReleaseAwaitingHistory(){return !!historyReleaseTimer&&!!release&&release.node.isConnected&&performance.now()<=release.expires;}
const retainedWitnesses=new WeakMap<HTMLElement,()=>boolean>();
export function registerBackListWitness(node:HTMLElement,current:()=>boolean){retainedWitnesses.set(node,current);return()=>{retainedWitnesses.delete(node);if(active?.retained===node)active.stop();};}
type Saved={node:HTMLElement;style:string|null};
type Position={node:HTMLElement;apply:(dx:number)=>void};
let active:{move:(dx:number)=>void;stop:()=>void;settle:(velocity?:number)=>void;complete:(velocity:number,done:()=>void)=>void;interrupt:()=>void;release:()=>Release;node:HTMLElement;retained?:HTMLElement}|undefined;
export function captureBackListGeometry(node:HTMLElement|null):Geometry|undefined{
  if(!node||!node.getClientRects().length)return;
  const rect=node.getBoundingClientRect(),host=node.closest("main")??node.closest("dialog[open]")??node.parentElement,main=host?.getBoundingClientRect(),nav=host?.matches("body > main:not(.op-guide)")?document.querySelector("body > nav")?.getBoundingClientRect():undefined;
  if(!main)return;
  return {x:rect.x,top:rect.top,width:rect.width,bottom:Math.min(innerHeight,nav?.top??innerHeight,main.bottom),
    viewportWidth:innerWidth,viewportHeight:innerHeight,display:getComputedStyle(node).display};
}
function save(node:HTMLElement):Saved{return {node,style:node.getAttribute("style")};}
function restore(entry:Saved){if(entry.style===null)entry.node.removeAttribute("style");else entry.node.setAttribute("style",entry.style);}
function sameRect(a:DOMRect,b:DOMRect){return ["x","y","width","height"].every(key=>Math.abs(a[key as "x"]-b[key as "x"])<=1);}
function positioned(node:HTMLElement,rect:DOMRect):Position{
  const style=getComputedStyle(node);
  // Relative left changes the painted position without turning fixed
  // descendants into a transformed containing block. Fixed actions below are
  // moved independently. No scale, opacity or layout-height interpolation.
  if(style.position==="fixed"||style.position==="absolute"){
    node.style.setProperty("right","auto","important");
    node.style.setProperty("margin-left","0","important");
    node.style.setProperty("margin-right","0","important");
    node.style.setProperty("box-sizing","border-box","important");
    node.style.setProperty("width",rect.width+"px","important");
    // Preserve the element's own existing containing block by measuring its
    // actual left after pinning width/insets, rather than assuming viewport.
    node.style.setProperty("left","0px","important");
    const base=rect.left-node.getBoundingClientRect().left;
    return {node,apply:dx=>node.style.setProperty("left",base+dx+"px","important")};
  }
  const base=style.position==="relative"&&Number.isFinite(parseFloat(style.left))?parseFloat(style.left):0;
  if(style.position==="static")node.style.position="relative";
  return {node,apply:dx=>node.style.setProperty("left",base+dx+"px","important")};
}
function liveMove(node:HTMLElement,retained?:HTMLElement,chrome:HTMLElement[]=[]){
  const current=retained?retainedWitnesses.get(retained):undefined;
  if(retained&&!current?.())return;
  if(document.hidden||matchMedia("(prefers-reduced-motion: reduce)").matches||document.fullscreenElement||
     node.getAnimations?.().some(animation=>animation.playState==="running")||!node.getClientRects().length)return;
  const rect=node.getBoundingClientRect(),hostWidth=(node.closest("main")??node.closest("dialog[open]")??node).getBoundingClientRect().width,travelWidth=Math.max(rect.width,Math.min(innerWidth,hostWidth),node instanceof HTMLDialogElement?innerWidth-Math.max(0,rect.left):0),saved:Saved[]=[save(node)],positions:Position[]=[];
  if(rect.width<100||rect.height<100)return;
  // A horizontal translate is compositor-friendly unless it would establish a
  // new containing block for fixed descendants. Preserve those exact rectangles
  // with relative positioning and independent fixed-action offsets instead.
  const fixed=Array.from(node.querySelectorAll<HTMLElement>("*")).filter(el=>el.getClientRects().length&&getComputedStyle(el).position==="fixed");
  const fixedRects=fixed.map(el=>({el,rect:el.getBoundingClientRect()}));
  const chromeRects=chrome.filter(el=>el!==node&&!node.contains(el)&&el.getClientRects().length).map(el=>({el,rect:el.getBoundingClientRect()}));
  // All actual foreground chrome shares the same X displacement.
  for(const entry of chromeRects){
    saved.push(save(entry.el));
    positions.push({node:entry.el,apply:dx=>entry.el.style.setProperty("translate",dx+"px 0","important")});
  }
  if(fixed.length){
    const position=positioned(node,rect);positions.push(position);position.apply(0);
    for(const entry of fixedRects){
      saved.push(save(entry.el));const position=positioned(entry.el,entry.rect);positions.push(position);position.apply(0);
    }
  }else{
    if(getComputedStyle(node).translate!=="none"&&getComputedStyle(node).translate!=="0px")return;
    positions.push({node,apply:dx=>node.style.setProperty("translate",dx+"px 0","important")});
  }
  if(!sameRect(rect,node.getBoundingClientRect())||[...fixedRects,...chromeRects].some(entry=>!sameRect(entry.rect,entry.el.getBoundingClientRect()))){saved.reverse().forEach(restore);return;}
  let showingRetained=false;const priorRetainedScroll=retained?.scrollTop??0;let rearChrome:HTMLElement|undefined;let rearPaper:HTMLElement|undefined;let frontPaper:HTMLElement|undefined;
  if(retained?.dataset.backRetained){
    try{
      const geometry=JSON.parse(retained.dataset.backRetained) as Geometry;
      const host=retained.closest("main")??retained.closest("dialog[open]")??retained.parentElement;
      const pane=host?.getBoundingClientRect();
      if(host&&pane&&geometry.viewportWidth===innerWidth&&geometry.viewportHeight===innerHeight&&geometry.width>0){
        const top=Math.max(0,pane.top,geometry.top);
        if(geometry.bottom>top){
          saved.push(save(retained));
          retained.style.setProperty("display",geometry.display&&geometry.display!=="none"?geometry.display:"grid","important");
          retained.style.position="fixed";retained.style.left=geometry.x+"px";
          retained.style.top=top+"px";retained.style.width=geometry.width+"px";
          retained.style.height=geometry.bottom-top+"px";retained.style.overflow="hidden";
          retained.style.alignContent="start";
          if(getComputedStyle(retained).backgroundColor==="rgba(0, 0, 0, 0)")retained.style.background="var(--bg)";
          retained.style.pointerEvents="none";retained.style.zIndex="1";
          retained.scrollTop=priorRetainedScroll+Math.max(0,top-geometry.top);
          retained.dataset.backRetainedActive="";
          if(getComputedStyle(node).backgroundColor==="rgba(0, 0, 0, 0)")node.style.background="var(--bg)";node.style.zIndex="3";
          if(getComputedStyle(node).position==="static")node.style.position="relative";
          // The original authorized list stays mounted. Shared chrome is
          // represented once behind the moving foreground as inert
          // decoration, not a second list, React screen or snapshot.
          rearChrome=document.createElement("div");rearChrome.dataset.backChromeRender="";
          rearChrome.setAttribute("aria-hidden","true");rearChrome.inert=true;
          for(const {el,rect:box} of chromeRects){
            const copy=el.cloneNode(true) as HTMLElement;
            copy.querySelectorAll("dialog,[hidden],input,textarea,select").forEach(child=>child.remove());
            for(const child of [copy,...copy.querySelectorAll<HTMLElement>("[id],[for],[data-pressed],[autofocus]")]){
              child.removeAttribute("id");child.removeAttribute("for");child.removeAttribute("data-pressed");child.removeAttribute("autofocus");
            }
            Object.assign(copy.style,{position:"fixed",inset:"auto",left:box.left+"px",top:box.top+"px",width:box.width+"px",height:box.height+"px",margin:"0",boxSizing:"border-box",translate:"none",zIndex:"0",pointerEvents:"none"});
            rearChrome.append(copy);
            el.style.zIndex="6";
            if(getComputedStyle(el).position==="static")el.style.position="relative";
          }
          host.append(rearChrome);
          rearPaper=document.createElement("div");rearPaper.dataset.backRearPaper="";
          rearPaper.setAttribute("aria-hidden","true");rearPaper.inert=true;
          const bounds=host.getBoundingClientRect(),partial=node.hasAttribute("data-back-retained-partial");
          const bandTop=Math.max(0,Math.min(geometry.top,rect.top)),bandBottom=Math.min(innerHeight,Math.max(geometry.bottom,rect.bottom));
          const paperPosition=partial?{left:Math.min(geometry.x,rect.left)+"px",width:Math.max(geometry.width,rect.width)+"px",top:bandTop+"px",bottom:"auto",height:Math.max(1,bandBottom-bandTop)+"px"}:{left:bounds.left+"px",width:bounds.width+"px"};
          Object.assign(rearPaper.style,paperPosition);host.append(rearPaper);
          frontPaper=document.createElement("div");frontPaper.dataset.backFrontPaper="";
          frontPaper.setAttribute("aria-hidden","true");frontPaper.inert=true;
          Object.assign(frontPaper.style,paperPosition);host.append(frontPaper);
          positions.push({node:frontPaper,apply:dx=>frontPaper?.style.setProperty("translate",dx+"px 0")});
          showingRetained=true;
        }
      }
    }catch{/* Never fabricate a previous screen. */}
  }
  if(retained&&!showingRetained){saved.reverse().forEach(restore);return;}
  const root=document.documentElement,overflow=root.style.overflowX;
  root.style.overflowX="clip";
  root.dataset.posBackLive="";
  node.dataset.backLive="";
  const isDialog=node instanceof HTMLDialogElement;
  const progress=(dx:number)=>Math.max(0,Math.min(1,dx/travelWidth));
  const dim=(dx:number)=>.14*(1-progress(dx));
  const shade=(dx:number)=>{
    const amount=dim(dx);
    if(isDialog)node.style.setProperty("--back-scrim",String(amount));
    if(showingRetained&&retained){
      retained.style.filter="brightness("+String(1-amount)+")";
      // Move only the authentic retained pane and its inert chrome. The paper
      // stays viewport-sized and opaque, so parallax never exposes a blank seam.
      const shift=-Math.min(travelWidth*.22,96)*(1-progress(dx));
      retained.style.setProperty("translate",shift+"px 0","important");
      if(rearChrome)for(const child of Array.from(rearChrome.children)){
        const chromeChild=child as HTMLElement;chromeChild.style.filter=retained.style.filter;chromeChild.style.setProperty("translate",shift+"px 0");
      }
      if(frontPaper)frontPaper.style.boxShadow="-8px 0 20px rgba(0,0,0,"+String(.10*(1-progress(dx)))+")";
      if(rearPaper)rearPaper.style.filter=retained.style.filter;
    }
  };
  shade(0);
  let offset=0,requested=0,stopped=false;
  let pendingCommit:(()=>void)|undefined;
  const track=createMotionTrack(0,dx=>{
    if(showingRetained&&!current?.()){stop();return;}
    offset=Math.max(0,Math.min(travelWidth,dx));positions.forEach(position=>position.apply(offset));shade(offset);
  });
  const move=(dx:number)=>{requested=Math.max(0,Math.min(travelWidth,dx));track.follow(requested);};
  function stop(){
    if(stopped)return;stopped=true;pendingCommit=undefined;track.destroy();
    window.removeEventListener("resize",stop);window.visualViewport?.removeEventListener("resize",stop);
    node.removeAttribute("data-back-live");rearChrome?.remove();rearPaper?.remove();frontPaper?.remove();
    if(showingRetained){retained?.removeAttribute("data-back-retained-active");if(retained)retained.scrollTop=priorRetainedScroll;}
    saved.reverse().forEach(restore);root.style.overflowX=overflow;root.removeAttribute("data-pos-back-live");root.removeAttribute("data-pos-back-settling");
    if(active?.node===node)active=undefined;
  }
  function settle(velocity=0){
    if(stopped)return;
    if(offset<1){stop();return;}
    // Use the last painted position, not a pending touch sample. A spring
    // begins on that same frame; releasing or reversing never snaps to x=0.
    track.jump(offset);requested=0;
    const duration=detailMotionSeconds;
    track.settle(0,duration,stop,"easeOut",true,Math.max(-1200,Math.min(0,velocity*1000)));
  }
  function complete(velocity:number,done:()=>void){
    if(stopped)return;
    root.dataset.posBackSettling="";
    node.style.pointerEvents="none";
    track.jump(offset);requested=travelWidth;
    pendingCommit=()=>{
      if(stopped||!pendingCommit)return;
      pendingCommit=undefined;
      // A new genuine touch may finish the previous accepted transition
      // synchronously, but this callback can never run twice.
      track.jump(travelWidth);
      if(!stopped)done();
    };
    const duration=detailMotionSeconds;
    track.settle(travelWidth,duration,()=>pendingCommit?.(),"easeOut",true,Math.max(0,Math.min(1700,velocity*1000)));
  }
  function interrupt(){if(pendingCommit)pendingCommit();else stop();}
  window.addEventListener("resize",stop);window.visualViewport?.addEventListener("resize",stop);
  active={node,retained,move,stop,settle,complete,interrupt,release:()=>({node,offset:requested,width:travelWidth,retained:showingRetained,dim:isDialog||showingRetained?dim(requested):0,expires:performance.now()+750})};
}
/** Find the current registered sibling pair, never a retained ancestor whose
 * actual Back would exit a different hierarchy. Keep the existing product
 * pair compatible while the rest of the screens adopt the same marker. */
function retainedPair(surface:HTMLElement,control?:HTMLElement){
  if(control?.dataset.back==="search")return undefined;
  return Array.from(surface.querySelectorAll<HTMLElement>("[hidden][data-back-retained]")).reverse().flatMap(list=>{
    const form=[list.nextElementSibling,list.previousElementSibling].find(candidate=>candidate instanceof HTMLElement&&candidate.getClientRects().length>0&&
      (candidate.hasAttribute("data-back-retained-front")||list.matches(".product-list-layout")&&candidate.matches("form"))&&
      (!control||candidate.contains(control)||candidate.hasAttribute("data-back-retained-shared-control")&&candidate.closest(".search-focus-surface")===control.closest(".search-focus-surface")));
    return form instanceof HTMLElement&&retainedWitnesses.get(list)?.()?[{list,form}]:[];
  })[0];
}
export function moveMainBackDrag(surface:HTMLElement,dx:number,control?:HTMLElement){
  if(surface.querySelector(".scanner.active"))return false;
  if(!active){
    const pair=retainedPair(surface,control);
    if(!pair)return false;
    const chrome=pair.form.hasAttribute("data-back-retained-partial")?[]:Array.from(document.querySelectorAll<HTMLElement>("body > header"));
    if(!pair.form.hasAttribute("data-back-retained-partial"))chrome.push(...Array.from(surface.querySelectorAll<HTMLElement>(":scope > .shop-bar")));
    liveMove(pair.form,pair.list,chrome);
  }
  active?.move(dx);return !!active;
}
export function moveSurfaceBackDrag(surface:HTMLElement,control:HTMLElement,dx:number){
  // Never translate a live camera: the scanner crop depends on physical
  // coordinates. Its ordinary Back still stops and releases the camera.
  if(surface.matches(".scanner.active"))return false;
  if(!active){
    const pair=control.dataset.back==="search"?undefined:retainedPair(surface,control.matches(".guide-toolbar > a[data-back]")?undefined:control);
    if(pair){liveMove(pair.form,pair.list,Array.from(surface.querySelectorAll<HTMLElement>(":scope > .guide-toolbar")));moveExistingBackDrag(dx);return !!active;}
    const dialog=surface.closest<HTMLDialogElement>("dialog[open]");
    const search=control.dataset.back==="search";
    // Only the outer-manual close reveals the mounted POS page. Internal
    // article/category transitions move their own content, not an unrelated page.
    const full=dialog&&!search&&(dialog.matches(".pos-help-dialog,.print-product-picker,.role-guide,.help-detail,.thread-drawer,.customer-view")||
      dialog.matches(".pos-manual-dialog")&&Number(history.state?.guideDepth??0)===0);
    // Multi-step first guide has the same sheet across steps. Keep its existing
    // one-step presentation instead of showing an unrelated underlying page.
    if(dialog&&dialog.matches(".first-guide-dialog")||dialog?.matches(".pos-manual-dialog")&&!full)return false;
    liveMove(full?dialog:surface);
  }
  active?.move(dx);return !!active;
}
export function cancelBackDragPresentation(){const had=!!active;clearTimeout(historyReleaseTimer);historyReleaseTimer=0;active?.stop();return had;}
export function moveExistingBackDrag(dx:number){active?.move(dx);}
export function clearBackRelease(){release=undefined;clearTimeout(historyReleaseTimer);historyReleaseTimer=0;}
export function settleBackDragPresentation(velocity=0){active?.settle(velocity);}
export function interruptBackDragForTouch(){const had=!!active;active?.interrupt();return had;}
/** Finish the last real visual distance, then invoke the same guarded Back
 * exactly once. A retained authorization witness or a route change may
 * cancel it at any time. No DOM reset/duplicate snapshot is painted between
 * the final translated frame and its real destination. */
export function completeBackDragPresentation(velocity:number,valid:()=>boolean,commit:()=>void,awaitHistory=false){
  const presentation=active;
  if(!presentation||!valid())return false;
  presentation.complete(velocity,()=>{
    if(active!==presentation)return;
    if(document.hidden||!valid()){presentation.stop();return;}
    finishBackDragPresentation(true,awaitHistory);
    commit();
  });
  return true;
}
export function finishBackDragPresentation(keepRelease:boolean,awaitHistory=false){
  clearBackRelease();
  if(active&&keepRelease)release=active.release();
  if(active&&release&&awaitHistory){
    // The manual's same-document history.back is asynchronous. Hold the
    // actual dragged surface until that popstate commits its destination.
    // A denied/missing back or an interrupted scope cannot freeze it.
    historyReleaseTimer=window.setTimeout(()=>{clearBackRelease();cancelBackDragPresentation();},400);
    return;
  }
  active?.stop();
}
export function takeBackRelease(node?:HTMLElement){
  const result=release;
  if(!result||performance.now()>result.expires||!result.node.isConnected||
    node&&node!==result.node&&!node.contains(result.node))return undefined;
  clearBackRelease();active?.stop();return result;
}
