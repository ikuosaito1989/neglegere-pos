import {db,type PaymentQr} from "./db";
import {remoteId,useShared,scopeBlockedKey,confirmedRoleKey} from "./shared";
import {logoutBlocked} from "./logout-state";
import {sessionHash} from "./shared-offline";
import type {StoreProfileRecord} from "./store-profile-model";

export type SettingsOwner={store:string;token:string;tokenHash:string;actor?:string;current:()=>boolean};
type RecordBase={id:string;store:string;tokenHash:string;actor?:string;role:"owner";createdAt:number;operationId:string};
export type PendingStoreProfile=RecordBase&{kind:"profile";initial:StoreProfileRecord;name:string;profile:StoreProfileRecord["profile"]};
export type PendingPaymentQr=RecordBase&{kind:"payment";initial:PaymentQr|null;value:PaymentQr|null};
export type PendingSettingsSave=PendingStoreProfile|PendingPaymentQr;
export class SettingsSaveUncertain extends Error {
  constructor(){super("保存結果を確認できませんでした。入力内容は保持されています。通信を確認し、保存結果を確認してください。");this.name="SettingsSaveUncertain";}
}
export class SettingsSaveConflict extends Error {
  constructor(){super("別の端末で設定が変更されたため、保存結果を確認できません。元の設定と入力内容を確認してください。");this.name="SettingsSaveConflict";}
}
export const profilePendingId="profile";
export const paymentPendingId=(method:string)=>"payment:"+method;
export function ownerCurrent(store:string,token:string){
  const state=useShared.getState(),role=localStorage.getItem(confirmedRoleKey());
  return !logoutBlocked()&&remoteId===store&&localStorage.getItem("pos.remote")===store&&localStorage.getItem("pos.session")===token&&
    navigator.onLine&&state.active?.id===store&&state.active.role==="owner"&&
    !!state.account?.stores.some(item=>item.id===store&&item.role==="owner")&&!state.offline&&!state.error&&
    !localStorage.getItem(scopeBlockedKey())&&(!role||role==="owner");
}
export async function captureSettingsOwner():Promise<SettingsOwner>{
  const store=remoteId,token=localStorage.getItem("pos.session");
  if(!store||!token||!ownerCurrent(store,token))throw Error("店舗またはログイン状態が変わりました");
  const tokenHash=await sessionHash(token),cache=await db.sharedCache.get("catalog");
  const actor=cache?.tokenHash===tokenHash&&cache.shop.id===store&&cache.shop.role==="owner"?cache.grant.actor:undefined;
  const current=()=>ownerCurrent(store,token);
  if(!current())throw Error("店舗またはログイン状態が変わりました");
  return {store,token,tokenHash,actor,current};
}
function owned(row:PendingSettingsSave,scope:SettingsOwner){
  return row.store===scope.store&&row.role==="owner"&&(row.tokenHash===scope.tokenHash||Boolean(row.actor&&scope.actor===row.actor));
}
export async function readPendingSettings(id:string,scope:SettingsOwner){
  const row=await db.pendingSettingsSaves.get(id);
  if(!scope.current())throw new SettingsSaveUncertain();
  return row&&owned(row,scope)?row:undefined;
}
export function pendingRecordBase(id:string,scope:SettingsOwner):RecordBase{
  return {id,store:scope.store,tokenHash:scope.tokenHash,actor:scope.actor,role:"owner",createdAt:Date.now(),operationId:crypto.randomUUID()};
}
export async function stageSettingsSave(row:PendingSettingsSave,scope:SettingsOwner){
  if(!scope.current()||!owned(row,scope))throw new SettingsSaveUncertain();
  await db.transaction("rw",db.pendingSettingsSaves,async()=>{
    const prior=await db.pendingSettingsSaves.get(row.id);
    if(prior&&(!owned(prior,scope)||prior.operationId!==row.operationId))throw new SettingsSaveUncertain();
    if(!scope.current())throw new SettingsSaveUncertain();
    await db.pendingSettingsSaves.put(row);
    if(!scope.current())throw new SettingsSaveUncertain();
  });
}
export async function clearPendingSettings(row:PendingSettingsSave,scope:SettingsOwner){
  if(!scope.current())throw new SettingsSaveUncertain();
  await db.transaction("rw",db.pendingSettingsSaves,async()=>{
    const current=await db.pendingSettingsSaves.get(row.id);
    if(current?.operationId!==row.operationId||!owned(current,scope)||!scope.current())throw new SettingsSaveUncertain();
    await db.pendingSettingsSaves.delete(row.id);
    if(!scope.current())throw new SettingsSaveUncertain();
  });
}
export function sameProfile(actual:StoreProfileRecord,expected:{name:string;profile:StoreProfileRecord["profile"]}){
  return actual.name===expected.name&&JSON.stringify(actual.profile)===JSON.stringify(expected.profile);
}
export function samePayment(actual:PaymentQr|null|undefined,expected:PaymentQr|null|undefined){
  return !actual&&!expected||!!actual&&!!expected&&actual.id===expected.id&&actual.name===expected.name&&actual.src===expected.src;
}

// The QR mutation sets/replaces a single method (not an additive financial
// operation). A fresh authoritative synchronization is required before any
// success claim or explicit same-value retry. Never replay automatically.
