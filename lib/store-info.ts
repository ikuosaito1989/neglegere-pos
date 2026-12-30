import {assertShopName} from "./shop-name";
import {captureSettingsOwner,ownerCurrent,readPendingSettings,profilePendingId,pendingRecordBase,stageSettingsSave,clearPendingSettings,sameProfile,SettingsSaveUncertain,SettingsSaveConflict,type PendingStoreProfile} from "./pending-settings-save";
import {isNavigationInterruption} from "./page-lifecycle";
import {requiresOperationRecovery} from "./operation-recovery";
import {api,refresh,remoteId,useShared,withSharedOperation,SharedNetworkError,type Role} from "./shared";
import {db} from "./db";
import {withCartWriteLock} from "./cart-drafts";
import {currentShopId,localShops,localShopSelectionStamp,saveShop,sharedDestination} from "./shops";
import {emptyStoreProfile,storeProfile,storeProfileRecord,type StoreProfileRecord} from "./store-profile-model";

export type StoreInfoScope={store:null;stamp:string;localId:string}|{store:string;token:string;role:Role};
export function captureStoreInfoScope():StoreInfoScope{
  const state=useShared.getState();
  if(!remoteId&&!sharedDestination(currentShopId))return {store:null,localId:currentShopId,stamp:localShopSelectionStamp()};
  const token=localStorage.getItem("pos.session");
  if(!remoteId||!token||!state.account?.storeProfiles||state.active?.id!==remoteId||state.offline||state.error)throw Error("共有店舗を確認してください");
  return {store:remoteId,token,role:state.active.role};
}
export function storeInfoScopeCurrent(s:StoreInfoScope){
  if(s.store===null)return !remoteId&&!localStorage.getItem("pos.remote")&&!sharedDestination(currentShopId)&&s.localId===currentShopId&&s.stamp===localShopSelectionStamp();
  const state=useShared.getState();
  return (s.role!=="owner"||ownerCurrent(s.store,s.token))&&navigator.onLine&&s.store===remoteId&&localStorage.getItem("pos.remote")===s.store&&localStorage.getItem("pos.session")===s.token&&state.active?.id===s.store&&state.active.role===s.role&&!state.offline&&!state.error&&!!state.account?.storeProfiles;
}
function check(s:StoreInfoScope){if(!storeInfoScopeCurrent(s))throw Error("店舗またはログイン状態が変わりました");}
function localRecord(id:string):StoreProfileRecord{
  const shop=localShops().find(s=>s.id===id);
  if(!shop)throw Error("店舗を確認してください");
  return {name:shop.name,revision:0,profile:shop.profile??emptyStoreProfile};
}
export async function readStoreInfo(s:StoreInfoScope):Promise<StoreProfileRecord>{
  check(s);
  const result=s.store===null?localRecord(s.localId):storeProfileRecord.parse(await api("storeProfile",{op:"get"},s.store,20000,undefined,s.token));
  check(s);return result;
}
export async function saveStoreInfo(s:StoreInfoScope,initial:StoreProfileRecord,name:string,raw:unknown):Promise<StoreProfileRecord>{
  const fields=storeProfile.parse(raw),validName=storeProfileRecord.shape.name.parse(assertShopName(name,initial.name));
  check(s);
  if(s.store===null){
    return withCartWriteLock(db.name,async()=>{
      check(s);
      if(JSON.stringify(localRecord(s.localId))!==JSON.stringify(initial))throw Error("別の端末やタブで店舗情報が変わりました。開き直してください");
      saveShop(validName,s.localId,fields);return localRecord(s.localId);
    });
  }
  if(s.role!=="owner")throw Error("管理者のみ編集できます");

  const owner=await captureSettingsOwner();
  return withSharedOperation(async()=>{
    check(s);
    let pending=await readPendingSettings(profilePendingId,owner) as PendingStoreProfile|undefined;
    const priorUncertain=!!pending;
    if(pending){
      if(pending.kind!=="profile"||!sameProfile({name:validName,revision:0,profile:fields},pending))throw new SettingsSaveUncertain();
      const actual=await readStoreInfo(s).catch(()=>{throw new SettingsSaveUncertain();});
      if(sameProfile(actual,pending)){
        await clearPendingSettings(pending,owner);
        publishStoreInfo(s,actual);return actual;
      }
      if(actual.revision!==pending.initial.revision||!sameProfile(actual,pending.initial))throw new SettingsSaveConflict();
    }else{
      pending={...pendingRecordBase(profilePendingId,owner),kind:"profile",initial,name:validName,profile:fields};
    }
    if(await db.pendingSales.count())throw Error("未同期の会計を同期してから操作してください");
    await stageSettingsSave(pending,owner);
    try{
      check(s);
      const saved=storeProfileRecord.parse(await api("storeProfile",{op:"set",revision:pending.initial.revision,name:validName,profile:fields},s.store,20000,undefined,s.token));
      check(s);
      if(!sameProfile(saved,pending))throw new SettingsSaveUncertain();
      await clearPendingSettings(pending,owner);
      publishStoreInfo(s,saved);return saved;
    }catch(error){
      if(error instanceof SharedNetworkError||error instanceof SettingsSaveUncertain||isNavigationInterruption(error)||requiresOperationRecovery(error)||error instanceof Error&&error.name==="ZodError")throw new SettingsSaveUncertain();
      // Explicit server validation/revision denial cannot be reinterpreted as a successful write.
      // Retain earlier uncertain writes until the authoritative read confirms outcome.
      if(!priorUncertain)await clearPendingSettings(pending,owner);
      throw error;
    }
  });
}
function publishStoreInfo(s:StoreInfoScope,saved:StoreProfileRecord){
  check(s);
  const state=useShared.getState();
  if(state.active?.id===s.store&&state.account){
    useShared.setState({active:{...state.active,name:saved.name},account:{...state.account,stores:state.account.stores.map(x=>x.id===s.store?{...x,name:saved.name}:x)}});
  }
  // Queue refresh after the shared operation; never wait here (would deadlock).
  void refresh().catch(()=>undefined);
}
export async function pendingStoreInfo(s:StoreInfoScope){
  if(s.store===null)return undefined;
  check(s);
  const owner=await captureSettingsOwner();
  const row=await readPendingSettings(profilePendingId,owner);
  return row?.kind==="profile"?row:undefined;
}
export async function confirmStoreInfo(s:StoreInfoScope):Promise<{saved?:StoreProfileRecord;notApplied?:StoreProfileRecord}>{
  if(s.store===null)throw new SettingsSaveUncertain();
  const owner=await captureSettingsOwner();
  return withSharedOperation(async()=>{
    const pending=await readPendingSettings(profilePendingId,owner);
    if(pending?.kind!=="profile")throw new SettingsSaveUncertain();
    const actual=await readStoreInfo(s);
    if(sameProfile(actual,pending)){
      await clearPendingSettings(pending,owner);publishStoreInfo(s,actual);return {saved:actual};
    }
    if(actual.revision!==pending.initial.revision||!sameProfile(actual,pending.initial))throw new SettingsSaveConflict();
    // No matching saved values yet. Retain exact draft and revision; only an
    // explicit new save can resend the original setting using its revision.
    return {notApplied:actual};
  });
}

export async function inspectStoreInfoConflict(s:StoreInfoScope){
  if(s.store===null)throw new SettingsSaveUncertain();
  const owner=await captureSettingsOwner();
  return withSharedOperation(async()=>{
    const row=await readPendingSettings(profilePendingId,owner),actual=await readStoreInfo(s);
    if(row?.kind!=="profile"||sameProfile(actual,row)||actual.revision===row.initial.revision)throw new SettingsSaveUncertain();
    return {operationId:row.operationId,actual};
  });
}
export async function discardStoreInfoConflict(s:StoreInfoScope,shown:Awaited<ReturnType<typeof inspectStoreInfoConflict>>){
  if(s.store===null)throw new SettingsSaveUncertain();
  const owner=await captureSettingsOwner();
  return withSharedOperation(async()=>{
    const row=await readPendingSettings(profilePendingId,owner),actual=await readStoreInfo(s);
    if(row?.kind!=="profile"||row.operationId!==shown.operationId||sameProfile(actual,row)||actual.revision===row.initial.revision||actual.revision!==shown.actual.revision||!sameProfile(actual,shown.actual))throw new SettingsSaveUncertain();
    await clearPendingSettings(row,owner);publishStoreInfo(s,actual);return actual;
  });
}
