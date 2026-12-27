import { create } from "zustand";

export const STORAGE_WARNING_BYTES=300*1024*1024;
export const STORAGE_CRITICAL_BYTES=100*1024*1024;
export type StorageEstimate={used:number;quota:number;remaining:number};
export type StorageLevel="normal"|"warning"|"critical"|"unknown";
export type StorageDialog="details"|"save"|"checkout-failed"|"checkout-uncertain";
export function parseStorageEstimate(input:unknown):StorageEstimate|null{
  if(!input||typeof input!=="object")return null;
  const {usage,quota}=input as {usage?:unknown;quota?:unknown};
  if(typeof usage!=="number"||typeof quota!=="number"||!Number.isFinite(usage)||!Number.isFinite(quota)||usage<0||quota<0)return null;
  return {used:usage,quota,remaining:Math.max(0,quota-usage)};
}
export function storageLevel(estimate:StorageEstimate|null,failed=false):StorageLevel{
  if(failed)return "critical";
  if(!estimate)return "unknown";
  return estimate.remaining<STORAGE_CRITICAL_BYTES?"critical":estimate.remaining<STORAGE_WARNING_BYTES?"warning":"normal";
}
// Dexie may wrap the native DOMException as inner/cause or a BulkError.
export function isStorageQuotaError(error:unknown):boolean{
  const visited=new Set<object>();
  const stack:unknown[]=[error];
  while(stack.length&&visited.size<64){
    const next=stack.pop();
    if(!next||typeof next!=="object"||visited.has(next))continue;
    visited.add(next);
    try{
      const e=next as {name?:unknown;inner?:unknown;cause?:unknown;failures?:unknown;errors?:unknown};
      if(e.name==="QuotaExceededError"||e.name==="NS_ERROR_DOM_QUOTA_REACHED")return true;
      stack.push(e.inner,e.cause);
      for(const group of [e.failures,e.errors])if(Array.isArray(group))stack.push(...group.slice(0,32));
    }catch{/* Unknown error objects are not interpreted as quota failures. */}
  }
  return false;
}
export const useDeviceStorage=create(()=>({
  estimate:null as StorageEstimate|null,
  failed:false,
  dialog:null as StorageDialog|null
}));
let generation=0;
export async function refreshDeviceStorage(){
  const n=++generation;
  try{
    const value=typeof navigator!=="undefined"&&navigator.storage?.estimate?await navigator.storage.estimate():null;
    if(n===generation)useDeviceStorage.setState({estimate:parseStorageEstimate(value)});
  }catch{if(n===generation)useDeviceStorage.setState({estimate:null});}
}
export function noteStorageFailure(error:unknown,dialog?:StorageDialog){
  if(!isStorageQuotaError(error))return false;
  useDeviceStorage.setState(state=>({failed:true,dialog:dialog??state.dialog}));
  void refreshDeviceStorage();
  return true;
}
export function noteStorageSuccess(){
  useDeviceStorage.setState({failed:false});
  void refreshDeviceStorage();
}
export function openStorageDetails(){useDeviceStorage.setState({dialog:"details"});}
