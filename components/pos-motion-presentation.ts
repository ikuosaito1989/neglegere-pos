"use client";
import { useLayoutEffect } from "react";
import { motionEnabled, nativeVisual, type MotionHandle } from "../lib/pos-motion";
import {detailMotionSeconds,detailMotionEase} from "../lib/motion-timing";

type Node=HTMLElement|SVGElement;
const control='button,a,summary,input:is([type=button],[type=submit],[type=reset]),[role=button]';
const loops=".pos-skeleton,img[data-skeleton-image=loading],.clearable-spinner,.pull-refresh[data-refreshing] svg,.searchFrame,.loading-track[data-indeterminate] .loading-fill,.help-typing span";
const oneShot=".quantity,.notification-toast svg,.scanSheet,.help-typing,.help-detail [data-focused-refund],dialog[open]:not([data-sheet-panel],.pos-help-dialog,.pos-manual-dialog,.help-detail,.customer-view,.print-product-picker,.role-guide)";
const dynamic=".loading-fill,.first-guide-progress>span,.aim,.searchFrame";
const eligible=loops+","+oneShot+","+dynamic;
const active=new Map<Node,Map<string,MotionHandle>>();
const targets=new WeakMap<Node,Map<string,string>>();
const seen=new WeakSet<Node>();
let users=0, dispose:(()=>void)|undefined;
function isNode(e:Element):e is Node{return e instanceof HTMLElement||e instanceof SVGElement;}
function stop(node:Node,name?:string){
  const entries=active.get(node);if(!entries)return;
  if(name){entries.get(name)?.cancel();entries.delete(name);}else{for(const e of entries.values())e.cancel();entries.clear();}
  if(!entries.size)active.delete(node);
}
function play(node:Node,property:string,keys:string[]|number[],duration:number,
    options:{repeat?:number;repeatType?:"reverse";delay?:number;times?:number[];ease?:"linear"|"easeOut"|"easeInOut"|[number,number,number,number];pseudoElement?:string;restore?:boolean}={}){
  stop(node,property);
  const before=node.style.getPropertyValue(property),priority=node.style.getPropertyPriority(property);
  const effect=nativeVisual(node,property,keys,{duration,...options,onComplete:()=>{
    if(active.get(node)?.get(property)!==effect)return;
    if(options.pseudoElement)effect?.cancel();
    active.get(node)?.delete(property);if(!active.get(node)?.size)active.delete(node);
    // The final state remains CSS/React's, not a lingering animation value.
    if(options.restore){
      if(before)node.style.setProperty(property,before,priority);else node.style.removeProperty(property);
    }
  }});
  if(effect){let entries=active.get(node);if(!entries){entries=new Map();active.set(node,entries);}entries.set(property,effect);}
}
function update(node:Node,property:string,target:string,duration:number,initial?:string){
  let values=targets.get(node);if(!values){values=new Map();targets.set(node,values);}
  const old=values.get(property);values.set(property,target);
  if(!target){stop(node,property);values.delete(property);return;}
  if(old===target||(!old&&!initial))return;
  const from=active.get(node)?.has(property)?getComputedStyle(node).getPropertyValue(property):old??initial!;
  if(from!==target)play(node,property,[from,target],duration);
}
function startLoop(node:Node){
  if(!motionEnabled()||!node.isConnected||!node.matches(loops))return;
  if(node.matches(".pos-skeleton,img[data-skeleton-image=loading]"))play(node,"background-position",["-100% 0","220% 0"],1.65,{repeat:Infinity,delay:.3,ease:"linear"});
  else if(node.matches(".clearable-spinner,.pull-refresh[data-refreshing] svg"))play(node,"rotate",["0deg","360deg"],.8,{repeat:Infinity,ease:"linear"});
  else if(node.matches(".searchFrame"))play(node,"transform",["scale(.556)","scale(1)"],1,{repeat:Infinity,repeatType:"reverse",ease:"easeInOut"});
  else if(node.matches(".loading-track[data-indeterminate] .loading-fill"))play(node,"transform",["translateX(-20%)","translateX(185%)"],1.5,{repeat:Infinity,repeatType:"reverse",ease:"easeInOut"});
  else if(node.matches(".help-typing span")){
    const delay=Array.from(node.parentElement?.children??[]).indexOf(node)*.15;
    play(node,"transform",["translateY(0px)","translateY(-4px)","translateY(0px)","translateY(0px)"],1.2,{times:[0,.3,.6,1],repeat:Infinity,delay,ease:"easeInOut"});
    play(node,"opacity",[.45,1,.45,.45],1.2,{times:[0,.3,.6,1],repeat:Infinity,delay,ease:"easeInOut"});
  }
}
function install(){
  const root=document.documentElement,loopNodes=new Set<Node>(),visibleLoops=new Set<Node>();
  root.setAttribute("data-pos-motion-present","");
  const io=typeof IntersectionObserver==="function"?new IntersectionObserver(entries=>{
    for(const entry of entries){const node=entry.target;if(!isNode(node))continue;if(entry.isIntersecting){visibleLoops.add(node);startLoop(node);}else {visibleLoops.delete(node);stop(node);}}
  }):undefined;
  const styleObserver=new MutationObserver(records=>{for(const record of records){const n=record.target;if(n instanceof HTMLElement&&n.isConnected&&n.matches(dynamic))visit(n);}});
  const observedStyle=new Set<Node>();
  function remove(node:Node){if(observedStyle.delete(node)){styleObserver.disconnect();for(const current of observedStyle)if(current.isConnected)styleObserver.observe(current,{attributes:true,attributeFilter:["style"]});}stop(node);io?.unobserve(node);loopNodes.delete(node);visibleLoops.delete(node);seen.delete(node);targets.delete(node);}
  function visit(node:Node,replay=false){
    if(!node.isConnected||node.closest("[data-back-chrome-render]"))return;
    if(node.matches(dynamic)&&!observedStyle.has(node)){observedStyle.add(node);styleObserver.observe(node,{attributes:true,attributeFilter:["style"]});}
    if(node.matches(loops)&&!loopNodes.has(node)){loopNodes.add(node);if(io)io.observe(node);else{visibleLoops.add(node);startLoop(node);}}
    if(!node.matches(loops)&&loopNodes.has(node)){io?.unobserve(node);loopNodes.delete(node);visibleLoops.delete(node);stop(node,"transform");stop(node,"background-position");stop(node,"rotate");stop(node,"opacity");}
    if(node.matches("dialog:not([open])")){seen.delete(node);stop(node,"transform");}
    if(replay&&node.matches(oneShot))seen.add(node);
    if(node.matches(oneShot)&&!seen.has(node)&&!replay){
      seen.add(node);
      if(node.matches(".quantity,.notification-toast svg"))play(node,"scale",[.8,1.18,1],.25,{times:[0,.55,1],restore:true});
      else if(node.matches(".help-detail [data-focused-refund]"))play(node,"box-shadow",[`0 0 0 3px ${getComputedStyle(node).getPropertyValue("--brand-ink").trim()}`,"0 0 0 3px transparent"],1.5,{restore:true});
      else if(node.matches(".help-typing")){play(node,"transform",["translateY(5px)","translateY(0px)"],.14,{restore:true});play(node,"opacity",[.5,1],.14,{restore:true});}
      else if(node.matches(".thread-drawer"))play(node,"transform",["translateX(-100%)","translateX(0%)"],detailMotionSeconds,{restore:true,ease:detailMotionEase});
      else if(node.matches(".scanSheet"))play(node,"transform",["translateY(26px)","translateY(0px)"],detailMotionSeconds,{restore:true,ease:detailMotionEase});
      else if(node.matches("dialog[open]"))play(node,"transform",[`translateY(${node.matches(".shop-menu-panel")?24:26}px)`,"translateY(0px)"],detailMotionSeconds,{restore:true,ease:detailMotionEase});
    }
    if(node.matches(".loading-fill,.first-guide-progress>span")){
      if(node.matches(".loading-track[data-indeterminate] .loading-fill")){stop(node,"width");targets.get(node)?.delete("width");}
      else update(node,"width",node.style.width,node.matches(".loading-fill")?.2:.18);
    }
    if(node.matches(".aim")){
      for(const property of ["left","top","width","height","transform"])update(node,property,node.style.getPropertyValue(property),.14);
      if(!node.matches(".checkoutAim"))update(node,"opacity",node.matches(".found")?"1":"0",.14);
      else update(node,"background-color",node.matches(".found")?getComputedStyle(node).getPropertyValue("--camera-found").trim():"transparent",.14);
    }
    if(node.matches(".searchFrame:not(.checkoutSearchFrame)"))update(node,"opacity",node.getAttribute("data-found")==="true"?"0":"1",.16);
  }
  function scan(node:Element,initial=false){
    if(isNode(node)&&(node.matches(eligible)||node.matches("dialog")))visit(node,initial);
    for(const el of node.querySelectorAll(eligible))if(isNode(el))visit(el,initial);
  }
  const observer=new MutationObserver(records=>{
    for(const record of records){
      if(record.type==="childList"){
        for(const node of record.removedNodes)if(node instanceof Element&&!node.isConnected){
          if(isNode(node))remove(node);
          for(const child of node.querySelectorAll(eligible))if(isNode(child))remove(child);
          // Closed/unmatched descendants may still have transient effects.
          for(const target of active.keys())if(node.contains(target))remove(target);
        }
        for(const node of record.addedNodes)if(node instanceof Element)scan(node);
      }else if(record.target instanceof Element){
        const node=record.target;
        if(isNode(node)&&(node.matches(eligible)||node.matches("dialog")||loopNodes.has(node)))visit(node);
        if(record.attributeName==="data-refreshing"||record.attributeName==="data-indeterminate")scan(node);
      }
    }
  });
  observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:["open","class","data-found","data-skeleton-image","data-refreshing","data-indeterminate","data-focused-refund"]});
  // Press feedback uses the existing touch candidate and actual control. Mouse
  // and keyboard maintain native semantics; no synthetic action is dispatched.
  let pressed:Node|undefined,pressPoint:{x:number;y:number;id:number}|undefined;
  function press(node:Node,down:boolean){
    if(!motionEnabled()||node.matches(":disabled,[aria-disabled=true]"))return;
    const css=getComputedStyle(node);
    const scale=css.getPropertyValue("--control-press-scale").trim()||".95";
    const filter=css.getPropertyValue("--control-press-filter").trim()||"brightness(.85)";
    const startScale=active.get(node)?.has("scale")?css.scale:down?"1":scale;
    const startFilter=active.get(node)?.has("filter")?css.filter:down?"brightness(1)":filter;
    if(scale!=="1")play(node,"scale",[startScale,down?scale:"1"],.09,{restore:true});
    if(filter!=="none")play(node,"filter",[startFilter,down?filter:"brightness(1)"],.09,{restore:true});
  }
  function release(){if(pressed){press(pressed,false);pressed=undefined;}pressPoint=undefined;}
  function down(e:PointerEvent){
    release();
    if(!e.isPrimary||e.button!==0||!(e.target instanceof Element))return;
    const node=e.target.closest(control);if(node&&isNode(node)){pressed=node;pressPoint={x:e.clientX,y:e.clientY,id:e.pointerId};press(node,true);}
  }
  function toggle(e:Event){
    const n=e.target;if(!(n instanceof HTMLInputElement)||n.type!=="checkbox")return;
    const from=active.get(n)?.has("transform")?getComputedStyle(n,"::before").transform:n.checked?"translateX(0px)":"translateX(14px)";
    play(n,"transform",[from,n.checked?"translateX(14px)":"translateX(0px)"],.16,{pseudoElement:"::before"});
  }
  const listeners=new AbortController(),signal=listeners.signal;
  window.addEventListener("pointerdown",down,{capture:true,passive:true,signal});
  for(const name of ["pointerup","pointercancel","lostpointercapture","blur"])window.addEventListener(name,release,{capture:true,passive:true,signal});
  window.addEventListener("pointermove",e=>{if(pressPoint&&e.pointerId===pressPoint.id&&Math.max(Math.abs(e.clientX-pressPoint.x),Math.abs(e.clientY-pressPoint.y))>8)release();},{capture:true,passive:true,signal});
  window.addEventListener("keydown",e=>{
    if(e.repeat||!(e.key==="Enter"||e.key===" ")||!(e.target instanceof Element))return;
    const node=e.target.closest(control);if(node&&isNode(node)){release();pressed=node;press(node,true);}
  },{capture:true,signal});
  window.addEventListener("keyup",e=>{if(e.key==="Enter"||e.key===" ")release();},{capture:true,signal});
  document.addEventListener("change",toggle,{capture:true,signal});
  function visibility(){
    if(!motionEnabled()){for(const node of active.keys())stop(node);pressed=undefined;pressPoint=undefined;}
    else for(const node of visibleLoops)if(node.isConnected&&node.getClientRects().length)startLoop(node);
  }
  const media=matchMedia("(prefers-reduced-motion: reduce)");
  media.addEventListener("change",visibility);document.addEventListener("visibilitychange",visibility,{signal});
  scan(document.body,true);
  return()=>{observer.disconnect();styleObserver.disconnect();observedStyle.clear();io?.disconnect();listeners.abort();media.removeEventListener("change",visibility);for(const node of active.keys())stop(node);loopNodes.clear();root.removeAttribute("data-pos-motion-present");};
}
/** The main POS, native bundle, and direct AI/manual URLs share one owner.
 * No animation controller is installed on the marketing LP. */
export function usePosMotionPresentation(){
  useLayoutEffect(()=>{
    if(++users===1)dispose=install();
    return()=>{if(--users===0){dispose?.();dispose=undefined;}};
  },[]);
}
