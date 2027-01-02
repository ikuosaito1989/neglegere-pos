/** Live presentation only. Never construct another React screen, touch IndexedDB,
 * change the selected tab, or authorize an operation. */
type Geometry={x:number;top:number;width:number;bottom:number;viewportWidth:number;viewportHeight:number};
type Release={node:HTMLElement;offset:number;width:number;retained:boolean;expires:number};
let release:Release|undefined;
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
function liveMove(node:HTMLElement,retained?:HTMLElement){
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
  if(fixed.length){
    positions.push(positioned(node,rect));positions[0].apply(0);
    for(const entry of fixedRects){
      saved.push(save(entry.el));const position=positioned(entry.el,entry.rect);positions.push(position);position.apply(0);
    }
  }else{
    if(getComputedStyle(node).translate!=="none"&&getComputedStyle(node).translate!=="0px")return;
    positions.push({node,apply:dx=>node.style.setProperty("translate",dx+"px 0","important"),transition:"translate"});
  }
  if(!sameRect(rect,node.getBoundingClientRect())||fixedRects.some(entry=>!sameRect(entry.rect,entry.el.getBoundingClientRect()))){saved.reverse().forEach(restore);return;}
  let showingRetained=false;const priorRetainedScroll=retained?.scrollTop??0;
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
          retained.style.pointerEvents="none";retained.style.zIndex="0";
          retained.scrollTop=Math.max(0,top-geometry.top);
          retained.dataset.backRetainedActive="";
          node.style.background="var(--bg)";node.style.zIndex="1";
          showingRetained=true;
        }
      }
    }catch{/* Never fabricate a previous screen. */}
  }
  const root=document.documentElement,overflow=root.style.overflowX;
  root.style.overflowX="clip";
  node.dataset.backLive="";
  let frame=0,timer=0,offset=0,requested=0,stopped=false;
  function paint(){frame=0;if(showingRetained&&!current?.()){stop();return;}offset=requested;positions.forEach(position=>position.apply(offset));}
  const move=(dx:number)=>{requested=Math.max(0,Math.min(rect.width,dx));if(!frame)frame=requestAnimationFrame(paint);};
  function stop(){
    if(stopped)return;stopped=true;cancelAnimationFrame(frame);clearTimeout(timer);
    window.removeEventListener("resize",stop);window.visualViewport?.removeEventListener("resize",stop);
    node.removeAttribute("data-back-live");
    if(showingRetained){retained?.removeAttribute("data-back-retained-active");if(retained)retained.scrollTop=priorRetainedScroll;}
    saved.reverse().forEach(restore);root.style.overflowX=overflow;
    if(active?.node===node)active=undefined;
  }
  function settle(){
    if(stopped)return;
    cancelAnimationFrame(frame);frame=0;
    if(offset<1){stop();return;}
    for(const position of positions)position.node.style.setProperty("transition",position.transition+" 130ms ease-out","important");
    requested=0;paint();timer=window.setTimeout(stop,165);
  }
  window.addEventListener("resize",stop);window.visualViewport?.addEventListener("resize",stop);
  active={node,move,stop,settle,release:()=>({node,offset:requested,width:rect.width,retained:showingRetained,expires:performance.now()+750})};
}
export function moveMainBackDrag(surface:HTMLElement,dx:number,control?:HTMLElement){
  if(surface.querySelector(".scanner.active"))return false;
  if(!active){
    const list=surface.querySelector<HTMLElement>(":scope > .product-list-layout[hidden][data-back-retained]");
    const form=list?.nextElementSibling;
    if(list&&form instanceof HTMLElement&&form.matches("form")&&!surface.querySelector(".scanner.active"))liveMove(form,list);
    else{
      // Detail transitions already keep the global store switcher/navigation
      // stationary. Move the real content containing Back, not that chrome.
      let content=control;
      while(content&&content.parentElement!==surface)content=content.parentElement??undefined;
      liveMove(content&&content!==surface&&!content.matches(".shop-bar")?content:surface);
    }
  }
  active?.move(dx);
  return !!active;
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
    if(dialog&&dialog.matches(".first-guide"))return false;
    liveMove(full?dialog:surface);
  }
  active?.move(dx);return !!active;
}
export function cancelBackDragPresentation(){const had=!!active;active?.stop();return had;}
export function moveExistingBackDrag(dx:number){active?.move(dx);}
export function clearBackRelease(){release=undefined;}
export function settleBackDragPresentation(){active?.settle();}
export function finishBackDragPresentation(keepRelease:boolean){
  if(active&&keepRelease)release=active.release();
  else release=undefined;
  active?.stop();
}
export function takeBackRelease(node?:HTMLElement){
  const result=release;
  if(!result||performance.now()>result.expires||!result.node.isConnected||
    node&&node!==result.node&&!node.contains(result.node))return undefined;
  release=undefined;return result;
}
