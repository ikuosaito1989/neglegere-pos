"use client";
import { createContext,useContext,useEffect,useRef,useState } from "react";
import { db,type Product } from "../lib/db";
import {logoutBlocked} from "../lib/logout-state";
import {capturePageLifecycle,pageLifecycleEnded} from "../lib/page-lifecycle";
import { remoteId,useShared } from "../lib/shared";
import {localShopSelectionStamp} from "../lib/shops";
import {aliasesFor,needsReading,readingSignature,type ProductReading,type ReadingFields} from "../lib/product-readings";

const EMPTY=new Map<string,ProductReading>();
export const ProductReadingContext=createContext<ReadonlyMap<string,ProductReading>>(EMPTY);
export function useProductReadings(){return useContext(ProductReadingContext);}

function scope(){
  if(typeof window==="undefined"||logoutBlocked())return undefined;
  const shared=useShared.getState();
  // clearSharedSelection deliberately stores ""; it is a local-shop marker,
  // not permission to fall through to a stale shared session.
  if(((localStorage.getItem("pos.remote")??sessionStorage.getItem("pos.remote"))||null)!==(remoteId??null))return undefined;
  if(remoteId){
    if(shared.active?.id!==remoteId || shared.error || localStorage.getItem("pos.sharedScopeBlocked:"+remoteId) || !(localStorage.getItem("pos.session")))return undefined;
    return JSON.stringify([db.name,remoteId,shared.active.role,localStorage.getItem("pos.session"),
      localStorage.getItem("pos.sharedScopeBlocked:"+remoteId)]);
  }
  return shared.archived?undefined:JSON.stringify([db.name,localShopSelectionStamp()]);
}

type PendingWorker={scope:string;worker:Worker;sequence:number;fail:Map<number,()=>void>};
function createWorker(s:string):PendingWorker{
  return {scope:s,worker:new Worker("/product-reading-worker.js"),sequence:0,fail:new Map()};
}
function stopWorker(entry?:PendingWorker){
  if(!entry)return;
  entry.worker.terminate();
  for(const reject of entry.fail.values())reject();
}
function requestRows(entry:PendingWorker,products:ReadingFields[]):Promise<ProductReading[]>{
  return new Promise((resolve,reject)=>{
    const id=++entry.sequence;
    const stop=()=>{entry.worker.removeEventListener("message",message);entry.worker.removeEventListener("error",error);entry.fail.delete(id);};
    const error=()=>{stop();reject(Error("読み辞書を利用できません"));};
    const message=(event:MessageEvent<{id:number;rows?:ProductReading[];error?:true}>)=>{
      if(event.data.id!==id)return;
      if(!event.data.rows){error();return;}
      stop();resolve(event.data.rows);
    };
    entry.fail.set(id,error);
    entry.worker.addEventListener("message",message);
    entry.worker.addEventListener("error",error);
    entry.worker.postMessage({id,products});
  });
}

/** Background derivation after an authorized catalog publication. A name/category
 * change, not a stock or price change, invalidates only that product. The map
 * is shared by all three pickers and never retained across auth scopes. */
