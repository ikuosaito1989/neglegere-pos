import {z} from "zod";
import {db,product,type Product} from "./db";
import {api,confirmedRoleKey,remoteId,refresh,scheduleMutationRefresh,scopeBlockedKey,useShared,withSharedOperation,SharedNetworkError} from "./shared";
import {logoutBlocked} from "./logout-state";
import {capturePageLifecycle,pageLifecycleEnded} from "./page-lifecycle";
import {currentShopId,localShopSelectionStamp,sharedDestination} from "./shops";
import {sessionHash} from "./shared-offline";
import {withCartWriteLock} from "./cart-drafts";
import {publishConfirmedTransaction} from "./shared-confirmed-mutation";
import {inventoryChangeInput,inventoryCursor,inventoryDraftSchema,inventoryMovement,inventoryOperation,stockMovement,type InventoryChangeInput,type InventoryCursor,type InventoryDraft,type InventoryDraftScope,type StoredInventoryDraft,type PendingInventoryAdjustment} from "./inventory-model";
export {isLowStock} from "./inventory-model";
export type {InventoryChangeInput,InventoryDraft,InventoryMovement} from "./inventory-model";
export type InventoryHistoryCursor=InventoryCursor;

class ScopeChanged extends Error {}
export class InventoryAdjustmentUncertain extends Error {
  constructor(){super("在庫変更の結果が未確定です。同じ内容で再確認してください。");this.name="InventoryAdjustmentUncertain";}
}
const pendingMessage="未確定の在庫変更があります。同じ内容で結果を確認してください";
const scopeMessage="店舗・権限を確認して開き直してください";
type Scope={record:InventoryDraftScope;current:()=>boolean;guard:()=>void;token?:string};
async function captureScope():Promise<Scope>{
  const localSelection=()=>typeof window==="undefined"?null:localShopSelectionStamp();
  const selection=localSelection(),store=remoteId,lifecycle=capturePageLifecycle();
  let token:string|undefined,role:"owner"|"staff"|undefined,tokenHash:string|undefined,actor:string|undefined,witness:string|null=null;
  if(store){
    const state=useShared.getState();
    if(state.active?.id!==store||!(state.active.role==="owner"||state.active.role==="staff")||state.account?.inventoryManagement!==true)throw new ScopeChanged(scopeMessage);
    role=state.active.role;
    token=localStorage.getItem("pos.session")??undefined;
    if(!token)throw new ScopeChanged(scopeMessage);
    witness=localStorage.getItem(confirmedRoleKey());
    tokenHash=await sessionHash(token);
    const cache=await db.sharedCache.get("catalog");
    actor=cache?.shop.id===store&&cache.shop.role===role&&cache.tokenHash===tokenHash?cache.grant.actor:undefined;
  }
  const current=()=>{
    if(pageLifecycleEnded(lifecycle))return false;
    if(!store)return selection===localSelection()&&!sharedDestination(currentShopId)&&(typeof window==="undefined"||!localStorage.getItem("pos.remote"));
    const state=useShared.getState();
    return Boolean(!logoutBlocked()&&state.active?.id===store&&state.active.role===role&&state.account?.inventoryManagement===true&&state.account.stores.some(s=>s.id===store&&s.role===role)
      &&navigator.onLine&&!state.offline&&!state.error&&token&&localStorage.getItem("pos.session")===token&&(localStorage.getItem("pos.remote")??sessionStorage.getItem("pos.remote"))===store
      &&!localStorage.getItem(scopeBlockedKey())&&localStorage.getItem(confirmedRoleKey())===witness&&(!witness||witness===role));
  };
  const guard=()=>{if(!current())throw new ScopeChanged(scopeMessage);};
  guard();return {record:{store,role,tokenHash,actor},current,guard,token};
}
function owned(row:InventoryDraftScope,scope:Scope){
  const r=scope.record;
  return row.store===r.store&&row.role===r.role&&(row.store===null||row.tokenHash===r.tokenHash||Boolean(row.actor&&row.actor===r.actor));
}
function exact(a:Pick<InventoryDraft,"operationId"|"lines">,b:Pick<InventoryDraft,"operationId"|"lines">){
  return a.operationId===b.operationId&&JSON.stringify(a.lines)===JSON.stringify(b.lines);
}
export async function loadInventoryDraft():Promise<InventoryDraft|undefined>{
  // Observe both tables before asynchronous authorization so UI can watch changes.
  const [draft,pending]=await Promise.all([db.inventoryDrafts.get("current"),db.pendingInventoryAdjustments.get("current")]);
  const scope=await captureScope();
  scope.guard();
  if(pending){
    if(!owned(pending,scope))throw new ScopeChanged("元のアカウントで在庫変更結果を確認してください");
    return inventoryDraftSchema.parse(pending);
  }
  return draft&&owned(draft,scope)?inventoryDraftSchema.parse(draft):undefined;
}
export async function saveInventoryDraft(draft:InventoryDraft|undefined):Promise<void>{
  if(draft?.pending)throw Error("在庫変更結果の確認が必要です");
  const validated=draft?.lines.length?inventoryDraftSchema.parse(draft):undefined,scope=await captureScope();
  const write=()=>db.transaction("rw",db.inventoryDrafts,db.pendingInventoryAdjustments,async()=>{
    scope.guard();
    if(await db.pendingInventoryAdjustments.get("current"))throw Error(pendingMessage);
    const current=await db.inventoryDrafts.get("current");
    // Never replace another person's unfinished draft during uncertain auth.
    if(current&&!owned(current,scope))throw new ScopeChanged(scopeMessage);
    if(validated)await db.inventoryDrafts.put({...validated,id:"current",...scope.record});
    else await db.inventoryDrafts.delete("current");
    scope.guard();
  });
  if(remoteId)await withSharedOperation(write);else await withCartWriteLock(db.name,write);
}

