import {db,type Product} from "./db";
import {api,refresh,remoteId,useShared,withSharedOperation,SharedNetworkError,scopeBlockedKey,confirmedRoleKey,scheduleMutationRefresh,ensureSharedProductImage} from "./shared";
import {sessionHash} from "./shared-offline";
import {logoutBlocked} from "./logout-state";
import {publishConfirmedProduct} from "./shared-confirmed-mutation";
import {capturePageLifecycle,pageLifecycleEnded,isNavigationInterruption} from "./page-lifecycle";

export type PendingProductSave={id:string;store:string;tokenHash:string;actor?:string;role:"owner"|"staff";item:Product;edit:boolean;src?:string;createdAt:number;rememberTax?:true};
export class ProductSaveUncertain extends Error {constructor(){super("商品を保存したか確認できませんでした。入力内容は保持されています。商品保存結果を確認してください。");this.name="ProductSaveUncertain";}}
// UI-only settlement evidence. Preserve the original error and durable
// journal semantics; a definitive rejection can retire only its exact row.
const rejectedJournals=new WeakMap<object,PendingProductSave>();
export const definitivelyRejectedProductJournal=(error:unknown)=>
  error&&typeof error==="object"?rejectedJournals.get(error):undefined;
export function sameProductJournal(a:PendingProductSave,b:PendingProductSave){
  return a.id===b.id&&a.store===b.store&&a.tokenHash===b.tokenHash&&a.actor===b.actor&&
    a.role===b.role&&a.createdAt===b.createdAt&&a.edit===b.edit&&a.src===b.src&&
    JSON.stringify(a.item)===JSON.stringify(b.item);
}

