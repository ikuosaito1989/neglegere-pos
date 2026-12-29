import {db,type Product} from "./db";
import {api,refresh,remoteId,useShared,withSharedOperation,SharedNetworkError,scopeBlockedKey} from "./shared";
import {sessionHash} from "./shared-offline";
import {logoutBlocked} from "./logout-state";
import {isNavigationInterruption} from "./page-lifecycle";

export type PendingProductSave={id:string;store:string;tokenHash:string;actor?:string;role:"owner"|"staff";item:Product;edit:boolean;src?:string;createdAt:number};
export class ProductSaveUncertain extends Error {constructor(){super("商品を保存したか確認できませんでした。入力内容は保持されています。商品保存結果を確認してください。");this.name="ProductSaveUncertain";}}
const writeScope=async()=>{
  const store=remoteId,token=localStorage.getItem("pos.session"),state=useShared.getState(),role=state.active?.role;
  if(logoutBlocked()||!store||!token||state.active?.id!==store||role!=="owner"&&role!=="staff"||state.offline||state.error||!navigator.onLine||localStorage.getItem(scopeBlockedKey()))throw Error("通信復旧まで会計以外の操作はできません");
  const tokenHash=await sessionHash(token),cache=await db.sharedCache.get("catalog");
  const actor=cache?.tokenHash===tokenHash&&cache.shop.id===store&&cache.shop.role===role?cache.grant.actor:undefined;
  const current=()=>!logoutBlocked()&&remoteId===store&&localStorage.getItem("pos.remote")===store&&localStorage.getItem("pos.session")===token&&useShared.getState().active?.id===store&&useShared.getState().active?.role===role&&!useShared.getState().offline&&!useShared.getState().error&&!localStorage.getItem(scopeBlockedKey());
  if(!current())throw Error("店舗または権限を確認し、開き直してください");
  return {store,token,tokenHash,actor,role,current};
};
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
  return (["name","category","price","stock","taxRate","scanCode","cost","memo"] as const).every(key=>expected[key]===undefined||Object.is(actual[key]??null,expected[key]??null));
}
export async function saveSharedProduct(item:Product,edit:boolean,src?:string){
  const scope=await writeScope();
  const initial=await db.pendingProductSaves.get(item.id);
  if(initial){
    if(!owned(initial,scope))throw Error("商品保存結果を元のアカウントで確認してください");
    if(JSON.stringify([initial.item,initial.edit,initial.src])!==JSON.stringify([item,edit,src]))throw new ProductSaveUncertain();
    // Read authoritative current row before any replay, never invent a new ID.
    try{await refresh();}catch{throw new ProductSaveUncertain();}
    if(!scope.current())throw new ProductSaveUncertain();
  }
  let sent=false,confirmed=false;
  try{
    await withSharedOperation(async()=>{
      if(!scope.current())throw new ProductSaveUncertain();
      const existing=await db.pendingProductSaves.get(item.id);
      if(existing){
        if(!owned(existing,scope)||JSON.stringify([existing.item,existing.edit,existing.src])!==JSON.stringify([item,edit,src]))throw new ProductSaveUncertain();
        // The fresh completed snapshot must belong to the same account/role.
        const [snapshot,actual,photo]=await db.transaction("r",db.sharedSync,db.products,db.productImages,()=>Promise.all([db.sharedSync.get("snapshot"),db.products.get(item.id),db.productImages.get(item.id)]));
        if(!snapshot||snapshot.shop.id!==scope.store||snapshot.shop.role!==scope.role||snapshot.tokenHash!==scope.tokenHash||snapshot.pendingImageIds?.includes(item.id))throw new ProductSaveUncertain();
        if(matches(actual,item)&&(src===undefined||(photo?.src??"")===src)&&(!edit||actual?.updatedAt!==item.updatedAt)){
          confirmed=true;await db.pendingProductSaves.delete(item.id);return;
        }
        if(edit?actual?.updatedAt!==item.updatedAt:Boolean(actual))throw new ProductSaveUncertain();
      }
      if(await db.pendingSales.count())throw Error("未同期の会計を同期してから操作してください");
      if(!scope.current())throw new ProductSaveUncertain();
      // Durable record BEFORE dispatch: power loss, page suspension and missing
      // response are indistinguishable from a server commit. Preserve all fields.
      await db.pendingProductSaves.put({id:item.id,store:scope.store,tokenHash:scope.tokenHash,actor:scope.actor,role:scope.role,item,edit,src,createdAt:existing?.createdAt??Date.now()});
      try{
        if(!scope.current())throw new ProductSaveUncertain();
        sent=true;
        await api("product",{item,edit,src},scope.store,20000,undefined,scope.token);
        confirmed=true;
        await db.pendingProductSaves.delete(item.id);
      }catch(error){
        if(confirmed||sent&&(error instanceof SharedNetworkError||isNavigationInterruption(error))||error instanceof ProductSaveUncertain)throw new ProductSaveUncertain();
        // A server business rejection is definitive for this request. A prior
        // unknown request may still be racing; keep its record unless confirmed.
        if(!existing)await db.pendingProductSaves.delete(item.id);
        throw error;
      }
    });
  }finally{
    if(sent||confirmed)await refresh().catch(()=>undefined);
  }
}
export async function confirmPendingProductSave(entry:PendingProductSave){return saveSharedProduct(entry.item,entry.edit,entry.src);}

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