async function localAdjust(lines:InventoryChangeInput[],operationId:string,scope:Scope){
  return withCartWriteLock(db.name,()=>db.transaction("rw",db.products,db.inventoryMovements,db.inventoryDrafts,db.pendingInventoryAdjustments,async()=>{
    scope.guard();
    // Indexed operation lookup permits exact re-confirmation after page/OS loss
    // without repeating an already committed absolute stock adjustment.
    const prior=await db.inventoryMovements.where("operationId").equals(operationId).toArray();
    if(prior.length){
      if(prior.length!==lines.length||lines.some(l=>!prior.some(m=>m.productId===l.productId&&m.kind===l.kind&&m.reason===l.reason&&m.before===l.expectedStock&&m.after===l.stock)))
        throw Error("同じ在庫変更IDの内容が異なります");
      const draft=await db.inventoryDrafts.get("current");
      if(draft?.operationId===operationId)await db.inventoryDrafts.delete("current");
      scope.guard();return;
    }
    const draft=await db.inventoryDrafts.get("current");
    if(draft&&!exact(draft,{operationId,lines}))throw Error("編集中の棚卸し内容を完了するか取り消してください");
    const rows=await db.products.bulkGet(lines.map(l=>l.productId));
    const now=Date.now();
    const updates=rows.map((p,i)=>{
      const l=lines[i];
      if(!p||p.deleted||p.stock===null||p.stock!==l.expectedStock||p.updatedAt!==l.expectedUpdatedAt)
        throw Error("商品が更新されました。在庫を確認し直してください");
      // Every counted row changes its revision, even a check with delta=0.
      return product.parse({...p,stock:l.stock,updatedAt:Math.max(p.updatedAt+1,now),productUpdatedAt:p.productUpdatedAt??p.updatedAt});
    });
    const movements=updates.map((p,i)=>stockMovement(rows[i],p,lines[i].kind,p.updatedAt,operationId,lines[i].reason)!);
    await db.products.bulkPut(updates);
    await db.inventoryMovements.bulkAdd(movements);
    await db.inventoryDrafts.delete("current");
    scope.guard();
  }));
}

/** A shared adjustment is committed once on the server with a durable receipt.
 * We never apply potentially stale returned products: the fresh authorized
 * synchronizer publishes authoritative rows and reconciles all other changes.
 */
