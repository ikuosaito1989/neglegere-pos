"use client";
import {useState} from "react";
import {useLiveQuery} from "dexie-react-hooks";
import {db,type Product} from "../lib/db";
import {logoutBlocked} from "../lib/logout-state";
import {remoteId,useShared,refresh,sharedStorageReadFailed,sharedStorageReadInterrupted} from "../lib/shared";
import {retryIdbRead} from "../lib/shared-recovery";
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
export function useProductCatalog(enabled:boolean):Product[]|undefined{
  const scope=enabled?authorizedCatalogScope():undefined;
  const [activation,setActivation]=useState({scope,epoch:0});
  if(activation.scope!==scope)setActivation({scope,epoch:activation.epoch+1});
  const epoch=activation.epoch;
  const result=useLiveQuery(async()=>{
    if(!scope||authorizedCatalogScope()!==scope)return undefined;
    let interrupted=false;
    try{
      const products=await retryIdbRead(()=>db.products.orderBy("updatedAt").reverse().filter(p=>!p.deleted).toArray(),()=>{
        if(remoteId&&authorizedCatalogScope()===scope){interrupted=true;sharedStorageReadInterrupted();}
      });
      if(interrupted){void refresh().catch(()=>undefined);return undefined;}
      if(authorizedCatalogScope()!==scope)return undefined;
      return {scope,epoch,products};
    }catch(error){
      if(remoteId){if(authorizedCatalogScope()===scope)sharedStorageReadFailed(error);return undefined;}
      throw error;
    }
  },[scope,epoch]);
  return scope&&activation.scope===scope&&result?.scope===scope&&result.epoch===epoch?result.products:undefined;
}
