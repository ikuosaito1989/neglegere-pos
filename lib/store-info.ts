import {api,refresh,remoteId,useShared,type Role} from "./shared";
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
  return navigator.onLine&&s.store===remoteId&&localStorage.getItem("pos.remote")===s.store&&localStorage.getItem("pos.session")===s.token&&state.active?.id===s.store&&state.active.role===s.role&&!state.offline&&!state.error&&!!state.account?.storeProfiles;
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
  const fields=storeProfile.parse(raw),validName=storeProfileRecord.shape.name.parse(name);
  check(s);
  if(s.store===null){
    return withCartWriteLock(db.name,async()=>{
      check(s);
      if(JSON.stringify(localRecord(s.localId))!==JSON.stringify(initial))throw Error("別の端末やタブで店舗情報が変わりました。開き直してください");
      saveShop(validName,s.localId,fields);return localRecord(s.localId);
    });
  }
  if(s.role!=="owner")throw Error("管理者のみ編集できます");
  const saved=storeProfileRecord.parse(await api("storeProfile",{op:"set",revision:initial.revision,name:validName,profile:fields},s.store,20000,undefined,s.token));
  check(s);
  const state=useShared.getState();
  if(state.active?.id===s.store&&state.account){
    useShared.setState({active:{...state.active,name:saved.name},account:{...state.account,stores:state.account.stores.map(x=>x.id===s.store?{...x,name:saved.name}:x)}});
  }
  void refresh().catch(()=>undefined);
  return saved;
}