const writeScope=async()=>{
  const store=remoteId,token=localStorage.getItem("pos.session"),state=useShared.getState(),role=state.active?.role;
  if(logoutBlocked()||!store||!token||state.active?.id!==store||role!=="owner"&&role!=="staff"||state.offline||state.error||!navigator.onLine||localStorage.getItem(scopeBlockedKey()))throw Error("通信復旧まで会計以外の操作はできません");
  const lifecycle=capturePageLifecycle();
  const tokenHash=await sessionHash(token),cache=await db.sharedCache.get("catalog");
  const actor=cache?.tokenHash===tokenHash&&cache.shop.id===store&&cache.shop.role===role?cache.grant.actor:undefined;
  const current=()=>!pageLifecycleEnded(lifecycle)&&!logoutBlocked()&&remoteId===store&&localStorage.getItem("pos.remote")===store&&localStorage.getItem("pos.session")===token&&useShared.getState().active?.id===store&&useShared.getState().active?.role===role&&!useShared.getState().offline&&!useShared.getState().error&&!localStorage.getItem(scopeBlockedKey())&&(!localStorage.getItem(confirmedRoleKey())||localStorage.getItem(confirmedRoleKey())===role);
  if(!current())throw Error("店舗または権限を確認し、開き直してください");
  return {store,token,tokenHash,actor,role,current};
};
// A device preference has the same authorization boundary as a product write.
export async function captureSharedProductPreferenceScope(){
  const scope=await writeScope(),database=db.name;
  const verify=()=>{
    const account=useShared.getState().account;
    if(!scope.current()||db.name!==database||!account?.stores.some(store=>store.id===scope.store&&store.role===scope.role))
      throw Error("店舗または権限を確認し、開き直してください");
  };
  verify();
  return {database,key:JSON.stringify([scope.store,scope.actor?"actor:"+scope.actor:"session:"+scope.tokenHash,scope.role]),verify};
}
function owned(entry:PendingProductSave,scope:Awaited<ReturnType<typeof writeScope>>){return entry.store===scope.store&&entry.role===scope.role&&(entry.tokenHash===scope.tokenHash||Boolean(entry.actor&&scope.actor===entry.actor));}
export async function pendingProductSaves(){
  if(!remoteId)return [];
  // Observe the IndexedDB table before asynchronous WebCrypto authorization.
  // LiveQuery then invalidates even if a cross-tab confirmation deletes a row.
  const rows=await db.pendingProductSaves.toArray();
  const scope=await writeScope();
  return scope.current()?rows.filter(row=>owned(row,scope)):[];
}
function matches(actual:Product|undefined,expected:Product){
  if(expected.deleted)return !actual||Boolean(actual.deleted);
  if(!actual||actual.deleted)return false;
  // Product number/updatedAt are server-assigned. Optional fields omitted by
  // an old client are not interpreted as an instruction to change them.
  return (["name","category","price","stock","taxRate","scanCode","cost","memo","lowStockThreshold"] as const).every(key=>expected[key]===undefined||Object.is(actual[key]??null,expected[key]??null));
}
export async function saveSharedProduct(item:Product,edit:boolean,src?:string,rememberTax?:true){
  const scope=await writeScope();
  const initial=await db.pendingProductSaves.get(item.id);
  if(initial){
    if(!owned(initial,scope))throw Error("商品保存結果を元のアカウントで確認してください");
    if(JSON.stringify([initial.item,initial.edit,initial.src])!==JSON.stringify([item,edit,src]))throw new ProductSaveUncertain();
    // Read authoritative current row before any replay, never invent a new ID.
    try{await refresh();}catch{throw new ProductSaveUncertain();}
    if(!scope.current())throw new ProductSaveUncertain();
    if(src)await ensureSharedProductImage(item.id,scope).catch(()=>undefined);
  }
  let sent=false,confirmed=false,published=false,readback=false;
  let settled:PendingProductSave|undefined;
  try{
    await withSharedOperation(async()=>{
      if(!scope.current())throw new ProductSaveUncertain();
      const existing=await db.pendingProductSaves.get(item.id);
      if(existing){
        if(!owned(existing,scope)||JSON.stringify([existing.item,existing.edit,existing.src])!==JSON.stringify([item,edit,src]))throw new ProductSaveUncertain();
        // The fresh completed snapshot must belong to the same account/role.
        const [snapshot,actual,photo,ref]=await db.transaction("r",db.sharedSync,db.products,db.productImages,db.sharedImageRefs,()=>Promise.all([db.sharedSync.get("snapshot"),db.products.get(item.id),src===undefined?undefined:db.productImages.get(item.id),src===undefined?undefined:db.sharedImageRefs.get(item.id)]));
        if(!snapshot||snapshot.shop.id!==scope.store||snapshot.shop.role!==scope.role||snapshot.tokenHash!==scope.tokenHash||(src!==undefined&&(snapshot.pendingImageIds?.includes(item.id)||ref?.pending===1)))throw new ProductSaveUncertain();
        if(matches(actual,item)&&(src===undefined||(photo?.src??"")===src)&&(!edit||actual?.updatedAt!==item.updatedAt)){
          confirmed=true;published=true;await db.pendingProductSaves.delete(item.id);settled=existing;return;
        }
        if(edit?actual?.updatedAt!==item.updatedAt:Boolean(actual))throw new ProductSaveUncertain();
      }
      if(await db.pendingSales.count())throw Error("未同期の会計を同期してから操作してください");
      if(!scope.current())throw new ProductSaveUncertain();
      // Durable record BEFORE dispatch: power loss, page suspension and missing
      // response are indistinguishable from a server commit. Preserve all fields.
      const staged:PendingProductSave={id:item.id,store:scope.store,tokenHash:scope.tokenHash,actor:scope.actor,role:scope.role,item,edit,src,createdAt:existing?.createdAt??Date.now(),...((existing?existing.rememberTax:rememberTax)&&!edit?{rememberTax:true as const}:{})};
      await db.pendingProductSaves.put(staged);
      try{
        if(!scope.current())throw new ProductSaveUncertain();
        sent=true;
        const result=await api<unknown>("product",{item,edit,src},scope.store,20000,undefined,scope.token);
        confirmed=true;
        published=await publishConfirmedProduct(db,result,item,src,scope,async()=>{
          const staged=await db.pendingProductSaves.get(item.id);
          if(!staged||!owned(staged,scope)||!scope.current())throw new ProductSaveUncertain();
          await db.pendingProductSaves.delete(item.id);
          settled=staged;
        });
        readback=!published;
      }catch(error){
        if(confirmed||sent&&(error instanceof SharedNetworkError||isNavigationInterruption(error))||error instanceof ProductSaveUncertain)throw new ProductSaveUncertain();
        // A server business rejection is definitive for this request. A prior
        // unknown request may still be racing; keep its record unless confirmed.
        if(!existing){
          await db.pendingProductSaves.delete(item.id);
          if(error&&typeof error==="object")rejectedJournals.set(error,staged);
        }
        throw error;
      }
    });
  }finally{
    if(published) scheduleMutationRefresh();
    else if(readback){
      // Legacy response or unusable canonical reply: retain operation until
      // the same-scope server product is visible via authoritative readback.
      try{
        await refresh();
        if(src)await ensureSharedProductImage(item.id,scope);
        await withSharedOperation(()=>db.transaction("rw",db.sharedSync,db.products,db.pendingProductSaves,db.productImages,db.sharedImageRefs,async()=>{
          const snapshot=await db.sharedSync.get("snapshot"),actual=await db.products.get(item.id);
          if(!scope.current()||!snapshot||snapshot.shop.id!==scope.store||snapshot.shop.role!==scope.role||
            snapshot.tokenHash!==scope.tokenHash||!matches(actual,item))throw new ProductSaveUncertain();
          if(src!==undefined){
            const [photo,ref]=await Promise.all([db.productImages.get(item.id),db.sharedImageRefs.get(item.id)]);
            if(ref?.pending===1||snapshot.pendingImageIds?.includes(item.id)||(photo?.src??"")!==src)throw new ProductSaveUncertain();
          }
          const staged=await db.pendingProductSaves.get(item.id);
          if(!staged||!owned(staged,scope))throw new ProductSaveUncertain();
          await db.pendingProductSaves.delete(item.id);
          if(!scope.current())throw new ProductSaveUncertain();
          settled=staged;
        }));
      }catch{throw new ProductSaveUncertain();}
    }else if(sent)await refresh().catch(()=>undefined);
  }
  return settled;
}
export async function confirmPendingProductSave(entry:PendingProductSave){return saveSharedProduct(entry.item,entry.edit,entry.src,entry.rememberTax);}

