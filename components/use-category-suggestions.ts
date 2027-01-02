"use client";
import {useEffect,useRef,useState} from "react";
import {RuriClient,ruriManualWorking} from "../lib/manual-ruri-client";
import {RURI_READY,RURI_REVISION,ruriReady,subscribeRuriBackgroundStop} from "../lib/manual-ruri-model";
import {capturePageLifecycle,pageLifecycleEnded} from "../lib/page-lifecycle";
import {categorySemanticQueryAllowed,categorySemanticResult} from "../lib/product-category-ruri";
import type {DefaultProductCategory} from "../lib/product-category-default";

type Runtime={id:string;scope:string;client?:RuriClient;loaded:boolean;epoch:number;generation:number;queue:Promise<void>;idle?:ReturnType<typeof setTimeout>};
type Publication={id:string;scope:string;name:string;choices:DefaultProductCategory[]};
const EMPTY:DefaultProductCategory[]=[];
function close(state:Runtime){clearTimeout(state.idle);state.idle=undefined;state.epoch++;state.client?.close();state.client=undefined;state.loaded=false;}
/** The user may ignore every result. This worker is cache-only and serialized;
 * changing the item/name, manually touching the category, leaving or removing
 * the model cannot apply a stale result. Published options are frozen while a
 * native select is open, so it never changes the available choices mid-pick. */
export function useCategorySuggestions(id:string|undefined,scope:string|undefined,name:string,enabled:boolean,scopeCurrent:(scope:string,id:string)=>boolean,apply:(id:string,scope:string,name:string,category:DefaultProductCategory)=>void){
  const runtime=useRef<Runtime|undefined>(undefined);
  const [published,publish]=useState<Publication>();
  const [revision,bump]=useState(0);
  useEffect(()=>{
    if(!enabled||!id||!scope)return;
    const state:Runtime={id,scope,loaded:false,queue:Promise.resolve(),epoch:0,generation:0};runtime.current=state;
    const stop=()=>close(state);
    const unsubscribe=subscribeRuriBackgroundStop(stop);
    const storage=(event:StorageEvent)=>{if(!scopeCurrent(scope,id)||event.key===RURI_READY)stop();};
    const visibility=()=>{if(document.hidden)stop();else bump(n=>n+1);};
    const ready=()=>bump(n=>n+1);
    window.addEventListener("storage",storage);window.addEventListener("pagehide",stop);
    window.addEventListener("blur",stop);window.addEventListener("pos-ruri-ready",ready);
    document.addEventListener("visibilitychange",visibility);
    return()=>{stop();unsubscribe();window.removeEventListener("storage",storage);window.removeEventListener("pagehide",stop);window.removeEventListener("blur",stop);window.removeEventListener("pos-ruri-ready",ready);document.removeEventListener("visibilitychange",visibility);if(runtime.current===state)runtime.current=undefined;};
  },[id,scope,enabled,scopeCurrent]);
  useEffect(()=>{
    const state=runtime.current;
    if(!enabled||!id||!scope||state?.id!==id||state.scope!==scope||!categorySemanticQueryAllowed(name))return;
    const generation=++state.generation,epoch=state.epoch,lifecycle=capturePageLifecycle();let cancelled=false;
    const valid=()=>!cancelled&&runtime.current===state&&state.epoch===epoch&&state.generation===generation&&!document.hidden&&!pageLifecycleEnded(lifecycle)&&!ruriManualWorking()&&scopeCurrent(scope,id)&&localStorage.getItem(RURI_READY)===RURI_REVISION;
    async function run(){
      const memory=(navigator as Navigator&{deviceMemory?:number}).deviceMemory;
      if(memory!==undefined&&memory<2||!valid()||!await ruriReady()||!valid())return;
      // Keep a single worker for the same draft/name edits. Never create
      // category-document vectors per query or start a model download.
      const work=state!.queue.then(async()=>{
        if(!valid())return;
        clearTimeout(state!.idle);state!.idle=undefined;
        const c=state!.client??(state!.client=new RuriClient("background"));
        const deadline=setTimeout(()=>{if(state!.client===c)close(state!);},6500);
        try{
          if(!state!.loaded){await c.request({operation:"load",download:false});if(state!.client!==c)return;state!.loaded=true;}
          if(!valid())return;
          const reply=await c.request({operation:"embed",texts:[name.trim()],document:false});
          if(valid()){
            const result=categorySemanticResult(reply.vectors?.[0]);
            publish({id:id!,scope:scope!,name,choices:result.choices});
            if(result.automatic)apply(id!,scope!,name,result.automatic);
          }
          if(state!.client===c)state!.idle=setTimeout(()=>{if(state!.client===c)close(state!);},8000);
        }finally{clearTimeout(deadline);}
      });
      state!.queue=work.then(()=>undefined,()=>undefined);
      await work;
    }
    const timer=setTimeout(()=>{void run().catch(()=>{if(valid())close(state);});},500);
    return()=>{cancelled=true;clearTimeout(timer);};
  },[id,scope,name,enabled,revision,scopeCurrent,apply]);
  return published&&published.id===id&&published.scope===scope&&published.name===name?published.choices:EMPTY;
}
