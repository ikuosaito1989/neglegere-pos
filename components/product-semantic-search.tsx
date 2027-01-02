"use client";
import {useEffect,useMemo,useRef,useState} from "react";
import {Button} from "./button";
import type {Product} from "../lib/db";
import {RuriClient,ruriManualWorking} from "../lib/manual-ruri-client";
import {RURI_READY,RURI_REVISION,ruriReady,subscribeRuriBackgroundStop} from "../lib/manual-ruri-model";
import {ensureAutomaticRuri} from "../lib/ruri-background";
import {relatedProducts,semanticQueryAllowed,semanticText,semanticCategory,semanticVector,SEMANTIC_LIMIT} from "../lib/product-semantic";
import {useShared} from "../lib/shared";
import {authorizedCatalogScope} from "./use-product-catalog";
import {capturePageLifecycle,pageLifecycleEnded} from "../lib/page-lifecycle";

type Runtime={scope:string;vectors:Map<string,Float32Array>;client?:RuriClient;loaded:boolean;queue:Promise<void>;failed:boolean;epoch:number;generation:number};
const EMPTY:Product[]=[];
function close(runtime:Runtime){runtime.client?.close();runtime.client=undefined;runtime.loaded=false;}
function delay(ms:number){return new Promise<void>(resolve=>setTimeout(resolve,ms));}
function enqueue<T>(runtime:Runtime,valid:()=>boolean,action:(client:RuriClient)=>Promise<T>):Promise<T>{
 const operation=runtime.queue.then(async()=>{
  if(!valid())throw Error("cancelled");
  const client=runtime.client??(runtime.client=new RuriClient("background"));
  if(!runtime.loaded){await client.request({operation:"load",download:false});if(!valid()||runtime.client!==client)throw Error("cancelled");runtime.loaded=true;}
  if(!valid())throw Error("cancelled");
  return action(client);
 });
 runtime.queue=operation.then(()=>undefined,()=>undefined);
 return operation;
}
// Query candidates are always a separate, explicit search refinement. The
// primary list, item count, filters/bulk selection, scanner and checkout are
// unchanged. Per-mounted-catalog vectors stay in memory and never on disk.
export function useProductSemanticSearch(products:readonly Product[],query:string,ordinary:readonly Product[],enabled:boolean){
 const scope=enabled?authorizedCatalogScope():undefined;
 const runtime=useRef<Runtime|undefined>(undefined);
 const [revision,bump]=useState(0);
 const [published,publish]=useState<{scope:string;catalogVersion:number;products:readonly Product[];ordinary:readonly Product[];query:string;rows:Product[]}>();
 const catalogVersion=useShared(s=>s.catalogVersion);
 const catalogTexts=useMemo(()=>{
  if(!scope)return [];
  const active=products.filter(p=>!p.deleted);
  // Warm the distinct category vocabulary before individual names. Even a
  // large catalogue can offer broad category synonyms without 10k inference
  // calls; individual document vectors take priority once computed.
  const categories=[...new Set(active.map(semanticCategory).filter(Boolean))].slice(0,64);
  return [...new Set([...categories,...active.map(semanticText)])].slice(0,SEMANTIC_LIMIT).filter(Boolean);
 },[products,scope]);
 const canQuery=useMemo(()=>!!scope&&semanticQueryAllowed(query,products),[scope,query,products]);
 // Automatically acquire only once in the background once a real catalogue
 // is available. No model or worker work is part of initial page readiness.
 useEffect(()=>{
  if(!scope||!products.length)return;
  let stopped=false;
  const start=()=>{if(!stopped&&authorizedCatalogScope()===scope&&!document.hidden)void ensureAutomaticRuri().then(ready=>{if(ready&&!stopped)bump(n=>n+1);});};
  const timer=setTimeout(start,2000);
  const ready=()=>{if(!stopped)bump(n=>n+1);};
  window.addEventListener("online",start);window.addEventListener("pos-ruri-ready",ready);
  return()=>{stopped=true;clearTimeout(timer);window.removeEventListener("online",start);window.removeEventListener("pos-ruri-ready",ready);};
 },[scope,products.length]);
 useEffect(()=>{
  if(!scope)return;
  const state:Runtime={scope,vectors:new Map(),loaded:false,queue:Promise.resolve(),failed:false,epoch:0,generation:0};runtime.current=state;
  const stop=()=>{state.epoch++;close(state);state.vectors.clear();};
  const unsubscribe=subscribeRuriBackgroundStop(stop);
  const storage=(event:StorageEvent)=>{if(authorizedCatalogScope()!==scope)stop();else if(event.key===RURI_READY){stop();bump(n=>n+1);}};
  const unsubscribeShared=useShared.subscribe(()=>{if(authorizedCatalogScope()!==scope)stop();});
  const hide=()=>{stop();if(!document.hidden)bump(n=>n+1);};
  window.addEventListener("storage",storage);window.addEventListener("pagehide",stop);window.addEventListener("pageshow",hide);
  document.addEventListener("visibilitychange",hide);
  return()=>{stop();unsubscribe();unsubscribeShared();window.removeEventListener("storage",storage);window.removeEventListener("pagehide",stop);window.removeEventListener("pageshow",hide);document.removeEventListener("visibilitychange",hide);if(runtime.current===state)runtime.current=undefined;};
 },[scope]);
 useEffect(()=>{
  const state=runtime.current;
  if(!scope||state?.scope!==scope)return;
  const generation=++state.generation;
  if(!products.length){close(state);state.vectors.clear();return;}
  const lifecycle=capturePageLifecycle(),epoch=state.epoch;let cancelled=false;
  const valid=()=>!cancelled&&state.epoch===epoch&&!ruriManualWorking()&&useShared.getState().catalogVersion===catalogVersion&&!document.hidden&&!pageLifecycleEnded(lifecycle)&&runtime.current===state&&authorizedCatalogScope()===scope&&localStorage.getItem(RURI_READY)===RURI_REVISION;
  const batchTexts=catalogTexts;
  // Delete old names/categories immediately. Stock-only edits preserve the
  // same vectors; a deleted item no longer participates in scoring.
  const texts=new Set(batchTexts);for(const text of state.vectors.keys())if(!texts.has(text))state.vectors.delete(text);
  const normal=new Set(ordinary.map(p=>p.id));
  async function run(){
   if(state!.failed||!await ruriReady()||!valid())return;
   let q:Float32Array|undefined;
   if(canQuery){
    const reply=await enqueue(state!,valid,c=>c.request({operation:"embed",texts:[query.trim()],document:false}));
    q=semanticVector(reply.vectors?.[0]);if(!q)throw Error("vector");
    if(valid())publish({scope:scope!,catalogVersion,products,ordinary,query,rows:relatedProducts(products,normal,state!.vectors,q)});
   }
   // Up to four fixed-length strings per worker request, with regular
   // foreground yields. Only name/category text is sent to the local worker.
   // Prefer explicit query work; an idle/no-query screen progressively warms
   // a bounded catalogue. No synchronous 10k inference or UI wait.
   const missing=batchTexts.filter(text=>!state!.vectors.has(text)).slice(0,canQuery?160:96);
   const deadline=performance.now()+(canQuery?14000:8000);
   let last=performance.now();
   for(let i=0;i<missing.length;i+=4){
    if(!valid()||performance.now()>deadline)break;
    const texts=missing.slice(i,i+4);
    const reply=await enqueue(state!,valid,c=>c.request({operation:"embed",texts,document:true}));
    if(!valid())return;
    if(reply.vectors?.length!==texts.length)throw Error("vector");
    for(let j=0;j<texts.length;j++){
     const v=semanticVector(reply.vectors[j]);if(!v)throw Error("vector");
     state!.vectors.set(texts[j],v);
    }
    // A stock update or new query cannot publish an older result. A related
    // candidate is never selected automatically or included in bulk actions.
    if(q&&performance.now()-last>=500){publish({scope:scope!,catalogVersion,products,ordinary,query,rows:relatedProducts(products,normal,state!.vectors,q)});last=performance.now();}
    await delay(80);
   }
   if(q&&valid())publish({scope:scope!,catalogVersion,products,ordinary,query,rows:relatedProducts(products,normal,state!.vectors,q)});
   if(valid())close(state!); // release the ONNX model after indexing/search.
  }
  // Don't warm while an identifier/IME transient query is active.
  if(query.trim()&&!canQuery){void state.queue.then(()=>{if(runtime.current===state&&state.generation===generation)close(state);});return;}
  const timer=setTimeout(()=>{void run().catch(()=>{if(valid()){state.failed=true;close(state);state.vectors.clear();publish(undefined);}});},canQuery?500:2500);
  return()=>{cancelled=true;clearTimeout(timer);void state.queue.then(()=>{if(runtime.current===state&&state.generation===generation)close(state);});};
 },[scope,products,ordinary,query,canQuery,revision,catalogVersion,catalogTexts]);
 if(!scope||!canQuery||published?.scope!==scope||published.catalogVersion!==catalogVersion||published.query!==query||published.products!==products||published.ordinary!==ordinary||authorizedCatalogScope()!==scope)return EMPTY;
 // Manual removal clears the ready marker synchronously before the next render.
 if(ruriManualWorking()||localStorage.getItem(RURI_READY)!==RURI_REVISION)return EMPTY;
 return published.rows;
}

export function RelatedProductResults({rows,choose}:{rows:readonly Product[];choose:(name:string)=>void}){
 const scope=authorizedCatalogScope(),version=useShared(s=>s.catalogVersion);
 if(!rows.length||!scope)return null;
 return <section className="stack" aria-label="意味が近い商品の候補">
   <small>意味が近い商品の候補（準備済みの商品）</small>
   {rows.map(p=><Button key={p.id} type="button" variant="outline" onClick={()=>{if(authorizedCatalogScope()===scope&&useShared.getState().catalogVersion===version&&localStorage.getItem(RURI_READY)===RURI_REVISION)choose(p.name);}} aria-label={p.name+"を検索"}>{p.name}{p.category&&<small>{p.category}</small>}</Button>)}
 </section>;
}
