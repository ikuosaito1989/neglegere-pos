"use client";
import {useRef,useState,useLayoutEffect} from "react";
import {captureBackListGeometry,registerBackListWitness} from "../lib/back-drag-presentation";
import {db} from "../lib/db";
import {remoteId,useShared} from "../lib/shared";
import {currentShopId,localShopSelectionStamp,sharedDestination} from "../lib/shops";
import {capturePageLifecycle,pageLifecycleEnded} from "../lib/page-lifecycle";

type Geometry=NonNullable<ReturnType<typeof captureBackListGeometry>>;
type Capture={geometry:Geometry;node:HTMLElement;scope:()=>boolean;scroll:HTMLElement|null;top:number};
function authorization(publicContent:boolean){
  const database=db,store=remoteId,shop=currentShopId,stamp=localShopSelectionStamp(),token=localStorage.getItem("pos.session"),selection=localStorage.getItem("pos.remote")??sessionStorage.getItem("pos.remote"),role=useShared.getState().active?.role,lifecycle=capturePageLifecycle();
  return ()=>{
    if(pageLifecycleEnded(lifecycle)||document.hidden)return false;
    if(publicContent)return true;
    if(database!==db||store!==remoteId||shop!==currentShopId||stamp!==localShopSelectionStamp()||token!==localStorage.getItem("pos.session")||selection!==(localStorage.getItem("pos.remote")??sessionStorage.getItem("pos.remote")))return false;
    if(!store)return !sharedDestination(shop);
    const s=useShared.getState();
    return Boolean(token&&role&&s.active?.id===store&&s.active.role===role&&s.account?.stores.some(row=>row.id===store&&row.role===role)&&
      navigator.onLine&&!s.offline&&!s.error&&!s.syncError&&!s.pendingCount&&!s.syncingInitial);
  };
}
function scrollContainer(node:HTMLElement){
  for(let el=node.parentElement;el&&el!==document.body;el=el.parentElement){
    if(/^(auto|scroll|overlay)$/.test(getComputedStyle(el).overflowY)&&el.scrollHeight>el.clientHeight)return el;
  }
  return null;
}
/** Retain exactly the already-mounted preceding screen, never render a copy.
 * capture() is called after successful preparation and just before the state
 * transition. The detail is the immediate sibling marked data-back-retained-front.
 * Invalidation never exposes a former actor, store, route or cached snapshot.
 * Public-only information may opt out of store authorization, not lifecycle. */
export function useRetainedBackScreen<T extends HTMLElement=HTMLDivElement>(active:boolean,allowed:()=>boolean=()=>true,publicContent=false){
  const ref=useRef<T>(null),captureRef=useRef<Capture|undefined>(undefined),wasActive=useRef(false),latestAllowed=useRef(allowed);
  const [record,setRecord]=useState<Capture>();
  useLayoutEffect(()=>{latestAllowed.current=allowed;},[allowed]);
  function capture(){
    if(active)return;
    const node=ref.current,geometry=captureBackListGeometry(node);
    const scope=authorization(publicContent);
    if(!node||!geometry||!scope()||!latestAllowed.current()){captureRef.current=undefined;setRecord(undefined);return;}
    const scroll=scrollContainer(node),next={node,geometry,scope,scroll,top:scroll?.scrollTop??window.scrollY};
    captureRef.current=next;setRecord(next);
  }
  useLayoutEffect(()=>{
    if(!active){
      const prior=captureRef.current;
      if(wasActive.current&&prior?.scope()&&prior.node===ref.current&&latestAllowed.current()){
        if(prior.scroll?.isConnected)prior.scroll.scrollTo({top:prior.top,behavior:"instant"});
        else window.scrollTo({top:prior.top,behavior:"instant"});
      }
      wasActive.current=false;captureRef.current=undefined;return;
    }
    wasActive.current=true;
    if(!record||record!==captureRef.current||record.node!==ref.current)return;
    const retainedRecord=record;
    const valid=()=>retainedRecord===captureRef.current&&retainedRecord.node===ref.current&&retainedRecord.scope()&&latestAllowed.current();
    const unregister=registerBackListWitness(retainedRecord.node,valid);
    function invalidate(){
      if(valid())return;
      captureRef.current=undefined;
      retainedRecord.node.removeAttribute("data-back-retained");
      unregister();
      queueMicrotask(()=>setRecord(previous=>previous===retainedRecord?undefined:previous));
    }
    const unsubscribe=useShared.subscribe(invalidate);
    window.addEventListener("storage",invalidate);window.addEventListener("pagehide",invalidate);
    window.addEventListener("offline",invalidate);document.addEventListener("visibilitychange",invalidate);
    invalidate();
    return()=>{unregister();unsubscribe();window.removeEventListener("storage",invalidate);window.removeEventListener("pagehide",invalidate);
      window.removeEventListener("offline",invalidate);document.removeEventListener("visibilitychange",invalidate);};
  },[active,record]);
  return {capture,props:{ref,hidden:active,inert:active,"data-back-retained-pane":"","data-back-retained":active&&record?JSON.stringify(record.geometry):undefined}};
}
