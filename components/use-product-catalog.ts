"use client";
import Dexie,{liveQuery,type Subscription} from "dexie";
import {useCallback,useSyncExternalStore} from "react";
import {db,type Product} from "../lib/db";
import {logoutBlocked} from "../lib/logout-state";
import {remoteId,useShared,refresh,sharedStorageReadFailed,sharedStorageReadInterrupted} from "../lib/shared";
import {retryIdbRead} from "../lib/shared-recovery";
import {sessionHash} from "../lib/shared-offline";
import {localShopSelectionStamp} from "../lib/shops";
import {capturePageLifecycle,pageLifecycleEnded} from "../lib/page-lifecycle";

export function authorizedCatalogScope(){
  if(typeof window==="undefined"||logoutBlocked())return undefined;
  // Local shop selection writes an explicit empty string to override an old
  // sessionStorage shared selection. Treat it as null, never fall through.
  const state=useShared.getState(),selected=(localStorage.getItem("pos.remote")??sessionStorage.getItem("pos.remote"))||null;
  if(selected!==(remoteId??null))return undefined;
  if(remoteId){
    const token=localStorage.getItem("pos.session"),role=state.active?.role,confirmedRole=localStorage.getItem("pos.sharedConfirmedRole:"+remoteId);
    if(!token||!role|| (confirmedRole&&confirmedRole!==role)||state.active?.id!==remoteId||state.error||localStorage.getItem("pos.sharedScopeBlocked:"+remoteId))return undefined;
    return JSON.stringify([db.name,remoteId,token,role,state.offline?"offline":"online"]);
  }
  return state.archived?undefined:JSON.stringify([db.name,localShopSelectionStamp()]);
}

type CatalogRead={scope:string;products:Product[]|undefined;denied:boolean;version:number;readNumber:number;tokenHash?:string};
export type PreparedProductCatalog=CatalogRead & {products:Product[]};

async function readAuthorizedProductCatalog(scope:string,readNumber:number):Promise<CatalogRead|undefined>{
  if(authorizedCatalogScope()!==scope)return undefined;
  const version=useShared.getState().catalogVersion;
  let interrupted=false;
  try{
    // A token change can precede the storage-event/refresh listener. Never
    // read or republish the former actor's catalog under the new token.
    const token=remoteId?localStorage.getItem("pos.session"):null;
    const shop=useShared.getState().active;
    const hash=token?await Dexie.waitFor(sessionHash(token)):undefined;
    if(authorizedCatalogScope()!==scope)return undefined;
    const products=await retryIdbRead(async()=>{
      if(!remoteId)return db.products.orderBy("updatedAt").reverse().filter(p=>!p.deleted).toArray();
      if(!token||!shop||!hash)return undefined;
      return db.transaction("r",db.sharedSync,db.sharedCache,db.products,async()=>{
        const [snapshot,cache]=await Promise.all([db.sharedSync.get("snapshot"),db.sharedCache.get("catalog")]);
        const matches=(row?:{shop:{id:string;role:string};tokenHash:string})=>row?.shop.id===shop.id&&row.shop.role===shop.role&&row.tokenHash===hash;
        // Legacy servers can rely on the verified offline catalog when
        // there is no snapshot marker. A mismatched existing snapshot or
        // offline grant never authorizes access to these product rows.
        if(!(snapshot?matches(snapshot):matches(cache))||(useShared.getState().offline&&!matches(cache))||authorizedCatalogScope()!==scope)return undefined;
        return db.products.orderBy("updatedAt").reverse().filter(p=>!p.deleted).toArray();
      });
    },()=>{
      if(remoteId&&authorizedCatalogScope()===scope){interrupted=true;sharedStorageReadInterrupted();}
    });
    if(interrupted){void refresh().catch(()=>undefined);return undefined;}
    if(authorizedCatalogScope()!==scope)return undefined;
    return {scope,version,products,denied:products===undefined,readNumber,tokenHash:hash};
  }catch(error){
    if(remoteId){if(authorizedCatalogScope()===scope)sharedStorageReadFailed(error);return undefined;}
    throw error;
  }
}

/** One authorized observation is handed from navigation preparation to the
 * destination. Starting a second liveQuery after preparation would always
 * scan the whole catalog twice (and could briefly lose the prepared rows).
 * A real IndexedDB change still re-runs the original observation. */
