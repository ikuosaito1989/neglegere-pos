// A focused mobile search owns vertical scrolling only inside its active
// viewport. Short results must not turn into a rubber-band scroller and
// expose the underlying app on iOS when the keyboard is present.
const resultSelector=".search-focus-results";
const scrollable="data-search-scrollable";
const tolerance=1;
function elementOf(target:EventTarget|null){
  return target instanceof Element?target:target instanceof Node&&target.nodeType===Node.TEXT_NODE?target.parentElement:null;
}
function range(element:HTMLElement){return Math.max(0,element.scrollHeight-element.clientHeight);}

export function lockSearchScroll(surface:HTMLElement){
  let frame=0,disposed=false;
  let gesture:{id:number;target:Element;x:number;y:number;lastY:number;axis?:"vertical"|"horizontal"}|undefined;
  let observed=new Set<HTMLElement>();
  const resize=typeof ResizeObserver==="undefined"?undefined:new ResizeObserver(schedule);

  function refresh(){
    if(disposed||!surface.isConnected)return;
    const results=Array.from(surface.querySelectorAll<HTMLElement>(resultSelector));
    const nextObserved=new Set<HTMLElement>([surface]);
    for(const element of results){
      nextObserved.add(element);
      // The result viewport is a flex child; its client height may stay the
      // same while search rows change. Observe its natural-height children.
      for(const child of element.children)if(child instanceof HTMLElement)nextObserved.add(child);
      const overflow=range(element)>tolerance;
      const value=String(overflow);
      if(element.getAttribute(scrollable)!==value)element.setAttribute(scrollable,value);
      if(!overflow&&element.scrollTop!==0)element.scrollTop=0;
    }
    for(const old of observed)if(!nextObserved.has(old)){resize?.unobserve(old);if(old.matches(resultSelector))old.removeAttribute(scrollable);}
    for(const next of nextObserved)if(!observed.has(next))resize?.observe(next);
    observed=nextObserved;
  }
  function schedule(){
    if(disposed||frame)return;
    frame=requestAnimationFrame(()=>{frame=0;refresh();});
  }
  const mutations=new MutationObserver(schedule);
  mutations.observe(surface,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:["hidden","class","style","inert"]});
  refresh();

  // A real scroller below the finger may consume this delta. Do not let a
  // vertical touch escape a result boundary into the root/visual viewport.
  // Reading current geometry also covers an IME result change between frames.
  function canScroll(target:Element,dy:number){
    for(let element:Element|null=target;element&&element!==surface;element=element.parentElement){
      if(!(element instanceof HTMLElement))continue;
      const max=range(element);
      if(max<=tolerance||!/auto|scroll/.test(getComputedStyle(element).overflowY))continue;
      if(dy<0&&element.scrollTop<max-tolerance||dy>0&&element.scrollTop>tolerance)return true;
    }
    return false;
  }
  function start(event:TouchEvent){
    gesture=undefined;
    if(event.touches.length!==1)return;
    const target=elementOf(event.target);
    if(!target||!surface.contains(target)||target.closest("[inert],input,textarea,select,[contenteditable],[role=slider],canvas,video,.pos-sheet-grip"))return;
    // Nested modal/sheet, or an actual text selection, owns its own contact.
    const dialog=target.closest("dialog[open]");
    if(dialog&&dialog!==surface&&!dialog.contains(surface))return;
    const selection=window.getSelection();
    if(selection&&!selection.isCollapsed&&selection.toString())return;
    const touch=event.touches[0];
    refresh();
    gesture={id:touch.identifier,target,x:touch.clientX,y:touch.clientY,lastY:touch.clientY};
  }
  function move(event:TouchEvent){
    const g=gesture,touch=event.touches[0];
    if(!g||event.touches.length!==1||touch.identifier!==g.id||!surface.contains(g.target)){gesture=undefined;return;}
    const dx=touch.clientX-g.x,dy=touch.clientY-g.y,step=touch.clientY-g.lastY;
    g.lastY=touch.clientY;
    if(!g.axis){
      if(Math.max(Math.abs(dx),Math.abs(dy))<7)return;
      if(Math.abs(dy)>Math.abs(dx)*1.15)g.axis="vertical";
      else if(Math.abs(dx)>Math.abs(dy)*1.15)g.axis="horizontal";
      else return;
    }
    // Horizontal row actions and app Back still own their normal gestures.
    if(g.axis!=="vertical"||!step)return;
    if(!canScroll(g.target,step)&&event.cancelable)event.preventDefault();
  }
  function end(){gesture=undefined;}
  surface.addEventListener("touchstart",start,{capture:true,passive:true});
  surface.addEventListener("touchmove",move,{capture:true,passive:false});
  surface.addEventListener("touchend",end,{capture:true,passive:true});
  surface.addEventListener("touchcancel",end,{capture:true,passive:true});
  return ()=>{
    disposed=true;end();cancelAnimationFrame(frame);mutations.disconnect();resize?.disconnect();
    for(const element of observed)if(element.matches(resultSelector))element.removeAttribute(scrollable);
    surface.removeEventListener("touchstart",start,true);
    surface.removeEventListener("touchmove",move,true);
    surface.removeEventListener("touchend",end,true);
    surface.removeEventListener("touchcancel",end,true);
  };
}
