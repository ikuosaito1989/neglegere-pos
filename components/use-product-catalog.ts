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

/** Subscribe to the full catalog only on a screen that actually displays it.
 * Scope-tag every response; Dexie's hook may retain the previous result while
 * a dependency changes. Never hand stale products to the next actor/store. */
export function useProductCatalog(enabled:boolean):{products:Product[]|undefined;denied:boolean}{
  const scope=enabled?authorizedCatalogScope():undefined;
  const [activation,setActivation]=useState({scope,epoch:0});
  if(activation.scope!==scope)setActivation({scope,epoch:activation.epoch+1});
  const epoch=activation.epoch;
  const result=useLiveQuery(async()=>{
    if(!scope||authorizedCatalogScope()!==scope)return undefined;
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
      return {scope,epoch,products,denied:products===undefined};
    }catch(error){
      if(remoteId){if(authorizedCatalogScope()===scope)sharedStorageReadFailed(error);return undefined;}
      throw error;
    }
  },[scope,epoch]);
  const current=scope&&activation.scope===scope&&result?.scope===scope&&result.epoch===epoch?result:undefined;
  return {products:current?.denied?undefined:current?.products,denied:enabled&&(!scope||Boolean(current?.denied))};
}