type CatalogObservation={
  scope:string;
  result?:CatalogRead;
  failed?:unknown;
  watchers:Set<()=>void>;
  readers:number;
  handoff?:()=>void;
  subscription?:Subscription;
  readNumber:number;
  confirmed:Map<string,{row:Product|undefined;through:number}>;
};
let observation:CatalogObservation|undefined;
const mounted=new Map<()=>void,string>();
function publish(entry:CatalogObservation){for(const notify of entry.watchers)notify();}
function discard(entry:CatalogObservation){
  entry.handoff?.();entry.handoff=undefined;
  entry.subscription?.unsubscribe();
  if(observation===entry)observation=undefined;
  entry.result=undefined;entry.confirmed.clear();
  publish(entry);
}
function currentObservation(scope:string){
  if(observation?.scope===scope)return observation;
  if(observation)discard(observation);
  const entry:CatalogObservation={scope,watchers:new Set(),readers:0,readNumber:0,confirmed:new Map()};
  observation=entry;
  for(const [notify,mountedScope] of mounted)if(mountedScope===scope)entry.watchers.add(notify);
  entry.subscription=liveQuery(()=>readAuthorizedProductCatalog(scope,++entry.readNumber)).subscribe({
    next(read){
      if(observation!==entry)return;
      if(authorizedCatalogScope()!==scope){discard(entry);return;}
      entry.result=applyConfirmedRows(entry,read??{scope,version:useShared.getState().catalogVersion,products:undefined,denied:true,readNumber:entry.readNumber});
      publish(entry);
    },
    error(error){
      if(observation!==entry)return;
      entry.failed=error;
      entry.confirmed.clear();entry.result={scope,version:useShared.getState().catalogVersion,products:undefined,denied:true,readNumber:entry.readNumber};
      publish(entry);
    }
  });
  return entry;
}
// A committed single-row write must not reveal the old 10,000-row view while
// its original observation is still reading. Never guess from the submitted
// form or server response: project only the canonical, scoped IndexedDB row.
function reflectConfirmedRow(rows:Product[],id:string,row:Product|undefined){
  const existing=rows.find(p=>p.id===id);
  if(existing&&row&&existing.updatedAt>row.updatedAt)return rows;
  if(!row||row.deleted)return existing?rows.filter(p=>p.id!==id):rows;
  if(existing&&JSON.stringify(existing)===JSON.stringify(row))return rows;
  const next=rows.filter(p=>p.id!==id);
  // Preserve IndexedDB's descending updatedAt order (including key tiebreak).
  const index=next.findIndex(p=>p.updatedAt<row.updatedAt||p.updatedAt===row.updatedAt&&p.id<row.id);
  next.splice(index<0?next.length:index,0,row);return next;
}
function applyConfirmedRows(entry:CatalogObservation,read:CatalogRead){
  if(read.denied||!read.products){entry.confirmed.clear();return read;}
  let products=read.products;
  for(const [id,confirmed] of entry.confirmed){
    // A read started after the scoped PK lookup completed is authoritative,
    // including subsequent removals or changes from another device.
    if(read.readNumber>confirmed.through){entry.confirmed.delete(id);continue;}
    const observed=products.find(p=>p.id===id),row=confirmed.row;
    // The current observed rows may already include this mutation, while
    // an older in-flight read will still emit later. Keep the marker until
    // a newer read starts, even when this result already matches. Preserve
    // a proven newer row from another operation instead of regressing it.
    if(observed&&row&&observed.updatedAt>row.updatedAt){confirmed.row=observed;continue;}
    products=reflectConfirmedRow(products,id,row);
  }
  return products===read.products?read:{...read,products};
}

/** Prepare a one-row view update after a successful durable mutation, before
 * the UI removes its loading surface. The caller commits this inside the
 * same flushSync as closing the form and retiring its exact journal. */
