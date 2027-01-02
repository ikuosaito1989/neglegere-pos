/** Live presentation only. Never construct another React screen, touch IndexedDB,
 * change the selected tab, or authorize an operation. */
type Geometry={x:number;top:number;width:number;bottom:number;viewportWidth:number;viewportHeight:number};
type Release={node:HTMLElement;offset:number;width:number;retained:boolean;dim:number;expires:number};
let release:Release|undefined;
let historyReleaseTimer=0;
export function hasBackReleaseAwaitingHistory(){return !!historyReleaseTimer&&!!release&&release.node.isConnected&&performance.now()<=release.expires;}
const retainedWitnesses=new WeakMap<HTMLElement,()=>boolean>();
export function registerBackListWitness(node:HTMLElement,current:()=>boolean){retainedWitnesses.set(node,current);return()=>{retainedWitnesses.delete(node);if(active)active.stop();};}
type Saved={node:HTMLElement;style:string|null};
type Position={node:HTMLElement;apply:(dx:number)=>void;transition:string};
let active:{move:(dx:number)=>void;stop:()=>void;settle:()=>void;release:()=>Release;node:HTMLElement}|undefined;
export function captureBackListGeometry(node:HTMLElement|null):Geometry|undefined{
  if(!node||!node.getClientRects().length)return;
  const rect=node.getBoundingClientRect(),main=node.closest("main")?.getBoundingClientRect(),nav=document.querySelector("body > nav")?.getBoundingClientRect();
  if(!main)return;
  return {x:rect.x,top:rect.top,width:rect.width,bottom:Math.min(innerHeight,nav?.top??innerHeight,main.bottom),
    viewportWidth:innerWidth,viewportHeight:innerHeight};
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
    return {node,apply:dx=>node.style.setProperty("left",base+dx+"px","important"),transition:"left"};
  }
  const base=style.position==="relative"&&Number.isFinite(parseFloat(style.left))?parseFloat(style.left):0;
  if(style.position==="static")node.style.position="relative";
  return {node,apply:dx=>node.style.setProperty("left",base+dx+"px","important"),transition:"left"};
}
function liveMove(node:HTMLElement,retained?:HTMLElement,chrome:HTMLElement[]=[]){
  const current=retained?retainedWitnesses.get(retained):undefined;
  if(retained&&!current?.())return;
  if(document.hidden||matchMedia("(prefers-reduced-motion: reduce)").matches||document.fullscreenElement||
     node.getAnimations?.().some(animation=>animation.playState==="running")||!node.getClientRects().length)return;
  const rect=node.getBoundingClientRect(),saved:Saved[]=[save(node)],positions:Position[]=[];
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
    positions.push({node:entry.el,apply:dx=>entry.el.style.setProperty("translate",dx+"px 0","important"),transition:"translate"});
  }
  if(fixed.length){
    const position=positioned(node,rect);positions.push(position);position.apply(0);
    for(const entry of fixedRects){
      saved.push(save(entry.el));const position=positioned(entry.el,entry.rect);positions.push(position);position.apply(0);
    }
  }else{
    if(getComputedStyle(node).translate!=="none"&&getComputedStyle(node).translate!=="0px")return;
    positions.push({node,apply:dx=>node.style.setProperty("translate",dx+"px 0","important"),transition:"translate"});
  }
  if(!sameRect(rect,node.getBoundingClientRect())||[...fixedRects,...chromeRects].some(entry=>!sameRect(entry.rect,entry.el.getBoundingClientRect()))){saved.reverse().forEach(restore);return;}
  let showingRetained=false;const priorRetainedScroll=retained?.scrollTop??0;let rearChrome:HTMLElement|undefined;let rearPaper:HTMLElement|undefined;let frontPaper:HTMLElement|undefined;
  if(retained?.dataset.backRetained){
    try{
      const geometry=JSON.parse(retained.dataset.backRetained) as Geometry;
      const pane=retained.closest("main")?.getBoundingClientRect();
      if(pane&&geometry.viewportWidth===innerWidth&&geometry.viewportHeight===innerHeight&&geometry.width>0){
        const top=Math.max(0,pane.top,geometry.top);
        if(geometry.bottom>top){
          saved.push(save(retained));
          retained.style.setProperty("display","grid","important");
          retained.style.position="fixed";retained.style.left=geometry.x+"px";
          retained.style.top=top+"px";retained.style.width=geometry.width+"px";
          retained.style.height=geometry.bottom-top+"px";retained.style.overflow="hidden";
          retained.style.alignContent="start";retained.style.background="var(--bg)";
          retained.style.pointerEvents="none";retained.style.zIndex="1";
          retained.scrollTop=Math.max(0,top-geometry.top);
          retained.dataset.backRetainedActive="";
          node.style.background="var(--bg)";node.style.zIndex="3";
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
          const host=retained.closest("main")!;host.append(rearChrome);
          rearPaper=document.createElement("div");rearPaper.dataset.backRearPaper="";
          rearPaper.setAttribute("aria-hidden","true");rearPaper.inert=true;
          const bounds=host.getBoundingClientRect();
          Object.assign(rearPaper.style,{left:bounds.left+"px",width:bounds.width+"px"});host.append(rearPaper);
          frontPaper=document.createElement("div");frontPaper.dataset.backFrontPaper="";
          frontPaper.setAttribute("aria-hidden","true");frontPaper.inert=true;
          Object.assign(frontPaper.style,{left:bounds.left+"px",width:bounds.width+"px"});host.append(frontPaper);
          positions.push({node:frontPaper,apply:dx=>frontPaper?.style.setProperty("translate",dx+"px 0"),transition:"translate"});
          showingRetained=true;
        }
      }
    }catch{/* Never fabricate a previous screen. */}
  }
  const root=document.documentElement,overflow=root.style.overflowX;
  root.style.overflowX="clip";
  node.dataset.backLive="";
  const isDialog=node instanceof HTMLDialogElement;
  const dim=(dx:number)=>.14*(1-Math.max(0,Math.min(1,dx/rect.width)));
  const shade=(dx:number)=>{
    const amount=dim(dx);
    if(isDialog)node.style.setProperty("--back-scrim",String(amount));
    if(showingRetained&&retained){
      retained.style.filter="brightness("+String(1-amount)+")";
      if(rearChrome)rearChrome.style.filter=retained.style.filter;
      if(rearPaper)rearPaper.style.filter=retained.style.filter;
    }
  };
  shade(0);
  let frame=0,timer=0,offset=0,requested=0,stopped=false;
  function paint(){frame=0;if(showingRetained&&!current?.()){stop();return;}offset=requested;positions.forEach(position=>position.apply(offset));shade(offset);}
  const move=(dx:number)=>{requested=Math.max(0,Math.min(rect.width,dx));if(!frame)frame=requestAnimationFrame(paint);};
  function stop(){
    if(stopped)return;stopped=true;cancelAnimationFrame(frame);clearTimeout(timer);
    window.removeEventListener("resize",stop);window.visualViewport?.removeEventListener("resize",stop);
    node.removeAttribute("data-back-live");rearChrome?.remove();rearPaper?.remove();frontPaper?.remove();
    if(showingRetained){retained?.removeAttribute("data-back-retained-active");if(retained)retained.scrollTop=priorRetainedScroll;}
    saved.reverse().forEach(restore);root.style.overflowX=overflow;
    if(active?.node===node)active=undefined;
  }
  function settle(){
    if(stopped)return;
    cancelAnimationFrame(frame);frame=0;
    if(offset<1){stop();return;}
    for(const position of positions)position.node.style.setProperty("transition",position.transition+" 130ms ease-out","important");
    if(isDialog)node.style.setProperty("--back-scrim-duration","130ms");
    if(showingRetained&&retained){retained.style.transition="filter 130ms ease-out";if(rearChrome)rearChrome.style.transition=retained.style.transition;if(rearPaper)rearPaper.style.transition=retained.style.transition;}
    requested=0;paint();timer=window.setTimeout(stop,165);
  }
  window.addEventListener("resize",stop);window.visualViewport?.addEventListener("resize",stop);
  active={node,move,stop,settle,release:()=>({node,offset:requested,width:rect.width,retained:showingRetained,dim:isDialog||showingRetained?dim(requested):0,expires:performance.now()+750})};
}
export function moveMainBackDrag(surface:HTMLElement,dx:number){
  if(surface.querySelector(".scanner.active"))return false;
  if(!active){
    const list=surface.querySelector<HTMLElement>(":scope > .product-list-layout[hidden][data-back-retained]");
    const form=list?.nextElementSibling;
    const chrome=Array.from(document.querySelectorAll<HTMLElement>("body > header,body > nav"));
    if(list&&form instanceof HTMLElement&&form.matches("form")){
      chrome.push(...Array.from(surface.querySelectorAll<HTMLElement>(":scope > .shop-bar")));
      liveMove(form,list,chrome);
    }else{
      liveMove(surface,undefined,chrome);
    }
  }
  active?.move(dx);return !!active;
}
export function moveSurfaceBackDrag(surface:HTMLElement,control:HTMLElement,dx:number){
  if(!active){
    const dialog=surface.closest<HTMLDialogElement>("dialog[open]");
    const search=control.getAttribute("aria-label")==="検索を閉じる";
    // Only the outer-manual close reveals the mounted POS page. Internal
    // article/category transitions move their own content, not an unrelated page.
    const full=dialog&&!search&&(dialog.matches(".pos-help-dialog,.print-product-picker,.role-guide,.help-detail,.thread-drawer,.customer-view")||
      dialog.matches(".pos-manual-dialog")&&Number(history.state?.guideDepth??0)===0);
    // Multi-step first guide has the same sheet across steps. Keep its existing
    // one-step presentation instead of showing an unrelated underlying page.
    if(dialog&&dialog.matches(".first-guide")||dialog?.matches(".pos-manual-dialog")&&!full)return false;
    liveMove(full?dialog:surface);
  }
  active?.move(dx);return !!active;
}
export function cancelBackDragPresentation(){const had=!!active;clearTimeout(historyReleaseTimer);historyReleaseTimer=0;active?.stop();return had;}
export function moveExistingBackDrag(dx:number){active?.move(dx);}
export function clearBackRelease(){release=undefined;clearTimeout(historyReleaseTimer);historyReleaseTimer=0;}
export function settleBackDragPresentation(){active?.settle();}
export function finishBackDragPresentation(keepRelease:boolean,awaitHistory=false,fallback?:HTMLElement){
  clearBackRelease();
  if(active&&keepRelease)release=active.release();
  else if(keepRelease&&fallback)release={node:fallback,offset:0,width:fallback.clientWidth,retained:false,dim:0,expires:performance.now()+750};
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
