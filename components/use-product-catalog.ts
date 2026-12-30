"use client";
import Dexie from "dexie";
import {useState} from "react";
import {useLiveQuery} from "dexie-react-hooks";
import {db,type Product} from "../lib/db";
import {logoutBlocked} from "../lib/logout-state";
import {remoteId,useShared,refresh,sharedStorageReadFailed,sharedStorageReadInterrupted} from "../lib/shared";
import {retryIdbRead} from "../lib/shared-recovery";
import {sessionHash} from "../lib/shared-offline";
import {localShopSelectionStamp} from "../lib/shops";

export function authorizedCatalogScope(){
  if(typeof window==="undefined"||logoutBlocked())return undefined;
  // Local shop selection writes an explicit empty string to override an old
  // sessionStorage shared selection. Treat it as null, never fall through.
  const state=useShared.getState(),selected=(localStorage.getItem("pos.remote")??sessionStorage.getItem("pos.remote"))||null;
  if(selected!==(remoteId??null))return undefined;
  if(remoteId){
    const token=localStorage.getItem("pos.session"),role=state.active?.role,confirmedRole=localStorage.getItem("pos.sharedConfirmedRole:"+remoteId);
    if(!token||!role|| (confirmedRole&&confirmedRole!==role)||state.active?.id!==remoteId||state.error||localStorage.getItem("pos.sharedScopeBlocked:"+remoteId))return undefined;
    return JSON.stringify([db.name,remoteId,token,role]);
  }
  return state.archived?undefined:JSON.stringify([db.name,localShopSelectionStamp()]);
}

type CatalogRead={scope:string;products:Product[]|undefined;denied:boolean;version:number};
export type PreparedProductCatalog=CatalogRead & {products:Product[]};

async function readAuthorizedProductCatalog(scope:string):Promise<CatalogRead|undefined>{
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
    return {scope,version,products,denied:products===undefined};
  }catch(error){
    if(remoteId){if(authorizedCatalogScope()===scope)sharedStorageReadFailed(error);return undefined;}
    throw error;
  }
}

/** Prepare a newly opened catalog screen before moving away from the current
 * one. This is a single-use handoff, never a retained cross-visit cache.
 * Mutations or auth publication during the read invalidate this handoff. */
export async function prepareProductCatalog(signal:AbortSignal):Promise<PreparedProductCatalog>{
  const scope=authorizedCatalogScope();
  if(!scope)throw Error("店舗または権限を確認し、もう一度お試しください");
  for(let attempt=0;attempt<3;attempt++){
    signal.throwIfAborted();
    const result=await readAuthorizedProductCatalog(scope);
    signal.throwIfAborted();
    if(!result?.products||result.denied||authorizedCatalogScope()!==scope)break;
    if(result.version===useShared.getState().catalogVersion)return {...result,products:result.products};
  }
  throw Error("店舗のデータを確認し、もう一度お試しください");
}

/** Subscribe to the full catalog only on a screen that actually displays it.
 * Scope-tag every response; Dexie's hook may retain the previous result while
 * a dependency changes. Never hand stale products to the next actor/store. */
export function useProductCatalog(enabled:boolean,prepared?:PreparedProductCatalog):{products:Product[]|undefined;denied:boolean}{
  const scope=enabled?authorizedCatalogScope():undefined;
  const version=useShared(s=>s.catalogVersion);
  const [activation,setActivation]=useState({scope,epoch:0,prepared});
  if(activation.scope!==scope||activation.prepared!==prepared)
    setActivation({scope,epoch:activation.epoch+1,prepared});
  const epoch=activation.epoch;
  const result=useLiveQuery(async()=>{
    if(!scope)return undefined;
    const read=await readAuthorizedProductCatalog(scope);
    if(read===undefined)return undefined;
    return {...read,epoch};
  },[scope,epoch]);
  const current=scope&&activation.scope===scope&&result?.scope===scope&&result.epoch===epoch?result:undefined;
  const seed=prepared&&scope&&prepared.scope===scope&&prepared.version===version?prepared:undefined;
  return {products:current?current.denied?undefined:current.products:seed?.products,denied:enabled&&(!scope||Boolean(current?.denied))};
}
