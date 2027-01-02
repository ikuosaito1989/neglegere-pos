"use client";
import {useCallback,useEffect,useLayoutEffect,useRef,useState} from "react";
import {native} from "../lib/platform";
import {getPageScrollPosition,scrollToPagePosition} from "../lib/scroll";
import {makeNativeCheckpoint,nativeResumeDecision,nativeResumeSameScope,nativeResumeScope,persistNativeResume,readNativeLaunch,type NativeProductView,type NativeSalesView,type NativeResumeCheckpoint} from "../lib/native-resume";
import {useShared} from "../lib/shared";
import {logoutBlocked,logoutEvent} from "../lib/logout-state";
import {topOpenDialog} from "../lib/back-gesture";
import {useLoading} from "../lib/loading";

export type NativeRestore={snapshot:NativeResumeCheckpoint;finish:()=>void};
type View={tab:number;ready:boolean;product?:NativeProductView;sales?:NativeSalesView;witness?:NativeResumeCheckpoint};
let currentView:View|undefined;
let scheduleView=()=>{};
/** Only a committed root component publishes restorable view state. A
 * checkout, detail, preview, or dialog does not publish its draft/IDs. */
export function useNativeResumeView(tab:number,ready:boolean,restore?:NativeRestore,product?:NativeProductView,sales?:NativeSalesView){
  const productKey=native&&product?JSON.stringify(product):undefined,salesKey=native&&sales?JSON.stringify(sales):undefined;
  useLayoutEffect(()=>{
    if(!native)return;
    const view:View={tab,ready,product:productKey?JSON.parse(productKey):undefined,sales:salesKey?JSON.parse(salesKey):undefined,witness:makeNativeCheckpoint(tab,0)};
    currentView=view;scheduleView();
    return()=>{if(currentView===view)currentView=undefined;};
  },[tab,ready,productKey,salesKey]);
  useLayoutEffect(()=>{
    if(!native||!ready||!restore||restore.snapshot.tab!==tab||nativeResumeDecision(restore.snapshot)!=="ready")return;
    // The component's actual authorized rows are present. Do not animate a
    // cold-start restore or apply it again after the first user interaction.
    scrollToPagePosition(restore.snapshot.top);
    restore.finish();
  },[tab,ready,restore]);
}
export function useNativeLaunch(){
  const [launch,setLaunch]=useState(readNativeLaunch);
  const [finished,setFinished]=useState(false);
  const [settled,setSettled]=useState<number>();
  const saved=launch?.saved;
  const decision=saved?nativeResumeDecision(saved):"reject";
  const desired=launch?(decision==="reject"?2:saved!.tab):undefined;
  const initialTab=settled??desired;
  const finish=useCallback(()=>setFinished(true),[]);
  // Adjust startup state during render, not an effect-induced frame. This
  // choice is frozen once verification resolves; later warm sync cannot
  // silently select a different tab.
  if(launch&&settled===undefined&&decision!=="waiting")setSettled(desired??2);
  useEffect(()=>{
    if(!launch)return;
    // The selected state lives only in this startup hook; do not retain an
    // old protected search in the platform adapter after an account changes.
    if(native)native.resumeCheckpoint=undefined;
    if(decision==="reject"){
      persistNativeResume(undefined);
      try{localStorage.setItem("pos.tab","2");}catch{}
    }
    if(settled!==undefined&&(finished||decision==="reject")){
      let cancelled=false;
      queueMicrotask(()=>{if(!cancelled)setLaunch(undefined);});
      return()=>{cancelled=true;};
    }
  },[launch,decision,finished,settled]);
  // Keep the initial tab fixed once authorized; an ordinary background sync
  // must not select a different tab again after startup.
  const restore:NativeRestore|undefined=!finished&&saved&&decision==="ready"?{snapshot:saved,finish}:undefined;
  const waiting=!!saved&&!finished&&decision==="waiting";
  return {initialTab,restore,waiting,finish,finished:finished||!saved||decision==="reject",launch};
}
/** A warm app resume does not apply a checkpoint; the mounted screen keeps its
 * existing DOM, query, draft and position. Record a safe entry while foreground
 * and again on background, so an OS eviction can restart without replay. */