export async function prepareConfirmedCatalogProduct(scope:string|undefined,id:string):Promise<(()=>void)|undefined>{
  const entry=observation,database=db,verified=entry?.result,lifecycle=capturePageLifecycle();
  const current=()=>Boolean(!pageLifecycleEnded(lifecycle)&&scope&&entry&&observation===entry&&entry.scope===scope&&authorizedCatalogScope()===scope&&database===db&&entry.result?.products&&!entry.result.denied);
  if(!scope||!entry||!verified?.products||!current())return;
  try{
    const shop=useShared.getState().active;
    const row=await database.transaction("r",database.sharedSync,database.sharedCache,database.products,async()=>{
      if(!current())throw Error("catalog scope changed");
      if(remoteId){
        const hash=verified.tokenHash;
        const [snapshot,cache]=await Promise.all([database.sharedSync.get("snapshot"),database.sharedCache.get("catalog")]);
        const matches=(record?:{shop:{id:string;role:string};tokenHash:string})=>Boolean(hash&&shop&&record?.shop.id===shop.id&&record.shop.role===shop.role&&record.tokenHash===hash);
        if(!(snapshot?matches(snapshot):matches(cache))||useShared.getState().offline&&!matches(cache))throw Error("catalog scope changed");
      }
      return database.products.get(id);
    });
    if(!current())return;
    const through=entry.readNumber;
    return ()=>{
      if(!current()||!entry.result?.products||entry.result.readNumber>through)return;
      entry.confirmed.set(id,{row,through});
      entry.result=applyConfirmedRows(entry,entry.result);
      publish(entry);
    };
  }catch{
    // A confirmed mutation cannot be turned into an uncertain save because
    // an optional UI lookup failed. If still in this scope, withdraw the
    // old observation instead of exposing an unverified pre-save row.
    // Restart an authorized scan only for this exceptional failure.
    if(!current())return;
    return ()=>{
      if(!current())return;
      discard(entry);
      if(Array.from(mounted.values()).includes(scope))currentObservation(scope);
    };
  }
}
function unobserved(entry:CatalogObservation){
  if(!entry.watchers.size&&!entry.readers&&!entry.handoff)discard(entry);
}
function invalidateScope(){
  const scope=authorizedCatalogScope();
  if(observation&&scope!==observation.scope)discard(observation);
  // A revoke/reconfirm can be published in one React batch; a still-mounted
  // subscriber must acquire the newly verified observation rather than wait
  // indefinitely on the discarded one.
  if(!observation&&scope&&Array.from(mounted.values()).includes(scope))currentObservation(scope);
}
if(typeof window!=="undefined"){
  useShared.subscribe(invalidateScope);
  window.addEventListener("storage",invalidateScope);
  window.addEventListener("pageshow",invalidateScope);
}
export async function prepareProductCatalog(signal:AbortSignal):Promise<PreparedProductCatalog>{
  const scope=authorizedCatalogScope();
  if(!scope)throw Error("店舗または権限を確認し、もう一度お試しください");
  signal.throwIfAborted();
  const entry=currentObservation(scope);
  entry.readers++;
  let handedOff=false;
  try{
    const result=await new Promise<CatalogRead>((resolve,reject)=>{
      function stop(){entry.watchers.delete(check);signal.removeEventListener("abort",check);}
      function check(){
        if(signal.aborted){stop();reject(signal.reason);return;}
        if(observation!==entry||authorizedCatalogScope()!==scope){stop();reject(Error("店舗または権限を確認してください"));return;}
        if(entry.failed){stop();reject(entry.failed);return;}
        if(entry.result){stop();resolve(entry.result);}
      }
      entry.watchers.add(check);
      signal.addEventListener("abort",check,{once:true});
      check();
    });
    signal.throwIfAborted();
    if(!result.products||result.denied||authorizedCatalogScope()!==scope)throw Error("店舗のデータを確認し、もう一度お試しください");
    // Keep the already subscribed read alive only across the render handoff.
    // A canceled/non-mounted transition expires; the last mounted consumer
    // releases immediately, so non-catalog screens do not scan products.
    entry.handoff?.();
    const release=()=>{clearTimeout(timer);signal.removeEventListener("abort",expire);};
    const expire=()=>{if(entry.handoff!==release)return;release();entry.handoff=undefined;unobserved(entry);};
    const timer=setTimeout(expire,5000);
    entry.handoff=release;
    signal.addEventListener("abort",expire,{once:true});
    handedOff=true;
    return {...result,products:result.products};
  }finally{
    entry.readers--;
    if(!handedOff)unobserved(entry);
  }
}

/** Render only a current-scope observation. Same-scope refresh keeps the last
 * verified snapshot while Dexie observes committed changes. No version-only
 * gap, no previous actor/store rows, and no second initial table scan. */
export function useProductCatalog(enabled:boolean):{products:Product[]|undefined;denied:boolean}{
  useShared(s=>s.catalogVersion);
  const scope=enabled?authorizedCatalogScope():undefined;
  const subscribe=useCallback((notify:()=>void)=>{
    if(!scope||authorizedCatalogScope()!==scope)return ()=>{};
    mounted.set(notify,scope);
    const entry=currentObservation(scope);
    entry.handoff?.();entry.handoff=undefined;
    entry.watchers.add(notify);
    return ()=>{
      mounted.delete(notify);
      const current=observation?.scope===scope?observation:entry;
      current.watchers.delete(notify);unobserved(current);
    };
  },[scope]);
  const snapshot=useCallback(()=>scope&&authorizedCatalogScope()===scope&&observation?.scope===scope?observation.result:undefined,[scope]);
  const current=useSyncExternalStore(subscribe,snapshot,()=>undefined);
  // Preparation's observation is already present before the atomic commit.
  // No detached seed may be revived once that observation has been released.
  const read=current;
  return {products:read?.denied?undefined:read?.products,denied:enabled&&(!scope||Boolean(read?.denied))};
}
