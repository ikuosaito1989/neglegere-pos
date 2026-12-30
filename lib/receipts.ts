import {profileAddress,storeProfileRecord} from "./store-profile-model";
import { withCartWriteLock } from "./cart-drafts";
import { db } from "./db";
import { remoteId,useShared,api,withSharedOperation,type Role } from "./shared";
import { currentShopId,localShopSelectionStamp,localShops,sharedDestination } from "./shops";
import { sessionHash } from "./shared-offline";
import { checkReceiptSale,defaultReceiptFields,receiptContent,receiptContentHash,receiptFields,type ReceiptFields,type ReceiptSnapshot } from "./receipt-model";
export type ReceiptScope={store:null;stamp:string}|{store:string;token:string;role:Role};
export function captureReceiptScope():ReceiptScope{
 if(!remoteId&&!sharedDestination(currentShopId))return {store:null,stamp:localShopSelectionStamp()};
 const {active,account}=useShared.getState(),token=localStorage.getItem("pos.session");
 if(!remoteId||!active||active.id!==remoteId||!token||!account?.receipts)throw Error("共有店舗を確認してください。領収書に対応していない場合は更新してください");
 return {store:remoteId,token,role:active.role};
}
export function receiptIdentityCurrent(s:ReceiptScope){
 if(s.store===null)return !remoteId&&!localStorage.getItem("pos.remote")&&!sharedDestination(currentShopId)&&s.stamp===localShopSelectionStamp();
 const {active,error,account}=useShared.getState(),witness=localStorage.getItem("pos.sharedConfirmedRole:"+s.store);
 return s.store===remoteId&&(localStorage.getItem("pos.remote")??sessionStorage.getItem("pos.remote"))===s.store&&localStorage.getItem("pos.session")===s.token&&active?.id===s.store&&active.role===s.role&&!error&&!localStorage.getItem("pos.sharedScopeBlocked:"+s.store)&&(!witness||witness===s.role)&&(!account||account.stores.some(shop=>shop.id===s.store&&shop.role===s.role));
}
export function receiptScopeCurrent(s:ReceiptScope){
 if(!receiptIdentityCurrent(s))return false;
 if(s.store===null)return true;
 const {offline,account}=useShared.getState();
 return navigator.onLine&&!offline&&!!account?.receipts;
}
function assertScope(s:ReceiptScope){if(!receiptScopeCurrent(s))throw Error("店舗または接続状態を確認してください。共有店舗はオンラインで発行できます");}
export const receiptStoreName=()=>(remoteId?useShared.getState().active?.name:undefined)??localShops().find(s=>s.id===currentShopId)?.name??"";
async function sharedReceipt(s:Extract<ReceiptScope,{store:string}>,saleId:string,fields?:ReceiptFields,issueId?:string):Promise<ReceiptSnapshot>{
 assertScope(s);const key=await sessionHash(s.token);
 const contentHash=fields&&issueId?await receiptContentHash(saleId,fields):undefined;
 return withSharedOperation(async()=>{
  assertScope(s);
  const snap=await api<ReceiptSnapshot>("receipt",{saleId,...(issueId&&contentHash?{issueId,contentHash}:{})},s.store,20000,undefined,s.token);
  assertScope(s);
  if(snap.sale.id!==saleId)throw Error("会計を確認してください");
  checkReceiptSale(snap.sale,snap.items);
  const old=await db.receiptRecords.get([saleId,key]);assertScope(s);
  if(issueId&&fields&&snap.issuedAt!==undefined){
    // Never transmit editable receipt text. Reissue from another terminal
    // requires the same fields; this authenticated terminal can retain them.
    try{await db.receiptRecords.put({saleId,scope:key,firstIssueId:old?.firstIssueId??issueId,issuedAt:snap.issuedAt,fields});}catch{}
    assertScope(s);return {...snap,fields};
  }
  return {...snap,fields:old&&old.issuedAt===snap.issuedAt?old.fields:undefined};
 });
}
async function localReceipt(s:ReceiptScope,saleId:string,fields?:ReceiptFields,issueId?:string):Promise<ReceiptSnapshot>{
 assertScope(s);
 return withCartWriteLock(db.name,()=>db.transaction("rw",db.sales,db.saleItems,db.receiptRecords,async()=>{
  assertScope(s);
  const items=await db.saleItems.where("saleId").equals(saleId).toArray(),sale=checkReceiptSale(await db.sales.get(saleId),items);
  let record=await db.receiptRecords.get([saleId,"local"]);
  if(fields&&issueId){
   const parsed=receiptFields.parse(fields);
   if(record&&receiptContent(record.fields)!==receiptContent(parsed))throw Error("発行済みの内容と一致しません。初回と同じ内容で再発行してください");
   if(!record){record={saleId,scope:"local",firstIssueId:issueId,issuedAt:Math.max(Date.now(),sale.createdAt),fields:parsed};await db.receiptRecords.add(record);}
  }
  assertScope(s);
  return {sale,items,storeName:receiptStoreName(),issuedAt:record?.issuedAt,fields:record?.fields,reissued:issueId&&record?record.firstIssueId!==issueId:undefined};
 }));
}
export const readReceipt=(s:ReceiptScope,saleId:string)=>s.store===null?localReceipt(s,saleId):sharedReceipt(s,saleId);
export const issueReceipt=(s:ReceiptScope,saleId:string,fields:ReceiptFields,issueId:string)=>s.store===null?localReceipt(s,saleId,receiptFields.parse(fields),issueId):sharedReceipt(s,saleId,receiptFields.parse(fields),issueId);

const issuerPreset=receiptFields.pick({issuer:true,address:true,phone:true,registration:true});
async function issuerStorageKey(s:ReceiptScope){
 assertScope(s);
 const key="pos.receiptIssuer."+db.name+"."+ (s.store===null?"local":await sessionHash(s.token));
 assertScope(s);return key;
}
export async function receiptDefault(s:ReceiptScope,storeName:string):Promise<ReceiptFields>{
 const base=defaultReceiptFields(storeName),key=await issuerStorageKey(s);
 if(s.store===null){
  const shop=localShops().find(item=>item.id===currentShopId);
  if(shop?.profile)return {...base,issuer:shop.name,address:profileAddress(shop.profile),phone:shop.profile.phone,registration:shop.profile.registration};
 }else if(useShared.getState().account?.storeProfiles){
  const record=storeProfileRecord.parse(await api("storeProfile",{op:"get"},s.store,20000,undefined,s.token));
  assertScope(s);
  if(record.revision>0)return {...base,issuer:record.name,address:profileAddress(record.profile),phone:record.profile.phone,registration:record.profile.registration};
 }
 try{const stored=issuerPreset.safeParse(JSON.parse(localStorage.getItem(key)??"null"));return stored.success?{...base,...stored.data}:base;}catch{return base;}
}
export async function saveReceiptIssuer(s:ReceiptScope,fields:ReceiptFields){
 const key=await issuerStorageKey(s),value=issuerPreset.parse(fields);
 assertScope(s);localStorage.setItem(key,JSON.stringify(value));
}
export async function forgetReceiptIssuer(s:ReceiptScope){
 const key=await issuerStorageKey(s);assertScope(s);localStorage.removeItem(key);
}
