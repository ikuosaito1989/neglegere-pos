import Dexie from "dexie";
import { useEffect, useState } from "react";
import { useCartDrafts } from "../lib/cart-drafts";
import { db } from "../lib/db";
import { quickPreparationCurrent, readQuickSelection, type QuickSelection } from "../lib/quick-products";
import { quickProductWindow } from "../lib/quick-product-ranking";
import { useShared } from "../lib/shared";

const observedTables = ["products", "productImages", "settings", "sales", "saleItems", "sharedSync", "sharedCache"];

// The app owns this cache rather than the register tab. This lets another
// screen prepare the next register entry and invalidates the cached snapshot
// even when the register is not mounted.
export function useQuickPreparation(enabled: boolean, tab: number): QuickSelection | null | undefined {
  const {ready,scope,epoch}=useCartDrafts();
  const {active,account,offline,error,catalogVersion,pendingCount,syncError}=useShared();
  const [generation,setGeneration]=useState(0);
  const [resolved,setResolved]=useState<{key:string;tab:number;value:QuickSelection|null}>();
  const [day,setDay]=useState(()=>quickProductWindow(Date.now()).lastDay);
  const online=typeof navigator!=="undefined"&&navigator.onLine;
  const canRead=active?.role!=="cashier"&&Boolean(account?.stores.some(store=>store.id===active?.id&&store.role===active?.role));
  const key=JSON.stringify([enabled,ready,scope,epoch,active?.id,active?.role,offline,online,Boolean(error),canRead,catalogVersion,pendingCount,Boolean(syncError),day,generation]);

  useEffect(()=>{
    const prefixes=observedTables.map(table=>"idb://"+db.name+"/"+table+"/");
    const invalidate=()=>{setDay(quickProductWindow(Date.now()).lastDay);setGeneration(n=>n+1)};
    const mutation=(parts:Record<string,unknown>)=>{
      if(Object.keys(parts).some(part=>prefixes.some(prefix=>part.startsWith(prefix))))invalidate();
    };
    Dexie.on("storagemutated",mutation);
    // Recheck when another browser tab changes the selected account/shop, or
    // this app resumes after being suspended across JST midnight.
    const storage=(event:StorageEvent)=>{
      if(!event.key||event.key==="pos.session"||event.key==="pos.remote"||event.key.startsWith("pos.shop")||event.key.startsWith("neglegere-pos:"))invalidate();
    };
    const visibility=()=>{if(!document.hidden)invalidate()};
    const untilMidnight=()=>Math.max(1,quickProductWindow(Date.now()).end-Date.now()+20);
    let timer:number;
    const schedule=()=>{timer=window.setTimeout(()=>{invalidate();schedule()},untilMidnight())};
    schedule();
    window.addEventListener("storage",storage);
    window.addEventListener("online",invalidate);
    window.addEventListener("offline",invalidate);
    window.addEventListener("pageshow",invalidate);
    document.addEventListener("visibilitychange",visibility);
    return()=>{
      Dexie.on.storagemutated.unsubscribe(mutation);
      window.clearTimeout(timer);
      window.removeEventListener("storage",storage);
      window.removeEventListener("online",invalidate);
      window.removeEventListener("offline",invalidate);
      window.removeEventListener("pageshow",invalidate);
      document.removeEventListener("visibilitychange",visibility);
    };
  },[]);

  useEffect(()=>{
    if(!enabled||!ready)return;
    // A previous failure is not a successful cache hit on re-entry.
    if(resolved?.key===key&&(resolved.value===null?resolved.tab===tab:quickPreparationCurrent(resolved.value,day)))return;
    let live=true;
    // Coalesce bursts from a completed sync or a multi-table write; no I/O
    // outside the current local/shop database and no ranking API calls.
    const timer=window.setTimeout(()=>{
      void readQuickSelection().then(value=>{
        if(live)setResolved({key,tab,value:quickPreparationCurrent(value,day)?value:null});
      }).catch(()=>{if(live)setResolved({key,tab,value:null})});
    },0);
    return()=>{live=false;window.clearTimeout(timer)};
  },[enabled,ready,key,tab,resolved,day]);

  if(!enabled||!ready||resolved?.key!==key)return undefined;
  return resolved.value&&quickPreparationCurrent(resolved.value,day)?resolved.value:resolved.value===null&&resolved.tab===tab?null:undefined;
}
