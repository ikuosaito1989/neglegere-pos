import Dexie from "dexie";
import {db,type PaymentQr} from "./db";
import {remoteId,useShared,scopeBlockedKey,confirmedRoleKey} from "./shared";
import {logoutBlocked} from "./logout-state";
import {sessionHash} from "./shared-offline";
import type {StoreProfileRecord} from "./store-profile-model";

export type SettingsOwner={store:string;token:string;tokenHash:string;actor?:string;current:()=>boolean};
type RecordBase={id:string;store:string;tokenHash:string;actor?:string;role:"owner";createdAt:number;operationId:string};
export type PendingStoreProfile=RecordBase&{kind:"profile";initial:StoreProfileRecord;name:string;profile:StoreProfileRecord["profile"]};
export type PendingPaymentQr=RecordBase&{kind:"payment";initial:PaymentQr|null;value:PaymentQr|null};
export type PendingMemberName=RecordBase&{kind:"memberName";staff:string;initial:{name:string;revision:number};name:string};
export type MemberRole="staff"|"cashier";
export type PendingMemberAccess=RecordBase&{kind:"memberAccess";staff:string;initialRole:MemberRole;nextRole:MemberRole|null};
export type PendingMemberSettings=PendingMemberName|PendingMemberAccess;
export type PendingSettingsSave=PendingStoreProfile|PendingPaymentQr|PendingMemberSettings;
export function isMemberSettings(row:PendingSettingsSave):row is PendingMemberSettings{return row.kind==="memberName"||row.kind==="memberAccess";}
function memberPrefixes(scope:SettingsOwner){
  return [...new Set(["member:t:"+encodeURIComponent(scope.tokenHash)+":",...(scope.actor?["member:a:"+encodeURIComponent(scope.actor)+":"]:[])])];
}
function memberKeys(scope:SettingsOwner,staff:string){
  return memberPrefixes(scope).flatMap(prefix=>[prefix+"name:"+staff,prefix+"access:"+staff]);
}
export function memberPendingId(scope:SettingsOwner,staff:string,kind:PendingMemberSettings["kind"]){
  return memberPrefixes(scope).at(-1)!+(kind==="memberName"?"name:":"access:")+staff;
}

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
  const tokenHash=await Dexie.waitFor(sessionHash(token)),cache=await db.sharedCache.get("catalog");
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
// Read only scoped primary-key prefixes; no other owner's pending values are loaded.
export async function listPendingMemberSettings(scope:SettingsOwner){
  if(!scope.current())throw new SettingsSaveUncertain();
  const rows=(await Promise.all(memberPrefixes(scope).map(prefix=>db.pendingSettingsSaves.where("id").startsWith(prefix).toArray()))).flat();
  if(!scope.current())throw new SettingsSaveUncertain();
  return rows.filter((row):row is PendingMemberSettings=>isMemberSettings(row)&&owned(row,scope));
}
export function pendingRecordBase(id:string,scope:SettingsOwner):RecordBase{
  return {id,store:scope.store,tokenHash:scope.tokenHash,actor:scope.actor,role:"owner",createdAt:Date.now(),operationId:crypto.randomUUID()};
}
export async function stageSettingsSave(row:PendingSettingsSave,scope:SettingsOwner){
  if(!scope.current()||!owned(row,scope))throw new SettingsSaveUncertain();
  await db.transaction("rw",db.pendingSettingsSaves,async()=>{
    if(isMemberSettings(row)){
      const related=await db.pendingSettingsSaves.bulkGet(memberKeys(scope,row.staff));
      if(related.some(other=>other&&(!owned(other,scope)||other.operationId!==row.operationId)))throw new SettingsSaveUncertain();
    }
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
