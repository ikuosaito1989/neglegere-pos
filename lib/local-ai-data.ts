import Dexie,{type Table} from "dexie";
import { db } from "./db";
import { useShared, remoteId } from "./shared";
import { localShopSelectionStamp, currentShopId, shopGeneration, localShops, sharedDestination } from "./shops";
import { capturedTime, sessionHash } from "./shared-offline";
import { executeStoreQuery, QUERY_MAX_ROWS } from "./query-runtime";
import type { StoreQuery } from "./store-query";

export type LocalScope={key:string;name:string;role:"local"|"owner"|"staff"|"cashier";stamp:string;token:string;store:string;version?:number;lastSync?:number;offline:boolean;canQuery:boolean};
function assertVisible(){if(document.hidden)throw Error("scope");}
export async function localScope():Promise<LocalScope>{
 assertVisible();
 const selected=localStorage.getItem("pos.remote")||"";
 if(selected!==(remoteId||""))throw Error("scope");
 const token=localStorage.getItem("pos.session")||"";
 const stamp=localShopSelectionStamp();
 if(!remoteId){
  const shop=localShops().find(s=>s.id===currentShopId);
  if(!shop||sharedDestination(currentShopId))throw Error("scope");
  const key=await sessionHash(JSON.stringify(["local",shopGeneration??"",currentShopId,token]));
  return {key,name:shop.name,role:"local",stamp,token,store:currentShopId,offline:!navigator.onLine,canQuery:true};
 }
 if(!token)throw Error("scope");
 const digest=await sessionHash(token);
 const state=useShared.getState(),offline=!navigator.onLine||state.offline;
 const cache=await db.sharedCache.get("catalog"),snapshot=await db.sharedSync.get("snapshot");
 const shop=state.active;
 if(!shop||shop.id!==remoteId||state.error||state.syncingInitial||localStorage.getItem("pos.session")!==token||localStorage.getItem("pos.remote")!==remoteId)throw Error("scope");
 if(offline){
  if(!cache||cache.tokenHash!==digest||cache.shop.id!==remoteId||cache.shop.role!==shop.role)throw Error("scope");
  capturedTime(cache);
 }else if(!state.account?.stores.some(s=>s.id===remoteId&&s.role===shop.role))throw Error("scope");
 const key=await sessionHash(JSON.stringify(["shared",remoteId,digest,shop.role]));
 const complete=Boolean(snapshot&&snapshot.shop.id===remoteId&&snapshot.shop.role===shop.role&&snapshot.tokenHash===digest&&!snapshot.dirtyProductIds?.length&&!state.pendingCount&&!state.syncError);
 return {key,name:shop.name,role:shop.role,stamp,token,store:remoteId,version:snapshot?.version,lastSync:cache?.receivedAt,offline,canQuery:shop.role==="owner"&&complete};
}
export async function assertLocalScope(previous:LocalScope,query=false){
 const now=await localScope();
 if(now.key!==previous.key||now.stamp!==previous.stamp||now.token!==previous.token||
   (query&&(!previous.canQuery||!now.canQuery||now.version!==previous.version)))throw Error("scope");
 return now;
}
export async function localQuery(query:StoreQuery,scope:LocalScope){
 if(!scope.canQuery||query.confirm)throw Error("scope");
 const current=await assertLocalScope(scope,true);
 const digest=current.role==="owner"?await sessionHash(current.token):undefined;
 const answer=await db.transaction("r",[db.sharedSync,db.sharedCache,db.pendingSales,db.sharedImports,db.products,db.sales,db.saleItems],async()=>{
  // Check only the pinned selected store database, never a model-provided store ID.
  if(document.hidden||localShopSelectionStamp()!==scope.stamp||(localStorage.getItem("pos.session")||"")!==scope.token||(localStorage.getItem("pos.remote")||"")!==(remoteId||""))throw Error("scope");
  if(current.role==="owner"){
   const snap=await db.sharedSync.get("snapshot");
   if(!snap||snap.version!==scope.version||snap.shop.id!==scope.store||snap.shop.role!=="owner"||snap.tokenHash!==digest||snap.dirtyProductIds?.length||await db.pendingSales.count()||await db.sharedImports.count())throw Error("scope");
   if(current.offline){const c=await db.sharedCache.get("catalog");if(!c||c.tokenHash!==digest||c.shop.id!==scope.store||c.shop.role!=="owner")throw Error("scope");capturedTime(c);}
  }
  const products=query.from==="products",sales=!products,items=query.from==="sale_lines";
  if((products&&await db.products.count()>QUERY_MAX_ROWS)||(sales&&await db.sales.count()>QUERY_MAX_ROWS)||(items&&await db.saleItems.count()>QUERY_MAX_ROWS))
    return "データ量が集計の安全上限を超えたため回答できません。";
  return executeStoreQuery(query,products?await db.products.toArray():[],sales?await db.sales.toArray():[],items?await db.saleItems.toArray():[],[]);
 });
 await assertLocalScope(scope,true);
 return answer;
}

export type LocalMessage={id:string;q:string;answer?:string;article?:string;note?:string;error?:string};
export type LocalThread={id:string;scope:string;title:string;updated:string;revision:number;messages:LocalMessage[]};
// Local conversations are separate from cloud history and existing business data.
// A session hash, store and role bind shared history; no plain bearer credential is persisted here.
let historyDb: (Dexie&{threads:Table<LocalThread,string>})|undefined;
function history(){
 if(!historyDb){
  historyDb=new Dexie("neglegere-pos-local-ai-history") as Dexie&{threads:Table<LocalThread,string>};
  historyDb.version(1).stores({threads:"id,scope,updated"});
 }return historyDb.threads;
}
export async function listLocalThreads(scope:LocalScope){
 await assertLocalScope(scope);
 const rows=await history().where("scope").equals(scope.key).toArray();
 await assertLocalScope(scope);return rows.sort((a,b)=>b.updated.localeCompare(a.updated));
}
export async function readLocalThread(scope:LocalScope,id:string){
 await assertLocalScope(scope);
 const row=await history().get(id);
 if(!row||row.scope!==scope.key)throw Error("scope");
 await assertLocalScope(scope);return row;
}
export async function saveLocalThread(scope:LocalScope,thread:LocalThread){
 await assertLocalScope(scope);
 if(thread.scope!==scope.key||thread.messages.length>100)throw Error("limit");
 await history().db.transaction("rw",history(),async()=>{
  const old=await history().get(thread.id);
  if(old&&(old.scope!==scope.key||thread.revision!==old.revision+1))throw Error("scope");
  if(!old&&await history().where("scope").equals(scope.key).count()>=40)throw Error("limit");
  await history().put(thread);
 });
}
export async function removeLocalThread(scope:LocalScope,id:string){
 await readLocalThread(scope,id);
 await history().db.transaction("rw",history(),async()=>{const t=await history().get(id);if(!t||t.scope!==scope.key)throw Error("scope");await history().delete(id);});
}