async function sharedAdjust(lines:InventoryChangeInput[],operationId:string,scope:Scope){
  const expected={operationId,lines};
  let dispatched=false,published=false;
  try {
    await withSharedOperation(async()=>{
      scope.guard();
      const prior=await db.pendingInventoryAdjustments.get("current");
      if(prior&&(!owned(prior,scope)||!exact(prior,expected)))throw new InventoryAdjustmentUncertain();
      // Pending responses from another actor remain protected until reconciled.
      if(await db.pendingSales.count())throw Error("未同期の会計を同期してから操作してください");
      const pending=await db.transaction("rw",db.inventoryDrafts,db.pendingInventoryAdjustments,db.sharedSync,async()=>{
        scope.guard();
        const snapshot=await db.sharedSync.get("snapshot");
        if(!snapshot||snapshot.shop.id!==scope.record.store||snapshot.shop.role!==scope.record.role||snapshot.tokenHash!==scope.record.tokenHash)
          throw new ScopeChanged(scopeMessage);
        const existing=await db.pendingInventoryAdjustments.get("current");
        if(existing){if(!owned(existing,scope)||!exact(existing,expected))throw new InventoryAdjustmentUncertain();return existing;}
        const draft=await db.inventoryDrafts.get("current");
        if(draft&&(!owned(draft,scope)||!exact(draft,expected)))throw Error("編集中の棚卸し内容を完了するか取り消してください");
        const row:PendingInventoryAdjustment={id:"current",...scope.record,...expected,updatedAt:Date.now(),pending:true};
        await db.pendingInventoryAdjustments.put(row);
        scope.guard();return row;
      });
      let acknowledged=false;
      try{
        scope.guard();dispatched=true;
        const result=z.object({operationId:z.uuid(),version:z.number().int().nonnegative().safe(),products:product.array()})
          .safeParse(await api<unknown>("inventoryAdjust",expected,scope.record.store,20000,undefined,scope.token));
        if(!result.success||result.data.operationId!==operationId||result.data.products.length!==lines.length||
          new Set(result.data.products.map(p=>p.id)).size!==lines.length||
          result.data.products.some(p=>!lines.some(l=>l.productId===p.id&&l.stock===p.stock)))throw new InventoryAdjustmentUncertain();
        acknowledged=true;
        scope.guard();
        await db.transaction("rw",db.tables,async()=>{
          scope.guard();
          const current=await db.pendingInventoryAdjustments.get("current");
          if(!current||!owned(current,scope)||!exact(current,pending))throw new InventoryAdjustmentUncertain();
          const snapshot=await db.sharedSync.get("snapshot");
          if(!snapshot||snapshot.shop.id!==scope.record.store||snapshot.shop.role!==scope.record.role||snapshot.tokenHash!==scope.record.tokenHash||await db.pendingSales.count())
            throw new InventoryAdjustmentUncertain();
          if(snapshot.version>=result.data.version){
            // A retry may return an old receipt; the current authoritative
            // version is already newer. Never overwrite its product rows.
            published=true;
          }else{
            published=await publishConfirmedTransaction(db,{...result.data,sales:[],saleItems:[],cashSessions:[],cashMovements:[]},{
              store:scope.record.store!,role:scope.record.role!,tokenHash:scope.record.tokenHash!,current:scope.current,
            });
            if(!published)throw new InventoryAdjustmentUncertain();
          }
          await db.pendingInventoryAdjustments.delete("current");
          const draft=await db.inventoryDrafts.get("current");
          if(draft&&owned(draft,scope)&&draft.operationId===operationId)await db.inventoryDrafts.delete("current");
          scope.guard();
        });
      }catch(error){
        const verifiedConflict=error instanceof Error&&error.message==="在庫が更新されています。再読み込みして確認してください";
        if(acknowledged||prior&&!verifiedConflict||error instanceof SharedNetworkError||error instanceof ScopeChanged||error instanceof InventoryAdjustmentUncertain||!scope.current())
          throw new InventoryAdjustmentUncertain();
        // A fresh definitive rejection or an authoritative receipt-first CAS
        // conflict proves there is no earlier committed operation.
        // Keep the counted input; user may recount after synchronizing.
        await db.transaction("rw",db.inventoryDrafts,db.pendingInventoryAdjustments,async()=>{
          scope.guard();
          const current=await db.pendingInventoryAdjustments.get("current");
          if(!current||!owned(current,scope)||!exact(current,pending))throw new InventoryAdjustmentUncertain();
          const draft:StoredInventoryDraft={...pending,pending:false};
          await db.inventoryDrafts.put(draft);
          await db.pendingInventoryAdjustments.delete("current");
          scope.guard();
        });
        throw error;
      }
    });
  }finally{
    if(dispatched&&scope.current()){if(published)scheduleMutationRefresh();else await refresh().catch(()=>undefined);}
  }
}
export async function adjustInventory(lines:InventoryChangeInput[],operationId:string):Promise<void>{
  const validated=inventoryOperation.parse({lines,operationId});
  const scope=await captureScope();
  if(remoteId)return sharedAdjust(validated.lines,validated.operationId,scope);
  return localAdjust(validated.lines,validated.operationId,scope);
}
const historyOptions=z.object({cursor:inventoryCursor.optional(),productId:inventoryChangeInput.shape.productId.optional(),limit:z.number().int().min(1).max(100).optional()});
export async function inventoryHistory(options:{cursor?:InventoryCursor;productId?:string;limit?:number}={}){
  const {cursor,productId,limit=100}=historyOptions.parse(options),scope=await captureScope();
  if(remoteId){
    const response=z.object({movements:inventoryMovement.array().max(100),nextCursor:inventoryCursor.optional(),version:z.number().int().nonnegative().safe()})
      .parse(await api<unknown>("inventoryHistory",{cursor,productId},scope.record.store,20000,undefined,scope.token));
    scope.guard();
    if(productId&&response.movements.some(m=>m.productId!==productId))throw new ScopeChanged(scopeMessage);
    if(response.movements.length<=limit)return response;
    const movements=response.movements.slice(0,limit),last=movements.at(-1)!;
    return {...response,movements,nextCursor:{createdAt:last.createdAt,id:last.id}};
  }
  return db.transaction("r",db.inventoryMovements,async()=>{
    scope.guard();const query=productId
      ?db.inventoryMovements.where("[productId+createdAt+id]").between([productId,0,""],cursor?[productId,cursor.createdAt,cursor.id]:[productId,Number.MAX_SAFE_INTEGER,"\uffff"],true,false)
      :cursor?db.inventoryMovements.where("[createdAt+id]").below([cursor.createdAt,cursor.id]):db.inventoryMovements.orderBy("[createdAt+id]");
    const rows=await query.reverse().limit(limit+1).toArray(),movements=rows.slice(0,limit),last=movements.at(-1);
    scope.guard();
    return {movements,nextCursor:rows.length>limit&&last?{createdAt:last.createdAt,id:last.id}:undefined};
  });
}