export function useNativeCheckpoint(tab:number,ready:boolean,launch:ReturnType<typeof useNativeLaunch>){
  const latest=useRef({tab,ready,launch});
  const last=useRef<NativeResumeCheckpoint|undefined>(launch.restore?.snapshot);
  const previousKey=useRef<string|undefined>(undefined);
  useLayoutEffect(()=>{
    latest.current={tab,ready,launch};
    if(launch.restore&&nativeResumeDecision(launch.restore.snapshot)==="ready"&&!last.current)last.current=launch.restore.snapshot;
    if(ready&&tab===2&&launch.restore?.snapshot.tab===2)launch.finish();
    scheduleView();
  },[tab,ready,launch]);
  useEffect(()=>{
    if(!native)return;
    let timer=0;
    function capture(force=false){
      clearTimeout(timer);timer=0;
      const {tab,ready,launch}=latest.current;
      // Never overwrite a still-pending cold checkpoint with a skeleton.
      if(!launch.finished)return;
      const scope=nativeResumeScope();
      if(!scope){
        if(last.current||logoutBlocked()||useShared.getState().error||useShared.getState().offline){
          last.current=undefined;previousKey.current=undefined;persistNativeResume(undefined);
        }
        return;
      }
      if(!ready)return;
      const main=document.querySelector<HTMLElement>("body > main");
      if(!main||main.hasAttribute("data-shop-initial"))return;
      const view=currentView;
      const interactiveRoot=view?.tab===tab&&view.ready&&!!view.witness&&nativeResumeSameScope(view.witness,scope)&&!main.hasAttribute("inert")&&!topOpenDialog()&&!useLoading.getState().operations.length;
      // For any deeper or unsafe screen, retain the most recent safe root of
      // this tab and scope. If none exists, restore only the ordinary entry.
      let next=interactiveRoot?makeNativeCheckpoint(tab,getPageScrollPosition(),view.product,view.sales):undefined;
      if(!next){
        const prior=last.current;
        next=prior?.tab===tab&&nativeResumeSameScope(prior,scope)?{...prior,at:Date.now()}:makeNativeCheckpoint(tab,0);
      }
      if(!next)return;
      const key=JSON.stringify({...next,at:0});
      if(key===previousKey.current&&!force)return;
      last.current=next;previousKey.current=key;persistNativeResume(next);
    }
    function schedule(){clearTimeout(timer);timer=window.setTimeout(()=>capture(),350);}
    function background(){capture(true);}
    function visibility(){if(document.hidden)background();}
    function interact(){
      if(!latest.current.launch.finished)latest.current.launch.finish();
      else capture(); // Preserve the real preceding list before a tap opens a detail.
      schedule();
    }
    function scopeChanged(){
      if(logoutBlocked()||last.current&&!nativeResumeSameScope(last.current,nativeResumeScope())){
        last.current=undefined;previousKey.current=undefined;persistNativeResume(undefined);
      }
      schedule();
    }
    scheduleView=schedule;
    const unsubscribe=useShared.subscribe((next,previous)=>{
      if(next.active?.id!==previous.active?.id||next.active?.role!==previous.active?.role||next.error!==previous.error||next.offline!==previous.offline||next.pendingCount!==previous.pendingCount)scopeChanged();
    });
    document.addEventListener("scroll",schedule,{capture:true,passive:true});
    document.addEventListener("input",schedule,{capture:true,passive:true});
    document.addEventListener("change",schedule,{capture:true,passive:true});
    document.addEventListener("click",schedule,{capture:true,passive:true});
    window.addEventListener("pointerdown",interact,{capture:true,passive:true});
    window.addEventListener("touchstart",interact,{capture:true,passive:true});
    window.addEventListener("keydown",interact,true);
    window.addEventListener("pos:native-background",background);
    window.addEventListener("pagehide",background);
    window.addEventListener("storage",scopeChanged);
    window.addEventListener(logoutEvent,scopeChanged);
    document.addEventListener("visibilitychange",visibility);
    schedule();
    return()=>{
      clearTimeout(timer);unsubscribe();scheduleView=()=>{};
      document.removeEventListener("scroll",schedule,true);
      document.removeEventListener("input",schedule,true);
      document.removeEventListener("change",schedule,true);
      document.removeEventListener("click",schedule,true);
      window.removeEventListener("pointerdown",interact,true);
      window.removeEventListener("touchstart",interact,true);
      window.removeEventListener("keydown",interact,true);
      window.removeEventListener("pos:native-background",background);
      window.removeEventListener("pagehide",background);
      window.removeEventListener("storage",scopeChanged);
      window.removeEventListener(logoutEvent,scopeChanged);
      document.removeEventListener("visibilitychange",visibility);
    };
  },[]);
}