export function useProductReadingPreparation(products:Product[]|undefined,allowed:boolean){
  const currentScope=allowed?scope():undefined;
  const runtime=useRef<PendingWorker|undefined>(undefined);
  const memory=useRef<{scope:string;rows:Map<string,ProductReading>;checked:boolean}|undefined>(undefined);
  const [published,setPublished]=useState<{scope:string;rows:ReadonlyMap<string,ProductReading>}>();
  useEffect(()=>{
    if(!currentScope){
      stopWorker(runtime.current);runtime.current=undefined;memory.current=undefined;
      let stopped=false;
      queueMicrotask(()=>{if(!stopped)setPublished(undefined);});
      return()=>{stopped=true;};
    }
    if(memory.current?.scope!==currentScope){
      stopWorker(runtime.current);runtime.current=undefined;
      memory.current={scope:currentScope,rows:new Map(),checked:false};
    }
    if(!products)return;
    const selectedDb=db,storeScope=currentScope,state=memory.current,cache=state.rows;
    let lifecycle=capturePageLifecycle();
    let cancelled=false;
    const valid=()=>!cancelled&&!pageLifecycleEnded(lifecycle)&&scope()===storeScope&&selectedDb===db;
    async function populate(){
      if(!valid())return;
      const byId=new Map(products!.filter(p=>!p.deleted&&needsReading(p)).map(p=>[p.id,p]));
      const persistentKeys=state.checked?[]:await selectedDb.productReadings.toCollection().primaryKeys();
      if(!valid())return;
      const stale=[...new Set([...cache.keys(),...persistentKeys])].filter(id=>!byId.has(id));
      const work=[...byId.values()].filter(p=>cache.get(p.id)?.signature!==readingSignature(p));
      if(!work.length&&!stale.length){state.checked=true;return;}
      for(const id of stale)cache.delete(id);
      // The old snapshot is safe while a name changes: aliasesFor validates
      // exact source spelling/category, even before the new generation finishes.
      if(stale.length){
        await selectedDb.transaction("rw",selectedDb.productReadings,selectedDb.products,async()=>{
          if(!valid())return;
          const still=await selectedDb.products.bulkGet(stale);
          if(!valid())return;
          await selectedDb.productReadings.bulkDelete(stale.filter((id,i)=>!still[i]||still[i]?.deleted||!needsReading(still[i]!)));
        });
      }
      if(!valid())return;
      state.checked=true;
      let changed=stale.length>0,lastPublication=Date.now();
      for(let offset=0;offset<work.length;offset+=500){
        if(!valid())return;
        const batch=work.slice(offset,offset+500);
        const saved=await selectedDb.productReadings.bulkGet(batch.map(p=>p.id));
        if(!valid())return;
        const missing:Product[]=[],ready:ProductReading[]=[];
        for(let i=0;i<batch.length;i++){
          const row=saved[i],p=batch[i];
          if(row?.signature===readingSignature(p))ready.push(row);
          else missing.push(p);
        }
        let built:ProductReading[]=[];
        if(missing.length&&typeof Worker!=="undefined"){
          const worker=runtime.current??(runtime.current=createWorker(storeScope));
          // Pass names/categories only; never photos, prices, notes or keys.
          built=await requestRows(worker,missing.map(({id,name,category})=>({id,name,category})));
        }
        if(!valid())return;
        if(built.length)await selectedDb.transaction("rw",selectedDb.products,selectedDb.productReadings,async()=>{
          if(!valid())return;
          const latest=await selectedDb.products.bulkGet(built.map(p=>p.id));
          if(!valid())return;
          await selectedDb.productReadings.bulkPut(built.filter((row,i)=>{
            const p=latest[i];
            return p&&!p.deleted&&readingSignature(p)===row.signature;
          }));
        });
        if(!valid())return;
        for(const row of [...ready,...built])cache.set(row.id,row);
        changed ||= ready.length+built.length>0;
        // Progressively publish on big stores rather than issuing a render
        // for every 500 rows. No search key triggers a dictionary conversion.
        if(changed&&Date.now()-lastPublication>450){
          setPublished({scope:storeScope,rows:new Map(cache)});
          lastPublication=Date.now();changed=false;
        }
        await new Promise(resolve=>setTimeout(resolve,0));
      }
      if(valid()&&changed)setPublished({scope:storeScope,rows:new Map(cache)});
    }
    let running=false;
    const start=()=>{if(running)return;running=true;lifecycle=capturePageLifecycle();void populate().catch(()=>{
      // A missing/unsupported offline dictionary never breaks literal search.
      // A next catalog publication or reconnect can retry the uncached aliases.
      if(valid()){stopWorker(runtime.current);runtime.current=undefined;}
    }).finally(()=>{running=false;});};
    const timer=setTimeout(start,100);
    window.addEventListener("online",start);
    window.addEventListener("pageshow",start);
    return()=>{cancelled=true;clearTimeout(timer);window.removeEventListener("online",start);window.removeEventListener("pageshow",start);};
  },[products,currentScope]);
  useEffect(()=>()=>{stopWorker(runtime.current);runtime.current=undefined;memory.current=undefined;},[]);
  return published&&published.scope===currentScope?published.rows:EMPTY;
}
export function readingAliases(cache:ReadonlyMap<string,ProductReading>){
  return (p:Product)=>aliasesFor(p,cache);
}