/** Explicitly abandon only the retained input, never the server product.
 * Required for a concurrent edit/ID conflict that cannot be confirmed as ours. */
export async function discardUncertainProductInput(entry:PendingProductSave,confirm:(current:Product|undefined)=>Promise<boolean>){
  const scope=await writeScope();if(!owned(entry,scope))throw Error("商品保存結果を元のアカウントで確認してください");
  await refresh();if(!scope.current())throw new ProductSaveUncertain();
  const read=()=>db.transaction("r",db.sharedSync,db.products,async()=>{
    const snapshot=await db.sharedSync.get("snapshot");
    if(!scope.current()||!snapshot||snapshot.shop.id!==scope.store||snapshot.shop.role!==scope.role||snapshot.tokenHash!==scope.tokenHash)throw new ProductSaveUncertain();
    const row=await db.products.get(entry.id);return row?.deleted?undefined:row;
  });
  const current=await read();
  if(!await confirm(current))return false;
  await refresh();if(!scope.current())throw new ProductSaveUncertain();
  await withSharedOperation(async()=>{
    const latest=await read();
    if(JSON.stringify(latest)!==JSON.stringify(current))throw new ProductSaveUncertain();
    await db.transaction("rw",db.pendingProductSaves,async()=>{
      const pending=await db.pendingProductSaves.get(entry.id);
      if(!scope.current()||!pending||!owned(pending,scope)||JSON.stringify(pending)!==JSON.stringify(entry))throw new ProductSaveUncertain();
      await db.pendingProductSaves.delete(entry.id);
      if(!scope.current())throw new ProductSaveUncertain();
    });
  });
  return true;
}
