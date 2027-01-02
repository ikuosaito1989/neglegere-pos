import {validProductImage} from "./product-image";
import { native, bearer } from "./platform";
import type {SharedSyncProgress} from "./shared-sync-progress";
import {StoreConfirmation,StoreConfirmationStopped,storeTimeoutMessage,storeCancelledMessage,type ConfirmationStage} from "./store-confirmation";
import { logoutBlocked, logoutApiLock, logoutMessage } from "./logout-state";
import {isTransientIdbError, retryIdbRead, sharedStorageMessage, syncReason} from "./shared-recovery";
import { publicErrorMessage, reportPublicError } from "./public-error";
import {capturePageLifecycle,pageLifecycleEnded,isNavigationInterruption,isInterruptedNetworkRead} from "./page-lifecycle";
import {confirmDiscardApproval,authorizedReload} from "./unsaved-drafts";
import {cancelPendingNavigation,cancelDetailPresentation} from "./detail-transition";
import { isStorageQuotaError, noteStorageFailure } from "./device-storage";
import { assertTaxRateAvailable } from "./tax-rate";
import {
  shops,
  currentShopId,
  sourceKey,
  archiveKey,
  sharedDestination,
  clearSharedSelection,
} from "./shops";
import { create } from "zustand";
import Dexie from "dexie";
import { applyProofRows, applyImageRows, reconcileFullRows, sameImage, type ImageReference } from "./shared-assets";
import type { MutationScope } from "./shared-confirmed-mutation";
import {affectedReportSaleIds,updateReportIndex,invalidateReportIndex} from "./report-index";

import { usePOS, notify } from "./store";
import type { db as shopDatabase, Photo } from "./db";
import {
  capturedTime,
  offlineCheckoutExpiredMessage,
  OfflineCheckoutExpiredError,
  type OfflineCheckoutClock,
  checkoutReplayPayload,
  rejectCheckout,
  sessionHash,
  stageCheckout,
  productProof,
  type CheckoutPayload,
  type OfflineGrant,
  type SharedCache,
  type SharedSync,
  type PendingProductImport,
} from "./shared-offline";
export type Role = "owner" | "staff" | "cashier";
export const labels = {
  owner: "管理者",
  staff: "スタッフ",
  cashier: "レジのみ",
};
export type SharedShop = {
  id: string;
  name: string;
  source?: string;
  role: Role;
};
export type Account = {
  taxRateOne?: true;
  canManageStores?: boolean;
  cashClosing?: boolean;
  productScanCodes?: boolean;
  productDetails?: boolean;
  inventoryManagement?: true;
  checkoutDiscounts?: boolean;
  adHocCheckout?: boolean;
  checkoutNotes?: boolean;
  offlineCheckout?: boolean;
  deltaSync?: boolean;
  batchProductImages?: boolean;
  productImageWebP?: true;
  targetedPayment?: boolean;
  renewOfflineGrant?: boolean;
  keysetSync?: boolean;
  productBulkImport?: boolean;
  refundSignatures?: boolean;
  receipts?: boolean;
  storeProfiles?: boolean;
  staffDisplayNames?: boolean;
  storageUsage?: boolean;
  accountStorageUsage?: boolean;
  accountHelpUsage?: boolean;
  owner: boolean;
  name: string;
  // Fresh, authenticated account API only. Never stored in the POS database.
  identity?: { provider:"google"; email:string; displayName:string|null };
  // The server's store-local effective name belongs to this account only.
  // Optional for compatibility with an older account API.
  stores: (SharedShop & {displayName?:string})[];
  members: { staff: string; role: Role; name: string; store: string; nameRevision?: number }[];
  invitations: {
    id: string;
    targets: string;
    expires: number;
    consumed: number;
    revoked: number;
  }[];
};
export function ownStaffStore(account:Account|null,store:string|null) {
  return account&&!account.owner&&store?account.stores.find(item=>item.id===store&&item.role!=="owner"):undefined;
}
export function effectiveStaffDisplayName(shop:Account["stores"][number]|undefined) {
  const name=shop?.displayName;
  return typeof name==="string"&&name.trim()?name:undefined;
}
function readSharedSelection() {
  if (typeof window === "undefined" || logoutBlocked()) return null;
  const saved = localStorage.getItem("pos.remote");
  if (saved !== null) return saved || null;
  const previous = sessionStorage.getItem("pos.remote");
  if (previous) localStorage.setItem("pos.remote", previous);
  return previous;
}
export const remoteId = readSharedSelection();
export const useShared = create(() => ({
  account: null as Account | null,
  archived: null as string | null,
  active: null as SharedShop | null,
  // Publish each usable catalog even when account and permissions are unchanged.
  catalogVersion: 0,
  refreshing: false,
  error: "",
  offline: false,
  offlineCheckoutClock: undefined as OfflineCheckoutClock | undefined,
  offlineExpiryStatus: undefined as "uncommitted" | "uncertain" | undefined,
  cachedCheckoutDiscounts:false,
  cachedCheckoutNotes: false,
  pendingCount: 0,
  syncError: "",
  syncingInitial: false,
  imageFetchStore: null as string | null,
  syncProgress: null as SharedSyncProgress | null,
  confirmationPaused:false,
}));
// A revoked/invalidated scope can be discovered in this same document by an
// asynchronous account/read response, without a cross-window storage event.
// Discard any obsolete viewport snapshot and staged navigation before paint.
if(typeof window!=="undefined")useShared.subscribe((next,previous)=>{
  if(previous.active&&(next.active?.id!==previous.active.id||next.active.role!==previous.active.role)){
    cancelPendingNavigation();cancelDetailPresentation();
  }
});
// A fresh tap must re-check the clock even if the preceding render was
// suspended or its timer hasn't run. The durable authorization/proof checks
// in resolveScope and stageCheckout remain the final authority.
export function offlineCheckoutBlocked(state = useShared.getState(), now = Date.now()) {
  if (!remoteId || !state.offline) return false;
  if (!state.active || !state.offlineCheckoutClock) return true;
  try { capturedTime(state.offlineCheckoutClock, now); return false; }
  catch { return true; }
}

export async function canSwitchShared(recovery = false) {
  if (!remoteId) return true;
  if(recovery&&!useShared.getState().active)return true;
  const { db } = await import("./db");
  if (!navigator.onLine || useShared.getState().offline) {
    notify("再接続してから店舗を切り替えてください");
    return false;
  }
  if (await db.pendingSales.count() && !(recovery && !useShared.getState().active)) {
    notify("未同期の会計を同期してから店舗を切り替えてください");
    return false;
  }
  return true;
}
export async function selectShared(id?: string, recovery = false) {
  if(logoutBlocked())return;
  if (usePOS.getState().cart.length)
    return notify("会計を完了するか、カートを空にしてください");
  const approval=await confirmDiscardApproval();
  if (!approval || !await canSwitchShared(recovery)) return;
  if (!recovery && (remoteId || !sharedDestination(currentShopId))) {
    try { const { assertNoActiveCart } = await import("./cart-drafts"); await assertNoActiveCart(); }
    catch (error) { if(!isNavigationInterruption(error)){reportPublicError(error);notify(publicErrorMessage(error,"カートを確認してください"));} return; }
  }
  if (!approval()||logoutBlocked()) return;
  if (id) {
    localStorage.removeItem("pos.pick");
    localStorage.setItem("pos.remote", id);
  } else {
    localStorage.setItem("pos.pick", "1");
    clearSharedSelection();
  }
  authorizedReload(true);
}
export class SharedNetworkError extends Error {}
class SharedScopeError extends SharedNetworkError {}
class SharedPermissionError extends Error {}
export const scopeBlockedKey=()=> "pos.sharedScopeBlocked:"+remoteId;
export const confirmedRoleKey=()=> "pos.sharedConfirmedRole:"+remoteId;
function roleMatches(role:Role){const confirmed=localStorage.getItem(confirmedRoleKey());return !confirmed||confirmed===role;}
function selectedScope(){return localStorage.getItem("pos.remote")??sessionStorage.getItem("pos.remote");}
function currentScope(token:string){return !logoutBlocked()&&localStorage.getItem("pos.session")===token&&(!remoteId||selectedScope()===remoteId);}
function assertRefreshScope(token:string,lifecycle:number){
  if(pageLifecycleEnded(lifecycle))throw new SharedNavigationInterrupted();
  if(!currentScope(token))throw new SharedScopeError("店舗またはログイン状態が変更されました");
}
function blockSharedStorage(error=""){
  useShared.setState({active:null,account:null,offline:false,error,syncingInitial:false,syncProgress:null,offlineCheckoutClock:undefined,offlineExpiryStatus:undefined,cachedCheckoutDiscounts:false,cachedCheckoutNotes:false});
}
export function sharedStorageReadInterrupted(){if(remoteId)blockSharedStorage();}
export function sharedStorageReadFailed(error:unknown){
  if(!remoteId||isNavigationInterruption(error))return;
  if(isStorageQuotaError(error))noteStorageFailure(error);
  blockSharedStorage(isStorageQuotaError(error)?"端末の保存容量が不足しています。空き容量を確保して再同期してください":sharedStorageMessage);
}
function denyScope(){
  interruptProductImages();
  if(remoteId)localStorage.setItem(scopeBlockedKey(),crypto.randomUUID());
  blockSharedStorage();
}
class SharedConcurrentCommit extends Error {}
class SharedProtocolError extends Error {}

class SharedNavigationInterrupted extends SharedNetworkError {
  constructor(){super("画面の移動に伴い同期を中断しました");this.name="SharedNavigationInterrupted";}
}
function notifyReconnect(error:unknown){
  if(!isNavigationInterruption(error))notify("再接続してください");
}
async function assertOnlineMutation() {
  if(logoutBlocked())throw new SharedScopeError(logoutMessage);
  if (!remoteId) return;
  const { db } = await import("./db");
  if (!navigator.onLine || useShared.getState().offline)
    throw Error("通信復旧まで会計以外の操作はできません");
  if (await db.pendingSales.count())
    throw Error("未同期の会計を同期してから操作してください");
}

// Owner roster/invitation mutations do not change the store's catalog or
// sales. Confirm the authoritative account only; never advance the sync cursor
// or clear/replace data merely to refresh a management list.
let managementAccountRevision=0;
export async function refreshOwnerManagement(store:string,token:string):Promise<Account>{
  const lifecycle=capturePageLifecycle();
  const guard=()=>{
    assertRefreshScope(token,lifecycle);
    const state=useShared.getState();
    if(store!==remoteId||state.active?.id!==store||state.active.role!=="owner"||
      !state.account?.owner||!state.account.stores.some(item=>item.id===store&&item.role==="owner")||
      !roleMatches("owner")||localStorage.getItem(scopeBlockedKey())||state.offline||state.error)
      throw new SharedScopeError("店舗の権限が変更されました");
  };
  try{
    return await withSharedOperation(async()=>{
      guard();
      const account=await api<Account>("account",undefined,store,10000,undefined,token);
      assertRefreshScope(token,lifecycle);
      if(!Array.isArray(account.stores)||!Array.isArray(account.members)||!Array.isArray(account.invitations))
        throw new SharedProtocolError("スタッフ・招待の状態を確認できませんでした");
      const active=account.stores.find(item=>item.id===store&&item.role==="owner");
      if(!account.owner||!active){
        denyScope();
        throw new SharedPermissionError("店舗の権限がありません");
      }
      guard();
      managementAccountRevision++;
      useShared.setState({account,active});
      return account;
    });
  }catch(error){
    // An actual authorization denial invalidates the old owner's display now.
    // Reuse the ordinary guarded sync only for scope recovery/cleanup, not
    // after a successful roster-only change.
    if(currentScope(token)&&!pageLifecycleEnded(lifecycle)&&
       (error instanceof SharedPermissionError||localStorage.getItem(scopeBlockedKey()))){
      denyScope();
      void refresh(true).catch(()=>undefined);
    }
    throw error;
  }
}

export async function api<T = void>(
  action: string,
  payload?: unknown,
  store = remoteId,
  timeout = 20000,
  authorization?: CheckoutAuthorization,
  expectedToken?: string,
  readSignal?:AbortSignal,
  readLockPhase?:(waiting:boolean)=>void,
): Promise<T> {
  if(logoutBlocked())throw new SharedScopeError(logoutMessage);
  if(readSignal&&!["account","read","productImage","productImagesBatch"].includes(action))throw Error("読み取り専用処理ではありません");
  readSignal?.throwIfAborted();
  const run=()=>{readLockPhase?.(false);return apiRequest<T>(action,payload,store,timeout,authorization,expectedToken,readSignal);};
  readLockPhase?.(true);
  return typeof navigator!=="undefined"&&navigator.locks?
    navigator.locks.request(logoutApiLock,{mode:"shared",...(readSignal?{signal:readSignal}:{})},run):run();
}
async function apiRequest<T>(
  action:string,payload:unknown,store:string|null,timeout:number,
  authorization?:CheckoutAuthorization,expectedToken?:string,readSignal?:AbortSignal,
):Promise<T>{
  readSignal?.throwIfAborted();
  if(logoutBlocked())throw new SharedScopeError(logoutMessage);
  const lifecycle=capturePageLifecycle();
  if(pageLifecycleEnded(lifecycle))throw new SharedNavigationInterrupted();
  if (["logout", "leave", "deleteStore", "renameStore", "access", "staffDisplayName", "invite", "revoke", "share", "product", "inventoryAdjust", "importProductsCsv", "payment", "cashClosing", "cancel", "returnProducts", "cancelRefund"].includes(action)||(action==="storeProfile"&&typeof payload==="object"&&payload!==null&&"op" in payload&&payload.op==="set"))
    await assertOnlineMutation();
  if(logoutBlocked())throw new SharedScopeError(logoutMessage);
  if(pageLifecycleEnded(lifecycle))throw new SharedNavigationInterrupted();
  if (!navigator.onLine) throw new SharedNetworkError("共有店舗に接続できませんでした");
  if(expectedToken !== undefined && !currentScope(expectedToken)) throw new SharedScopeError("ログイン状態が変更されました");
  if (authorization) assertCheckoutAuthorization(authorization);
  const token = authorization?.token ?? expectedToken ?? localStorage.getItem("pos.session");
  const res = await fetch("https://neglegere.com/api/pos", {
    method: "POST",
    credentials: "omit",
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + bearer(token) } : {}),
    },
    body: JSON.stringify({ action, payload, store: store ?? undefined }),
    signal: readSignal ? (typeof AbortSignal.any==="function"?AbortSignal.any([readSignal,AbortSignal.timeout(timeout)]):readSignal) : AbortSignal.timeout(timeout),
  }).catch(error => {
    readSignal?.throwIfAborted();
    if(isInterruptedNetworkRead(error,lifecycle))throw new SharedNavigationInterrupted();
    throw new SharedNetworkError("共有店舗に接続できませんでした。通信状況をご確認ください。");
  });
  if (res.status >= 500 || res.status === 408 || res.status === 429) throw new SharedNetworkError("共有店舗に接続できませんでした。");
  const denied=(action==="account"||action==="read")&&(res.status===401||res.status===403);
  const assertResponseScope=()=>{
    readSignal?.throwIfAborted();
    if(logoutBlocked())throw new SharedScopeError(logoutMessage);
    if(localStorage.getItem("pos.session") !== token||(expectedToken!==undefined&&!currentScope(expectedToken)))
      throw new SharedScopeError("ログイン状態が変更されました");
    if(pageLifecycleEnded(lifecycle))throw new SharedNavigationInterrupted();
  };
  const rejectUnverifiedAuthorization=()=>{
    // An HTTP denial with an HTML/proxy/invalid body cannot authorize an
    // offline grant, but it isn't evidence that durable rows should be erased.
    assertResponseScope();
    denyScope();
    throw new SharedScopeError("店舗の権限を確認できません。再接続してください");
  };
  const result = await res.json().catch(error => {
    readSignal?.throwIfAborted();
    if(denied)return rejectUnverifiedAuthorization();
    if(isInterruptedNetworkRead(error,lifecycle))throw new SharedNavigationInterrupted();
    throw new SharedNetworkError("共有店舗からの応答を読み取れませんでした。");
  });
  assertResponseScope();
  if(denied&&(!result||typeof result!=="object"||Array.isArray(result)||typeof result.error!=="string"||!result.error))
    rejectUnverifiedAuthorization();
  if (!result || typeof result !== "object")
    throw new SharedNetworkError("共有店舗からの応答を確認できませんでした");

  if (
    !res.ok &&
    action === "account" &&
    result.error === "ログインまたは再招待が必要です"
  ) {
    denyScope();
    if(native) await native.clearSession();
    localStorage.removeItem("pos.session");
  }
  if (!res.ok) {
    if((action==="account"||action==="read")&&(res.status===401||res.status===403||result.error==="店舗の権限がありません"||result.error==="ログインまたは再招待が必要です"))throw new SharedPermissionError(result.error||"店舗の権限がありません");
    throw Error(result.error || "共有に失敗しました");
  }
  if(pageLifecycleEnded(lifecycle))throw new SharedNavigationInterrupted();
  if (result.token) {
    if (native) {
      if (action !== "join" && action !== "exchange") throw new SharedScopeError("ログイン状態が変更されました");
      result.token = await native.saveSession(result.token, token);
    }
    localStorage.setItem("pos.session", result.token);
  }
  return result;
}
type ProductImageRef = ImageReference;

function sameScope(snapshot: { shop: SharedShop; tokenHash: string } | undefined, shop: SharedShop, tokenHash: string) {
  return snapshot?.shop.id === shop.id && snapshot.shop.role === shop.role && snapshot.tokenHash === tokenHash;
}

// Only server-owned business tables. New local derived/index tables may never
// be interpreted as empty server collections or accidentally published.
const dataTables = (db: typeof shopDatabase) => db.tables.filter(table=>
  ["products","categories","productImages","sales","saleItems","paymentQrs","cashSessions","cashMovements"].includes(table.name));
const localReportTables = (db: typeof shopDatabase) =>
  db.tables.filter(table=>["reportLedger","reportTotals","productReadings"].includes(table.name));


function bindConfirmationTransaction(check?:StoreConfirmation){
  if(!check)return;
  check.assert();
  const transaction=Dexie.currentTransaction;
  if(!transaction)throw Error("店舗データを読み込めませんでした。もう一度読み込んでください。");
  check.atomicStarted();
  const cancel=()=>{try{transaction.abort();}catch{/* completed transaction is already atomic */}};
  const cleanup=()=>check.signal.removeEventListener("abort",cancel);
  transaction.on("complete",cleanup);transaction.on("abort",cleanup);transaction.on("error",cleanup);
  check.signal.addEventListener("abort",cancel,{once:true});
  check.assert();
}
async function forgetSnapshot(db: typeof shopDatabase, guard:()=>void=()=>{},check?:StoreConfirmation) {
  guard();
  useShared.setState({ active: null, cachedCheckoutNotes:false,cachedCheckoutDiscounts:false });
  usePOS.setState({ cart: [], discount: "", discountMode:"yen",notes:undefined, id: "" });
  const operation=()=>db.transaction("rw", db.tables, async () => {
    bindConfirmationTransaction(check);guard();
    for (const table of dataTables(db)){guard();await table.clear();check?.touch("snapshot-save");}
    await db.refundSignatures.clear();check?.touch("snapshot-save");
    await db.receiptRecords.clear();check?.touch("snapshot-save");
    await db.sharedProofs.clear();check?.touch("snapshot-save");
    await db.sharedImageRefs.clear();check?.touch("snapshot-save");
    for(const table of localReportTables(db)){guard();await table.clear();check?.touch("snapshot-save");}
    await db.sharedSync.clear();check?.touch("snapshot-save");
    await db.sharedCache.clear();check?.touch("snapshot-save");
    await db.inventoryMovements.clear();await db.inventoryDrafts.clear();check?.touch("snapshot-save");
    guard();
  });
  await(check?check.atomic(operation):operation());
}

// Download only pending indexed references. Image I/O is independent of the
// store-wide write/read lock; we publish any returned binary only if its
// reference and authenticated snapshot are STILL current in one IDB commit.
let imageJob: { token:string;lifecycle:number;store:string;role:Role;tokenHash:string;controller:AbortController;again:boolean } | undefined;
type ImagePriorityScope={token:string;lifecycle:number;store:string;role:Role};
let imagePriority:(ImagePriorityScope&{ids:string[]})|undefined;
function sameImagePriorityScope(a:ImagePriorityScope,b:ImagePriorityScope){
  return a.token===b.token&&a.lifecycle===b.lifecycle&&a.store===b.store&&a.role===b.role;
}
/** UI reports only currently visible/ranked IDs. This is an in-memory hint
 * for the one existing authorized queue, never a second image API fetch. */
export function prioritizeSharedProductImages(ids:readonly string[]){
  const state=useShared.getState(),shop=state.active,token=localStorage.getItem("pos.session"),lifecycle=capturePageLifecycle();
  if(!ids.length||!token||!remoteId||!shop||shop.id!==remoteId||!currentScope(token)||
    pageLifecycleEnded(lifecycle)||state.offline||state.error||localStorage.getItem(scopeBlockedKey())||
    !roleMatches(shop.role)||!state.account?.stores.some(row=>row.id===shop.id&&row.role===shop.role))return;
  const scope={token,lifecycle,store:shop.id,role:shop.role};
  const recent=ids.filter(id=>/^P[A-F0-9]{16}$/.test(id)).slice(0,120);
  const previous=imagePriority&&sameImagePriorityScope(imagePriority,scope)?imagePriority.ids:[];
  imagePriority={...scope,ids:[...new Set([...recent,...previous])].slice(0,120)};
}
function interruptProductImages(clearPriority=true){imageJob?.controller.abort();imageJob=undefined;if(clearPriority)imagePriority=undefined;if(useShared.getState().imageFetchStore!==null)useShared.setState({imageFetchStore:null});}
function queueProductImages(db: typeof shopDatabase, shop: SharedShop, tokenHash: string, token: string, lifecycle:number, canBatch:boolean){
  if(imageJob?.token===token && imageJob.lifecycle===lifecycle && imageJob.store===shop.id && imageJob.role===shop.role && imageJob.tokenHash===tokenHash && !imageJob.controller.signal.aborted){imageJob.again=true;return;}
  interruptProductImages(false);
  const job={token,lifecycle,store:shop.id,role:shop.role,tokenHash,controller:new AbortController(),again:false};
  if(imagePriority&&!sameImagePriorityScope(imagePriority,job))imagePriority=undefined;imageJob=job;useShared.setState({imageFetchStore:shop.id});
  const signal=job.controller.signal;
  const guard=()=>{
    signal.throwIfAborted();assertRefreshScope(token,lifecycle);
    const state=useShared.getState();
    if(localStorage.getItem(scopeBlockedKey())||!roleMatches(shop.role)||
      state.active?.id!==shop.id||state.active.role!==shop.role||state.offline||state.error)
      throw new SharedScopeError("店舗の権限が変更されました");
  };
  const run=async()=>{
    do{
      job.again=false;guard();
      const ids=await db.transaction("r",db.sharedSync,db.sharedImageRefs,async()=>{
        guard();const snapshot=await db.sharedSync.get("snapshot");
        return snapshot?.indexedImages&&sameScope(snapshot,shop,tokenHash)
          ? await db.sharedImageRefs.where("pending").equals(1).primaryKeys():[];
      });
      const pending=new Set(ids);
      while(pending.size){
        guard();
        // Re-evaluate priority before every batch, so page/search/quick/print
        // changes do not wait behind all remaining background IDs.
        const prioritized=imagePriority&&sameImagePriorityScope(imagePriority,job)?imagePriority.ids:[];
        const next:string[]=[];
        for(const id of prioritized){if(next.length===4)break;if(pending.delete(id))next.push(id);}
        for(const id of pending){if(next.length===4)break;pending.delete(id);next.push(id);}
        const refs=(await db.sharedImageRefs.bulkGet(next)).filter(ref=>ref?.pending===1);
        const batch=refs.map(ref=>ref!);
        if(!batch.length)continue;
        const received=new Map<string,Photo>();
        const accept=(value:Photo)=>{
          const ref=batch.find(ref=>ref.id===value.id);
          if(ref&&sameImage(value,ref)&&typeof value.src==="string"&&validProductImage(value.src))received.set(value.id,value);
        };
        if(canBatch){
          try{
            const result=await api<{images:Photo[];retry:string[]}>("productImagesBatch",
              {items:batch.map(({id,updatedAt})=>({id,updatedAt}))},shop.id,20000,undefined,token,signal);
            guard();for(const image of result.images??[])accept(image);
          }catch(error){guard();if(isNavigationInterruption(error))throw error;}
        }
        const missing=batch.filter(ref=>!received.has(ref.id));
        const singles=await Promise.allSettled(missing.map(ref=>api<Photo>("productImage",
          {id:ref.id,updatedAt:ref.updatedAt},shop.id,20000,undefined,token,signal)));
        guard();for(const result of singles)if(result.status==="fulfilled")accept(result.value);
        if(!received.size)continue;
        await db.transaction("rw",db.productImages,db.sharedSync,db.sharedImageRefs,async()=>{
          guard();const current=await db.sharedSync.get("snapshot");
          if(!current?.indexedImages||!sameScope(current,shop,tokenHash))return;
          for(const [id,photo] of received){
            guard();const expected=await db.sharedImageRefs.get(id);
            if(!expected||expected.pending!==1||!sameImage(photo,expected))continue;
            await db.productImages.put(photo);await db.sharedImageRefs.update(id,{pending:0});
          }
          guard();
        });
      }
    }while(job.again&&!signal.aborted);
  };
  void run().catch(error=>{
    if(!signal.aborted&&noteStorageFailure(error))notify("端末の空き容量が不足し、一部の商品画像を保存できませんでした");
  }).finally(()=>{if(imageJob===job){imageJob=undefined;useShared.setState({imageFetchStore:null});}});
}

export async function ensureSharedProductImage(id:string,scope:MutationScope&{token:string}) {
  const {db}=await import("./db");
  const read=await db.transaction("r",db.sharedSync,db.sharedImageRefs,async()=>{
    const current=await db.sharedSync.get("snapshot"),expected=await db.sharedImageRefs.get(id);
    if(!scope.current()||!current||!sameScope(current,current.shop,scope.tokenHash)||
       current.shop.id!==scope.store||current.shop.role!==scope.role)
      throw new SharedScopeError("店舗の権限が変更されました");
    // Old APIs can include the actual image inline; readback already has it.
    return current.indexedImages&&expected?.pending===1?expected:undefined;
  });
  if(!read)return;
  const image=await api<Photo>("productImage",{id,updatedAt:read.updatedAt},scope.store,20000,undefined,scope.token);
  if(!scope.current()||!sameImage(image,read)||!validProductImage(image.src))return;
  await db.transaction("rw",db.sharedSync,db.sharedImageRefs,db.productImages,async()=>{
    const current=await db.sharedSync.get("snapshot"),expected=await db.sharedImageRefs.get(id);
    if(!scope.current()||!expected||!sameImage(read,expected)||!current?.indexedImages||
      current.shop.id!==scope.store||current.shop.role!==scope.role||current.tokenHash!==scope.tokenHash)return;
    await db.productImages.put(image);await db.sharedImageRefs.update(id,{pending:0});
    if(!scope.current())throw new SharedScopeError("店舗の権限が変更されました");
  });
}

let serial: Promise<unknown> = Promise.resolve();

// Remove the active checkout draft atomically with the acknowledged outbox
// entry, including cashier sessions that cannot read the sales collection.
async function settleCheckout(db: typeof shopDatabase, checkoutId: string,guard:()=>void=()=>{},check?:StoreConfirmation,publish?:()=>Promise<boolean>) {
  const operation=()=>db.transaction("rw", publish?db.tables:[db.pendingSales,db.cartDrafts], async () => {
    bindConfirmationTransaction(check);guard();
    const patched=publish?await publish():false;
    await db.pendingSales.delete(checkoutId);
    await db.cartDrafts.where("checkoutId").equals(checkoutId).delete();
    guard();return patched;
  });
  return await(check?check.atomic(operation):operation());
}

export function withSharedOperation<T>(operation: () => Promise<T>, check?:StoreConfirmation) {
  const lifecycle=capturePageLifecycle();
  const task = serial.then(async () => {
    const run=async()=>{
      check?.touch("store-lock");
      if(logoutBlocked())throw new SharedScopeError(logoutMessage);
      if(pageLifecycleEnded(lifecycle))throw new SharedNavigationInterrupted();
      return operation();
    };
    try{
      check?.phase("store-lock");
      if (remoteId && typeof navigator !== "undefined" && navigator.locks)
        return await navigator.locks.request("pos-shared-" + remoteId,check?{signal:check.signal}:{},run);
      return await run();
    }catch(error){
      if(isNavigationInterruption(error,lifecycle))throw new SharedNavigationInterrupted();
      throw error;
    }
  });
  serial = task.catch(() => undefined);
  return check?check.wait(task):task;
}

async function offlineCache(error: unknown, expectedToken?:string|null, lifecycle=capturePageLifecycle(), check?:StoreConfirmation, guard:()=>void=()=>{}) {
  guard();check?.phase("offline-cache");
  if(logoutBlocked())return;
  if(pageLifecycleEnded(lifecycle)||isNavigationInterruption(error))return;
  const { db } = await import("./db");
  guard();check?.assert();
  const token = expectedToken===undefined?localStorage.getItem("pos.session"):expectedToken;
  if(token!==localStorage.getItem("pos.session")||(remoteId&&selectedScope()!==remoteId))return;
  const read=retryIdbRead(()=>db.transaction("r",db.sharedCache,db.pendingSales,async()=>Promise.all([db.sharedCache.get("catalog"),db.pendingSales.count()])),()=>{guard();check?.assert();});
  const [cache,pendingCount] = await (check?check.wait(read):read);
  guard();check?.assert();
  if(!token||!currentScope(token)||localStorage.getItem(scopeBlockedKey())){
    blockSharedStorage("店舗の権限を確認できません。再接続してください");
    return;
  }
  let message = publicErrorMessage(error,"共有店舗に接続できませんでした");
  let expiryStatus: "uncommitted" | "uncertain" | undefined;
  if (cache && token && cache.shop.id === remoteId &&
      cache.tokenHash === await sessionHash(token)&&roleMatches(cache.shop.role)) {
    guard();check?.assert();
    try {
      capturedTime(cache);
      guard();check?.assert();
      if (!currentScope(token)||localStorage.getItem(scopeBlockedKey())||!roleMatches(cache.shop.role)||pageLifecycleEnded(lifecycle)) return;
      useShared.setState({
        catalogVersion: useShared.getState().catalogVersion + 1,
        active: cache.shop,
        account: null,
        offline: true,
        offlineCheckoutClock: {
          receivedAt: cache.receivedAt, serverTime: cache.serverTime,
          grant: { issuedAt: cache.grant.issuedAt, expiresAt: cache.grant.expiresAt },
        },
        offlineExpiryStatus: undefined,
        cachedCheckoutDiscounts:cache.checkoutDiscounts===true,
        cachedCheckoutNotes: cache.checkoutNotes === true,
        pendingCount,
        error: "",
        syncError: "",
      });
      return;
    } catch (cause) {
      // A stale authorization can never enable cached checkout. Expiry is
      // different from a failed network read: preserve the same draft and
      // explain what can/cannot be confirmed. Only the matching actor/role
      // draft can supply a status, and a committing/outbox sale is never
      // described as uncommitted.
      if (cause instanceof OfflineCheckoutExpiredError) {
        message = offlineCheckoutExpiredMessage;
        if (!currentScope(token) || localStorage.getItem(scopeBlockedKey()) || !roleMatches(cache.shop.role)) return;
        try {
          const scope = "actor:" + cache.grant.actor + ":" + cache.shop.role;
          const readStatus = db.transaction("r", db.cartDrafts, db.pendingSales, db.sales, async () => {
            const draft = await db.cartDrafts.get("active:" + scope);
            if (!draft || draft.scope !== scope || !draft.cart.length) return undefined;
            const [pending, sale] = await Promise.all([db.pendingSales.get(draft.checkoutId),db.sales.get(draft.checkoutId)]);
            return draft.status !== "active" || draft.payment || pending || sale ? "uncertain" as const : "uncommitted" as const;
          });
          expiryStatus = await (check ? check.wait(readStatus) : readStatus);
        } catch { /* No evidence of the payment result; retain uncertain wording. */ }
        guard();check?.assert();
        if (!currentScope(token) || localStorage.getItem(scopeBlockedKey()) || !roleMatches(cache.shop.role)) return;
      }
    }
  }
  guard();check?.assert();
  if(!pageLifecycleEnded(lifecycle))useShared.setState({ active: null, account: null, offline: true, offlineCheckoutClock:undefined, offlineExpiryStatus:expiryStatus, cachedCheckoutNotes: false,cachedCheckoutDiscounts:false, pendingCount, error: message });
}

let refreshEpoch=0;
let fallbackCheck:StoreConfirmation|undefined;
function validateOfflineAfterStop(error:unknown,epoch:number,token:string|null,lifecycle:number){
  if(!remoteId||!token||!currentScope(token)||pageLifecycleEnded(lifecycle))return;
  fallbackCheck?.stop("scope");
  let check:StoreConfirmation;
  const guard=()=>{
    check.assert();
    if(epoch!==refreshEpoch||!currentScope(token)||pageLifecycleEnded(lifecycle))throw new StoreConfirmationStopped("scope");
  };
  check=new StoreConfirmation(()=>{});
  fallbackCheck=check;
  void check.wait(offlineCache(error,token,lifecycle,check,guard)).catch(()=>undefined)
    .finally(()=>{check.finish();if(fallbackCheck===check)fallbackCheck=undefined;});
}
export function sharedDisconnected() {
  const lifecycle=capturePageLifecycle();
  if(!remoteId)return;
  interruptStoreConfirmation();
  const epoch=++refreshEpoch;
  blockSharedStorage("再接続してください");
  validateOfflineAfterStop(new SharedNetworkError("再接続してください"),epoch,localStorage.getItem("pos.session"),lifecycle);
}

type SharedRead = {
  role: Role;
  version: number;
  data: Record<string, object[]>;
  productImageRefs?: ProductImageRef[];
  offlineGrant?: OfflineGrant;
  cursor?: string;
  delta?: true;
  grantRenewed?: true;
  deleted?: Record<string, string[]>;
  serverTime?: number;
  snapshotPlan?: {
    token: string;
    collections: Record<string, number>;
    pageSize: number;
    pageSizes?: Record<string, number>;
    pageAnchors?: Record<string, (string|null)[]>;
    delta?: true;
    grantRenewed?: true;
  };
};

type ReadRequest = { result: SharedRead; startedAt: number; base?: SharedSync };
function canApplyDelta(request: ReadRequest, shop: SharedShop, tokenHash: string, cache?: SharedCache) {
  const { result, base } = request;
  if (!result.delta) return true;
  if (!base?.cursor || !result.cursor || !sameScope(base, shop, tokenHash) ||
      result.role !== shop.role || result.version < Math.max(base.version,base.mutationVersion??base.version) ||
      !Number.isFinite(result.serverTime)) return false;
  if (result.offlineGrant && (!sameScope(cache, shop, tokenHash) ||
      cache?.grant.actor !== result.offlineGrant.actor ||
      (!result.grantRenewed && (cache?.grant.issuedAt !== result.offlineGrant.issuedAt ||
      cache?.grant.expiresAt !== result.offlineGrant.expiresAt)))) return false;
  if(result.grantRenewed&&(!result.offlineGrant||!cache||!Number.isFinite(result.offlineGrant.issuedAt)||!Number.isFinite(result.offlineGrant.expiresAt)||result.offlineGrant.issuedAt<cache.grant.issuedAt||result.offlineGrant.expiresAt<=result.offlineGrant.issuedAt))return false;
  const authoritative = new Set([
    ...(result.data.products ?? []).map((item) => (item as { id: string }).id),
    ...(result.deleted?.products ?? []),
  ]);
  return (base.dirtyProductIds ?? []).every((id) => authoritative.has(id));
}

async function applyRead(
  db: typeof shopDatabase, request: ReadRequest, shop: SharedShop, tokenHash: string,
  token: string, expected: SharedSync | undefined, checkoutNotes: boolean, checkoutDiscounts:boolean,assertScope:()=>void,check?:StoreConfirmation,
) {
  const { result } = request;
  const operation=()=>db.transaction("rw", db.tables, async () => {
    bindConfirmationTransaction(check);assertScope();
    if(!roleMatches(shop.role))throw new SharedScopeError("店舗の権限が変更されました");
    if (await db.pendingSales.count()) return;
    const previous = await db.sharedSync.get("snapshot");
    // In browsers without Web Locks, a competing tab or staged checkout may
    // have already committed newer data while this response was in flight.
    if (previous?.revision !== expected?.revision) return;
    if (result.delta && previous?.revision !== request.base?.revision) return;
    const oldCache = await db.sharedCache.get("catalog");
    const same = sameScope(previous, shop, tokenHash);
    if(same && previous && result.version<Math.max(previous.version,previous.mutationVersion??previous.version))return;
    if(!same){await db.inventoryMovements.clear();await db.inventoryDrafts.clear();check?.touch("snapshot-save");}
    const reportIds=new Set(result.delta?await affectedReportSaleIds(db,result.data,result.deleted):[]);
    const reportChange=(tableName:string)=>(before:unknown,after:unknown)=>{
      const key=tableName==="sales"?"id":"saleId";
      for(const row of [before,after])if(row&&typeof row==="object"){
        const id=(row as Record<string,unknown>)[key];if(typeof id==="string")reportIds.add(id);
      }
    };
    const imageRefs = result.productImageRefs ??
      (result.delta && (previous?.indexedImages||previous?.imageRefs) ? [] : undefined);
    // Shared signatures are never stored in the synchronized IndexedDB cache.
    if(!result.delta||await db.refundSignatures.count()) {await db.refundSignatures.clear();check?.touch("snapshot-save");}
    // Maintain one atomic transaction. Large local writes are chunked solely
    // to observe genuine commit preparation progress and re-check the lease.
    // No network call or timer is inserted inside the IndexedDB transaction.
    const chunk=500;
    for (const table of dataTables(db)) {
      assertScope();
      if (table.name === "productImages" && imageRefs !== undefined) continue;
      if(!result.delta&&same&&table.name!=="productImages"){
        // Identical authoritative full reads must not tear down valid rows
        // or invalidate already-visible report totals. Reconcile business
        // rows atomically; update only the affected sale/item parents.
        const changes=table.name==="sales"||table.name==="saleItems"?reportChange(table.name):undefined;
        await reconcileFullRows(table,result.data[table.name]??[],assertScope,()=>check?.touch("snapshot-save"),true,changes);
        continue;
      }
      if (!result.delta) {await table.clear();check?.touch("snapshot-save");}
      else {
        const deleted=result.deleted?.[table.name]??[];
        for(let i=0;i<deleted.length;i+=chunk){assertScope();await table.bulkDelete(deleted.slice(i,i+chunk));check?.touch("snapshot-save");}
      }
      const changed = result.data[table.name] ?? [];
      if(table.name==="productImages"&&changed.some(row=>!validProductImage((row as Photo).src)))
        throw new SharedProtocolError("商品画像の形式または容量を確認できませんでした");
      // Categories have a unique name index; delete changed IDs before insert
      // so a pair of renamed categories cannot collide during an atomic delta.
      if (result.delta && table.name === "categories"){
        const ids=changed.map((row)=>(row as{id:string}).id);
        for(let i=0;i<ids.length;i+=chunk){assertScope();await table.bulkDelete(ids.slice(i,i+chunk));check?.touch("snapshot-save");}
      }
      for(let i=0;i<changed.length;i+=chunk){assertScope();await table.bulkPut(changed.slice(i,i+chunk));check?.touch("snapshot-save");}
    }

    if(result.delta||same)await updateReportIndex(db,[...reportIds],assertScope,()=>check?.touch("snapshot-save"));else await invalidateReportIndex(db);
    assertScope();check?.touch("snapshot-save");
    if (imageRefs !== undefined) {
      await applyImageRows(db,previous,imageRefs,Boolean(result.delta),same,result.deleted?.productImages??[],assertScope,()=>check?.touch("snapshot-save"));
    } else if(!result.delta) {
      await db.sharedImageRefs.clear();check?.touch("snapshot-save");
    }
    // Staff display names are account metadata, not a credential or cached
    // offline identity. Persist only the original shop identity fields.
    const cacheShop:SharedShop={id:shop.id,name:shop.name,role:shop.role,...(shop.source!==undefined?{source:shop.source}:{})};
    if (result.offlineGrant) {
      if (result.delta) {
        // Renewal reissues proofs for the entire catalog while keeping
        // historical rows on the existing delta cursor. Never merge old proofs.
        if (!oldCache || !sameScope(oldCache,shop,tokenHash) ||
            oldCache.grant.actor!==result.offlineGrant.actor ||
            (!result.grantRenewed&&(oldCache.grant.issuedAt!==result.offlineGrant.issuedAt||
              oldCache.grant.expiresAt!==result.offlineGrant.expiresAt)))throw Error("オフライン情報の更新を確認できません");
      }
      const removed=[...(result.deleted?.products??[]),...((result.data.products??[]) as {id:string;deleted?:boolean}[]).filter(product=>product.deleted).map(product=>product.id)];
      const grant=await applyProofRows(db,oldCache,result.offlineGrant,!result.delta||Boolean(result.grantRenewed),removed,assertScope,()=>check?.touch("snapshot-save"),Boolean(oldCache&&sameScope(oldCache,shop,tokenHash)&&oldCache.grant.actor===result.offlineGrant.actor));
      const cache:SharedCache={
        id:"catalog",shop:cacheShop,tokenHash,checkoutNotes:checkoutNotes?true:undefined,
        receivedAt:result.serverTime===undefined?Date.now():request.startedAt,
        serverTime:result.serverTime,checkoutDiscounts:checkoutDiscounts?true:undefined,
        grant,indexedProofs:true,
      };
      await db.sharedCache.put(cache);
    }else {await db.sharedCache.delete("catalog");await db.sharedProofs.clear();}

    const snapshot: SharedSync = {
      id: "snapshot", revision: crypto.randomUUID(), shop:cacheShop, tokenHash,
      version: result.version, cursor: result.cursor, ...(imageRefs!==undefined?{indexedImages:true as const}:{}),
    };
    await db.sharedSync.put(snapshot);
    assertScope();
    if(!roleMatches(shop.role))throw new SharedScopeError("店舗の権限が変更されました");
    return snapshot;
  });
  return check?check.atomic(operation):operation();
}

const snapshotCollections = new Set([
  "products", "categories", "sales", "saleItems", "productImages", "paymentQrs",
  "cashSessions", "cashMovements",
]);

// Until the final version validation succeeds, these pages live only in
// temporary memory. The prior complete IndexedDB snapshot remains untouched.
async function collectSnapshot(
  initialRequest: ReadRequest,
  read: (snapshot: { token: string; collection?: string; offset?: number; afterId?: string|null; complete?: true }) => Promise<ReadRequest>,
  assertScope: () => void,
  heartbeat: () => void = () => {},
): Promise<ReadRequest> {
  const initial = initialRequest.result;
  const plan = initial.snapshotPlan!;
  const tasks: { collection: string; offset: number; afterId?:string|null; count: number }[] = [];
  if (!plan.token || (!plan.delta && !Object.hasOwn(plan.collections, "products")) || !Number.isSafeInteger(plan.pageSize) || plan.pageSize < 1 || plan.pageSize > 500)
    throw new SharedProtocolError("同期計画を確認できませんでした");
  for (const [collection, count] of Object.entries(plan.collections)) {
    const size = plan.pageSizes?.[collection] ?? plan.pageSize;
    if (!snapshotCollections.has(collection) || !Number.isSafeInteger(count) || count < 0 ||
        !Number.isSafeInteger(size) || size < 1 || size > 500)
      throw new SharedProtocolError("同期計画を確認できませんでした");
    const anchors = plan.pageAnchors?.[collection];
    if(plan.pageAnchors && (!anchors||anchors.length!==Math.ceil(count/size)||
        anchors.some((anchor,i)=>i===0?anchor!==null:typeof anchor!=="string")))
      throw new SharedProtocolError("同期計画を確認できませんでした");
    for (let offset = 0; offset < count; offset += size)
      tasks.push({ collection, offset, ...(anchors?{afterId:anchors[offset/size]}:{}), count: Math.min(size, count - offset) });
  }
  const total = tasks.reduce((sum, task) => sum + task.count, 0);
  if (!Number.isSafeInteger(total)) throw new SharedProtocolError("同期計画を確認できませんでした");
  let loaded = 0;
  function reportProgress() {
    assertScope();
    if (!plan.delta && useShared.getState().syncingInitial)
      useShared.setState({ syncProgress: { phase: loaded === total ? "verifying" : "fetching", loaded, total } });
  }
  reportProgress();
  const data: Record<string, object[]> = {};
  const refs: ProductImageRef[] = [];
  const deleted: Record<string, string[]> = {};
  const proofs: Record<string, string> = {};
  const ids = new Map<string, Set<string>>();
  const grant = initial.offlineGrant;
  const grantRenewed=Boolean(plan.grantRenewed||initial.grantRenewed);
  if(grantRenewed&&(!plan.delta||!grant||Boolean(plan.grantRenewed)!==Boolean(initial.grantRenewed)))throw new SharedProtocolError("同期中にオフライン情報が変更されました");
  function verify(response: SharedRead) {
    if (response.role !== initial.role)
      throw Error("店舗の権限が変更されました");
    if (response.version !== initial.version || Boolean(response.delta) !== Boolean(plan.delta) || response.snapshotPlan||Boolean(response.grantRenewed)!==grantRenewed)
      throw new SharedProtocolError("同期中に店舗データが変更されました");
    if ((!grant&&response.offlineGrant)||(grant && (!response.offlineGrant || response.offlineGrant.actor !== grant.actor ||
        response.offlineGrant.issuedAt !== grant.issuedAt || response.offlineGrant.expiresAt !== grant.expiresAt)))
      throw new SharedProtocolError("同期中にオフライン情報が変更されました");
  }
  for (let start = 0; start < tasks.length; start += 4) {
    const batch = tasks.slice(start, start + 4);
    // Wait for all four in-flight requests before retrying a new plan.
    const responses = await Promise.allSettled(batch.map(async (task) => {
      const { result } = await read({ token: plan.token, collection: task.collection, offset: task.offset, ...(task.afterId!==undefined?{afterId:task.afterId}:{}) });
      assertScope();
      verify(result);
      const rows = (task.collection === "productImages" ? result.productImageRefs : result.data[task.collection]) ?? [];
      const removed = plan.delta ? result.deleted?.[task.collection] ?? [] : [];
      if (rows.length + removed.length !== task.count) throw new SharedProtocolError("同期データが不足しています");
      let seen = ids.get(task.collection);
      if (!seen) { seen = new Set(); ids.set(task.collection, seen); }
      for (const row of rows as { id: string }[]) {
        if (typeof row.id !== "string" || seen.has(row.id))
          throw new SharedProtocolError("同期データに重複があります");
        seen.add(row.id);
      }
      for (const id of removed) {
        if (typeof id !== "string" || seen.has(id))
          throw new SharedProtocolError("同期データに重複があります");
        seen.add(id);
      }
      // Count only actual validated rows; image reference metadata counts, but
      // later separately downloaded image binaries and conversations do not.
      loaded += rows.length + removed.length;
      heartbeat();
      reportProgress();
      return { rows, removed, result };
    }));
    // Preserve deterministic plan ordering while reporting individual pages
    // immediately, even if a different request in the batch is still pending.
    for (const [index, settled] of responses.entries()) {
      if (settled.status === "rejected") throw settled.reason;
      const { rows, removed, result } = settled.value;
      const task = batch[index];
      if (removed.length) (deleted[task.collection] ??= []).push(...removed);
      if (task.collection === "productImages") refs.push(...rows as ProductImageRef[]);
      else (data[task.collection] ??= []).push(...rows);
      Object.assign(proofs, result.offlineGrant?.proofs);
    }
  }
  assertScope();
  const completed = await read({ token: plan.token, complete: true });
  assertScope();
  verify(completed.result);
  heartbeat();
  if (!completed.result.cursor || !Number.isFinite(completed.result.serverTime))
    throw new SharedProtocolError("同期完了を確認できませんでした");
  return {
    ...completed,
    base: plan.delta ? initialRequest.base : undefined,
    result: {
      ...completed.result,
      ...(plan.delta ? { delta: true as const, deleted } : {}),
      data,
      productImageRefs: refs,
      offlineGrant: grant ? { ...grant, proofs } : undefined,
    },
  };
}

let inFlight:{token:string|null;lifecycle:number;promise:Promise<void>;check:StoreConfirmation}|undefined;
const activeConfirmations=new Set<StoreConfirmation>();
export function cancelStoreConfirmation(){interruptProductImages();fallbackCheck?.stop("cancel");for(const check of activeConfirmations)check.stop("cancel");}
export function interruptStoreConfirmation(){interruptProductImages();interruptMutationRefresh();for(const check of activeConfirmations)check.stop("scope");fallbackCheck?.stop("scope");}
export function refresh(coalesce=false) {
  if(logoutBlocked())return Promise.resolve();
  const lifecycle=capturePageLifecycle();
  const requestedToken=localStorage.getItem("pos.session");
  // Only automatic wake requests coalesce. Explicit refreshes after a
  // mutation must wait for any older in-flight read and fetch again.
  if(coalesce&&inFlight?.token===requestedToken&&inFlight.lifecycle===lifecycle&&!inFlight.check.signal.aborted)return inFlight.promise;
  if(inFlight&&(inFlight.token!==requestedToken||inFlight.lifecycle!==lifecycle))inFlight.check.stop("scope");
  const epoch=++refreshEpoch;
  fallbackCheck?.stop("scope");
  useShared.setState({confirmationPaused:false,...(remoteId?{refreshing:true,...(!useShared.getState().active?{error:""}:{})}:{})});
  let publicationComplete=false;
  const check=new StoreConfirmation(reason=>{
    if(logoutBlocked()||
        requestedToken!==localStorage.getItem("pos.session")||
        (remoteId&&selectedScope()!==remoteId))return;
    if(!remoteId)return;
    // Normal page-lifecycle/scope interruption rolls the Dexie transaction
    // back and must not invalidate a completed cursor. Only a genuinely
    // unresolved atomic save on timeout or explicit cancellation needs full
    // reconciliation. A stage label retained after completion is not proof.
    const uncertainCommit=reason!=="scope"&&!publicationComplete&&check.hasAtomicWait;
    if(uncertainCommit){
      try{localStorage.setItem(scopeBlockedKey(),crypto.randomUUID());}
      catch(error){noteStorageFailure(error);}
    }
    if(epoch!==refreshEpoch||pageLifecycleEnded(lifecycle))return;
    // Post-catalog binary image downloads never invalidate an already
    // authorized snapshot, and are retried on the next explicit refresh.
    if(publicationComplete){
      useShared.setState({refreshing:false,confirmationPaused:reason!=="scope"});
      return;
    }
    const message=reason==="cancel"?storeCancelledMessage:storeTimeoutMessage;
    blockSharedStorage(message);
    useShared.setState({refreshing:false,confirmationPaused:reason!=="scope"});
    if(reason!=="scope"&&!uncertainCommit)validateOfflineAfterStop(new SharedNetworkError(message),epoch,requestedToken,lifecycle);
  });
  activeConfirmations.add(check);
  function reading<T>(stage:ConfirmationStage,operation:()=>Promise<T>,advance=true){
    check.phase(stage);
    return check.wait(operation()).then(value=>{if(advance)check.touch(stage);return value;});
  }
  const promise=withSharedOperation(async () => {
    for(let recoveryAttempt=0;;recoveryAttempt++){
    let attemptedReplay=false;
    try {
      check.assert();
      useShared.setState({ refreshing: Boolean(remoteId), archived: sharedDestination(currentShopId) });
      const token = requestedToken;
      if (token!==localStorage.getItem("pos.session"))throw new SharedScopeError("ログイン状態が変更されました");
      if (!token) {
        if (remoteId) throw new SharedPermissionError("再ログインしてください");
        return;
      }
      let scopeStamp=localStorage.getItem(scopeBlockedKey());
      const firstRoleWitness=localStorage.getItem(confirmedRoleKey());
      const assertScope=()=>{
        check.assert();
        assertRefreshScope(token,lifecycle);
        if(remoteId&&localStorage.getItem(scopeBlockedKey())!==scopeStamp)
          throw new SharedScopeError("店舗の権限が変更されました");
      };
      const denyCurrentScope=()=>{check.assert();denyScope();scopeStamp=localStorage.getItem(scopeBlockedKey());};
      assertScope();
      let account = await reading("account",()=>api<Account>("account", undefined, remoteId, 10000,undefined,token,check.signal,waiting=>check.phase(waiting?"api-lock":"account")));
      assertScope();
      // Match pre-upgrade stores by the owner-only migration UUID, never by name.
      if (account.owner) {
        for (const local of shops()) {
          const source = localStorage.getItem(sourceKey(local.id));
          const match =
            source &&
            account.stores.find((s) => s.source === source && s.role === "owner");
          if (match && sharedDestination(local.id) !== match.id)
            localStorage.setItem(archiveKey(local.id), match.id);
        }
      }
      const archived = sharedDestination(currentShopId);
      const priorShop=useShared.getState().active;
      if(remoteId&&priorShop&&!account.stores.some(shop=>shop.id===remoteId&&shop.role===priorShop.role))denyCurrentScope();
      useShared.setState({ account, archived });
      if (!remoteId && !localStorage.getItem("pos.pick") && archived &&
          account.stores.some((s) => s.id === archived)) {
        await selectShared(archived);
        return;
      }
      if (!remoteId) return;
      let active = account.stores.find((s) => s.id === remoteId);
      if (!active) {denyCurrentScope();throw new SharedPermissionError("店舗の権限がありません");}
      const previousWitness=localStorage.getItem(confirmedRoleKey());
      if(previousWitness!==firstRoleWitness&&previousWitness!==active.role)throw new SharedConcurrentCommit();
      if(previousWitness&&previousWitness!==active.role)denyCurrentScope();
      localStorage.setItem(confirmedRoleKey(),active.role);
      const displayed=useShared.getState().active;
      if(displayed&&displayed.role!==active.role)denyCurrentScope();
      const { db } = await reading("database",()=>import("./db"));
      const tokenHash = await reading("scope-check",()=>sessionHash(token));
      assertScope();
      let [expected,cache,queued]=await reading("database",()=>db.transaction("r",db.sharedSync,db.sharedCache,db.pendingSales,async()=>Promise.all([
        db.sharedSync.get("snapshot"),db.sharedCache.get("catalog"),db.pendingSales.orderBy("startedAt").toArray(),
      ])));
      assertScope();
      if (localStorage.getItem(scopeBlockedKey())||(expected && !sameScope(expected, active, tokenHash)) ||
          (cache && !sameScope(cache, active, tokenHash))) {
        syncReason("scope");
        denyCurrentScope();
        assertScope();
        check.phase("snapshot-save");await forgetSnapshot(db,()=>assertScope(),check);check.touch("snapshot-save");
        expected = undefined;
        cache = undefined;
      }
      // A recovered outbox may have committed just before a crash. Never use a
      // delta after replaying it, even if the queue is now empty.
      if (queued.length && expected) {
        syncReason("outbox");
        check.phase("snapshot-save");await check.atomic(()=>db.transaction("rw",db.sharedSync,async()=>{bindConfirmationTransaction(check);assertScope();await db.sharedSync.delete("snapshot");assertScope();}));check.touch("snapshot-save");
        expected = undefined;
      }
      // Account permission is confirmed. A completed same-scope snapshot
      // can remain usable while an incremental or full refresh is in flight.
      // A recovered checkout invalidates the cursor but not the complete
      // signed catalog. Likewise the pre-cursor app had complete signed
      // snapshots. When the account scope is confirmed and that grant is
      // still valid, keep scanning available while recovery replays the queue.
      let validCachedCatalog = false;
      if (cache && sameScope(cache, active, tokenHash)) {
        try {
          capturedTime(cache);
          validCachedCatalog = true;
        } catch {
          // Expired grants cannot make a missing snapshot usable.
        }
      }
      assertScope();
      if (!roleMatches(active.role))throw new SharedScopeError("店舗の権限が変更されました");
      const verifiedCached=(expected&&sameScope(expected,active,tokenHash))||validCachedCatalog;
      if (verifiedCached&&recoveryAttempt===0) {
        useShared.setState({
          catalogVersion: useShared.getState().catalogVersion + 1,
          active, account, offline: false, error: "", syncingInitial: false, syncProgress: null,
          pendingCount: queued.length,
        });
      } else {
        useShared.setState({ active: null, syncingInitial: !verifiedCached, syncProgress: null, error: "" });
      }
      const fetchRead = async (base?: SharedSync, snapshot?: { token: string; collection?: string; offset?: number; afterId?: string|null; complete?: true }, pageForced?: string[]): Promise<ReadRequest> => {
        const startedAt = Date.now();
        const stage=snapshot?.complete?"snapshot-verify":snapshot?"snapshot-page":"snapshot-plan";
        const result = await reading(stage,()=>api<SharedRead>("read", {
          imageReferences: true,
          taxRateOne: true,
          offlineCheckout: Boolean(account.offlineCheckout),
          offlineCostSnapshots: account.productDetails === true,
          ...(account.deltaSync ? { deltaSync: true, paged: true } : {}),
          ...(account.renewOfflineGrant?{renewOfflineGrant:true}:{}),
          ...(account.keysetSync?{keysetSync:true}:{}),
          ...(snapshot ? { snapshot } : {}),
          ...(base?.cursor ? {
            cursor: base.cursor,

          } : {}),
          ...((pageForced ?? (base?.cursor ? base.dirtyProductIds : undefined))?.length
            ? { forceProductIds: pageForced ?? base?.dirtyProductIds } : {}),
        }, remoteId, 10000,undefined,token,check.signal,waiting=>check.phase(waiting?"api-lock":stage)),!snapshot);
        assertScope();
        return { result, base, startedAt };
      };
      const confirmPermission=async (role?: Role)=>{
        // Role is also checked on every server page/final validation. If the
        // account shrank during a multi-page sync, invalidate the prior view.
        const latest = await reading("account",()=>api<Account>("account", undefined, remoteId, 10000,undefined,token,check.signal,waiting=>check.phase(waiting?"api-lock":"account")));
        assertScope();
        account = latest;
        const shop = latest.stores.find((s) => s.id === remoteId);
        if (!shop || (role && shop.role !== role)) {denyCurrentScope();throw new SharedPermissionError("店舗の権限がありません");}
        localStorage.setItem(confirmedRoleKey(),shop.role);
        if (active?.role !== shop.role) {
          syncReason("scope");denyCurrentScope();
          check.phase("snapshot-save");await forgetSnapshot(db,()=>assertScope(),check);check.touch("snapshot-save");
          expected = undefined;
          cache = undefined;
          active = shop;
          useShared.setState({ account: latest, syncingInitial: true, syncProgress: null, error: "" });
        }
      };
      const read = async (base?: SharedSync): Promise<ReadRequest> => {
        for (let attempt = 0; ; attempt++) {
          try {
            const usableBase=base&&expected?.revision===base.revision&&active?.role===base.shop.role?base:undefined;
            assertScope();
            if (useShared.getState().syncingInitial) useShared.setState({syncProgress:null});
            const initial = await fetchRead(usableBase);
            if (initial.result.role !== active?.role) {denyCurrentScope();await confirmPermission(initial.result.role);}
            return initial.result.snapshotPlan
              ? await collectSnapshot(initial, (snapshot) => fetchRead(undefined, snapshot, initial.base?.dirtyProductIds),assertScope,()=>check.touch("snapshot-page"))
              : initial;
          } catch (error) {
            if (!(error instanceof Error) ||
                !/更新が競合しました|同期中に店舗データが変更|同期中にオフライン情報が変更|店舗の権限が変更/.test(error.message))
              throw error;
            syncReason("server-conflict");
            if(error.message.includes("店舗の権限が変更"))denyCurrentScope();
            await confirmPermission();
            if (attempt >= 2) throw new SharedProtocolError("共有店舗のデータ更新が続いています。再同期してください");
          }
        }
      };
      const base = account.deltaSync && !queued.length &&
        (expected?.dirtyProductIds?.length ?? 0) <= 200 &&
        (!account.offlineCheckout || cache) ? expected : undefined;
      if(!base?.cursor)syncReason(!expected?"initial":queued.length?"outbox":"unsupported-cursor");
      let request = await read(base);
      if(base?.cursor&&!request.result.delta)syncReason("server-full");
      if (!active) throw new SharedPermissionError("店舗の権限がありません");
      if (!canApplyDelta(request, active, tokenHash, cache)) {syncReason("invalid-delta");request = await read();}
      if (!canApplyDelta(request, active, tokenHash, cache))
        throw new SharedProtocolError("共有店舗の更新を確認できませんでした");
      let result = request.result;
      assertScope();
      let syncError = "";
      if (queued.length) {
        if (useShared.getState().syncingInitial) useShared.setState({syncProgress:{phase:"reconciling"}});
        if (!result.offlineGrant || queued.some((entry) =>
          entry.actor !== result.offlineGrant?.actor || entry.store !== remoteId)) {
          throw Error("未同期の会計があります。元のアカウントで再ログインしてください");
        }
        for (const entry of queued) {
          if (!entry.deferred && !navigator.locks &&
              Date.now() - entry.startedAt < 30000) break;
          try {
            if((entry.payload.memo || entry.payload.discountReason)&&!account.checkoutNotes)
              throw Error("会計メモに対応するまで未同期会計を保存します");
            if((entry.payload.cartDiscount || entry.payload.lines.some(line=>line.discount))&&!account.checkoutDiscounts)
              throw Error("割引機能に対応するまで未同期会計を保存します");
            attemptedReplay=true;
            assertScope();check.phase("outbox-replay");
            // A sent checkout is not canceled or retried by the watchdog.
            // Keep the serialization lock until its response, and retain the
            // durable UUID if the confirmation lease was lost.
            await api("checkout", checkoutReplayPayload(entry), remoteId,20000,undefined,token);
            check.touch("outbox-replay");
            const settlementGuard=()=>{
              assertScope();
              if(!active||!roleMatches(active.role))throw new SharedScopeError("店舗の権限が変更されました");
            };
            settlementGuard();
            check.phase("outbox-settle");await settleCheckout(db, entry.id,settlementGuard,check);check.touch("outbox-settle");
          } catch (error) {
            if (error instanceof StoreConfirmationStopped||error instanceof SharedNetworkError||error instanceof SharedPermissionError||isTransientIdbError(error)) throw error;
            syncError = publicErrorMessage(error,"会計を同期できません");
            break;
          }
        }
        if (!await reading("database",()=>db.pendingSales.count())) {
          request = await read();
          if (request.result.delta) throw new SharedProtocolError("共有店舗の全件を確認できませんでした");
          result = request.result;
        }
      }
      const pendingCount = await reading("database",()=>db.pendingSales.count());
      assertScope();
      const shop = { ...active, role: result.role };
      let snapshot: SharedSync | undefined;
      if (!pendingCount) {if (useShared.getState().syncingInitial) useShared.setState({syncProgress:{phase:"saving"}});check.phase("snapshot-save");snapshot = await applyRead(db, request, shop, tokenHash, token, expected, account.checkoutNotes === true,account.checkoutDiscounts===true,assertScope,check);check.touch("snapshot-save");}
      if (!pendingCount && !snapshot) {
        // A different tab committed a newer snapshot; retry rather than
        // rendering local rows under the losing response's permissions.
        throw new SharedConcurrentCommit();
      }
      if (pendingCount && cache && sameScope(cache, shop, tokenHash)) capturedTime(cache);
      if (pendingCount && (!cache || !sameScope(cache, shop, tokenHash)))
        throw Error("未同期の会計があります。元のアカウントで再ログインしてください");
      assertScope();
      if(!roleMatches(shop.role))throw new SharedScopeError("店舗の権限が変更されました");
      if(snapshot)localStorage.removeItem(scopeBlockedKey());
      useShared.setState({
        catalogVersion: useShared.getState().catalogVersion + 1,
        active: shop,
        account,
        offline: false,
        cachedCheckoutDiscounts:false,
        cachedCheckoutNotes: false,
        pendingCount,
        syncError,
        error: "",
        syncingInitial: false,
        syncProgress: null,
      });
      publicationComplete=true;
      if (snapshot?.indexedImages) queueProductImages(db,shop,tokenHash,token,lifecycle,Boolean(account.batchProductImages));
      return;
    } catch (error) {
      check.assert();
      useShared.setState({ syncingInitial: false, syncProgress: null });
      if(isNavigationInterruption(error,lifecycle)||pageLifecycleEnded(lifecycle))
        throw new SharedNavigationInterrupted();
      if (remoteId) {
        if(isTransientIdbError(error)||error instanceof SharedConcurrentCommit){
          // All local snapshot writes are atomic. Preserve the last completed
          // rows/cursor and the durable outbox; block UI until revalidated.
          blockSharedStorage();
          syncReason(error instanceof SharedConcurrentCommit?"concurrent-commit":"storage-retry");
          if(!attemptedReplay&&recoveryAttempt<2&&!document.hidden){
            await reading("database",()=>new Promise(resolve=>setTimeout(resolve,50*(recoveryAttempt+1))),false);
            continue; // fresh account + fresh IDB transaction, no replay duplicated
          }
          syncReason("storage-failed");
          sharedStorageReadFailed(error);
          throw new Error(sharedStorageMessage);
        }
        if(error instanceof SharedScopeError||error instanceof SharedPermissionError){
          // Never purge newly authorized rows from a stale request in another
          // tab. A definitive rejection blocks the old grant immediately.
          const stillSelected=()=>selectedScope()===remoteId&&
            (localStorage.getItem("pos.session")===requestedToken||
            (localStorage.getItem("pos.session")===null&&Boolean(localStorage.getItem(scopeBlockedKey()))));
          if(error instanceof SharedPermissionError&&stillSelected()){
            denyScope();
            const {db}=await reading("database",()=>import("./db"));
            try{await forgetSnapshot(db,()=>{check.assert();if(!stillSelected()||pageLifecycleEnded(lifecycle))throw new SharedScopeError("店舗またはログイン状態が変更されました");},check);}
            catch(e){if(isStorageQuotaError(e))noteStorageFailure(e);}
          }
          check.assert();blockSharedStorage(publicErrorMessage(error,sharedStorageMessage));
          throw error;
        }
        if (isStorageQuotaError(error)) {
          noteStorageFailure(error);
          // Do not purge or overwrite durable records on storage pressure.
          // Fail closed until this exact store can complete its next sync.
          useShared.setState({
            active:null,account:null,offline:false,
            error:"端末の保存容量が不足しています。空き容量を確保して再同期してください",
          });
        } else if (error instanceof SharedNetworkError) {
          if(!requestedToken||!currentScope(requestedToken)){
            blockSharedStorage("店舗またはログイン状態が変更されました");
            throw new SharedScopeError("店舗またはログイン状態が変更されました");
          }
          try{await offlineCache(error,requestedToken,lifecycle,check,()=>check.assert());}catch(e){check.assert();sharedStorageReadFailed(e);throw new Error(sharedStorageMessage);}
        } else {
          // No proof of invalid data or revoked access. Keep the durable
          // completed snapshot, fail closed, and retry on the next refresh.
          blockSharedStorage(publicErrorMessage(error,sharedStorageMessage));
        }
      }
      throw error;
    } finally {
      if(!check.signal.aborted&&epoch===refreshEpoch)useShared.setState({ refreshing: false });
    }
    }
  },check).catch(error=>{
    if(epoch===refreshEpoch&&!check.signal.aborted&&!pageLifecycleEnded(lifecycle)&&remoteId){
      // Failure before the Web Lock callback starts must not leave the
      // initial screen indefinitely blocked. The existing grant is not
      // assumed valid from the lock result.
      if(!useShared.getState().active&&!useShared.getState().error)
        blockSharedStorage(publicErrorMessage(error,sharedStorageMessage));
      useShared.setState({refreshing:false});
    }
    throw error;
  });
  const entry={token:requestedToken,lifecycle,promise,check};
  inFlight=entry;
  void promise.finally(()=>{check.finish();activeConfirmations.delete(check);if(inFlight===entry)inFlight=undefined;}).catch(()=>undefined);
  return promise;
}


let mutationRefreshTimer: ReturnType<typeof setTimeout>|undefined;
let mutationRefreshRunning=false, mutationRefreshAgain=false;
let mutationRefreshStarted=0;
let mutationRefreshFailures=0;
let mutationRefreshGeneration=0;
function interruptMutationRefresh(){clearTimeout(mutationRefreshTimer);mutationRefreshTimer=undefined;mutationRefreshStarted=0;mutationRefreshFailures=0;mutationRefreshRunning=false;mutationRefreshAgain=false;mutationRefreshGeneration++;}
// After a confirmed local mutation the previous authoritative cursor is kept.
// The normal quick delta can read outside the store write lock, then acquire
// it only for guarded publication. Older responses are discarded by revision.
async function fastMutationDelta():Promise<"done"|"retry"|"retry-network"|"fallback">{
  const token=localStorage.getItem("pos.session"),shop=useShared.getState().active;
  const initialAccount=useShared.getState().account;
  if(!token||!remoteId||!shop||!initialAccount?.deltaSync||useShared.getState().offline)return "fallback";
  if(inFlight)return "retry";
  const lifecycle=capturePageLifecycle(),blocked=localStorage.getItem(scopeBlockedKey());
  const guard=()=>{
    assertRefreshScope(token,lifecycle);
    const current=useShared.getState();
    if(blocked!==null||localStorage.getItem(scopeBlockedKey())!==blocked||!roleMatches(shop.role)||
       current.active?.id!==shop.id||current.active.role!==shop.role||current.offline||current.error)
      throw new SharedScopeError("店舗の権限が変更されました");
  };
  const {db}=await import("./db");
  const tokenHash=await sessionHash(token);
  try{
    guard();
    const [base,cache,pending]=await db.transaction("r",db.sharedSync,db.sharedCache,db.pendingSales,async()=>Promise.all([
      db.sharedSync.get("snapshot"),db.sharedCache.get("catalog"),db.pendingSales.count()
    ]));
    guard();
    if(!base?.cursor||!sameScope(base,shop,tokenHash)||pending||
       (base.dirtyProductIds?.length??0)>200||(initialAccount.offlineCheckout&&!cache))return "fallback";
    // Fresh account/role check before the delta, exactly as in the full flow.
    const rosterRevision=managementAccountRevision;
    const account=await api<Account>("account",undefined,remoteId,5000,undefined,token);
    guard();const active=account.stores.find(store=>store.id===remoteId);
    if(!active||active.role!==shop.role){denyScope();return "fallback";}
    const startedAt=Date.now();
    const result=await api<SharedRead>("read",{
      imageReferences:true,taxRateOne:true,offlineCheckout:Boolean(account.offlineCheckout),
      offlineCostSnapshots:account.productDetails===true,deltaSync:true,paged:true,cursor:base.cursor,
      ...(base.dirtyProductIds?.length?{forceProductIds:base.dirtyProductIds}:{}),
      ...(account.renewOfflineGrant?{renewOfflineGrant:true}:{}),
      ...(account.keysetSync?{keysetSync:true}:{})
    },remoteId,5000,undefined,token);
    guard();
    if(result.role!==shop.role){denyScope();return "fallback";}
    const request={result,startedAt,base};
    if(!result.delta||result.snapshotPlan||!canApplyDelta(request,shop,tokenHash,cache))return "fallback";
    const applied=await withSharedOperation(async()=>{
      guard();
      if(inFlight||rosterRevision!==managementAccountRevision)return false;
      return applyRead(db,request,active,tokenHash,token,base,account.checkoutNotes===true,
        account.checkoutDiscounts===true,guard);
    });
    if(!applied||rosterRevision!==managementAccountRevision)return "retry";
    guard();
    useShared.setState({active,account,catalogVersion:useShared.getState().catalogVersion+1,syncError:""});
    if(applied.indexedImages)queueProductImages(db,active,tokenHash,token,lifecycle,Boolean(account.batchProductImages));
    return "done";
  }catch(error){
    // Auth revocation detected after a response must block the old view now;
    // ordinary conflicts/transient reads run the existing, safe refresh flow.
    if(error instanceof SharedPermissionError&&currentScope(token)&&
      !pageLifecycleEnded(lifecycle)&&useShared.getState().active?.role===shop.role)denyScope();
    if(error instanceof SharedNetworkError&&!(error instanceof SharedScopeError)&&!isNavigationInterruption(error)&&
       currentScope(token)&&!pageLifecycleEnded(lifecycle)&&useShared.getState().active?.id===shop.id&&
       useShared.getState().active?.role===shop.role&&!localStorage.getItem(scopeBlockedKey()))return "retry-network";
    return "fallback";
  }
}
export function scheduleMutationRefresh(){
  if(!remoteId||logoutBlocked()||!navigator.onLine||document.hidden)return;
  const token=localStorage.getItem("pos.session"),lifecycle=capturePageLifecycle(),generation=mutationRefreshGeneration;
  const stillCurrent=()=>Boolean(token&&currentScope(token)&&!pageLifecycleEnded(lifecycle)&&generation===mutationRefreshGeneration&&!document.hidden);
  if(!stillCurrent())return;
  if(!mutationRefreshStarted)mutationRefreshStarted=Date.now();
  if(mutationRefreshRunning){mutationRefreshAgain=true;return;}
  clearTimeout(mutationRefreshTimer);
  // Burst writes share one trailing read; cap the debounce so continuous
  // business activity cannot indefinitely postpone server reconciliation.
  mutationRefreshTimer=setTimeout(()=>{
    if(!stillCurrent())return;
    mutationRefreshTimer=undefined;mutationRefreshRunning=true;mutationRefreshAgain=false;
    void (async()=>{
      const result=await fastMutationDelta();
      if(!stillCurrent())return;
      if(result==="retry-network"){
        // A transport timeout on an optional background read must not take the
        // exclusive write lock and stall the following checkout. Keep the
        // confirmed local catalog and reconcile with bounded background retry.
        if(++mutationRefreshFailures<=2)mutationRefreshAgain=true;
        else{mutationRefreshStarted=0;mutationRefreshFailures=0;useShared.setState({syncError:"店舗データの更新を確認できませんでした。再接続時に確認します"});}
      }else if(result==="fallback"||(result==="retry"&&Date.now()-mutationRefreshStarted>2000)){
        await refresh(true).catch(()=>undefined);mutationRefreshStarted=0;mutationRefreshFailures=0;
      }else if(result==="retry"){mutationRefreshAgain=true;}
      else {mutationRefreshStarted=0;mutationRefreshFailures=0;}
    })().catch(()=>undefined).finally(()=>{
      if(generation!==mutationRefreshGeneration)return;
      mutationRefreshRunning=false;
      if(mutationRefreshAgain)scheduleMutationRefresh();
    });
  },mutationRefreshFailures?Math.min(2000,500*2**(mutationRefreshFailures-1)):Math.max(0,Math.min(160,1000-(Date.now()-mutationRefreshStarted))));
}

export type CheckoutAuthorization = { store: string; token: string; role: string; actor?: string };
function assertCheckoutAuthorization(expected: CheckoutAuthorization) {
  if(logoutBlocked())throw new SharedScopeError(logoutMessage);
  const active = useShared.getState().active;
  if (remoteId !== expected.store ||
      (localStorage.getItem("pos.remote") ?? sessionStorage.getItem("pos.remote")) !== expected.store ||
      localStorage.getItem("pos.session") !== expected.token ||
      active?.id !== expected.store || active.role !== expected.role)
    throw new SharedNetworkError("店舗またはログイン状態が変更されました");
}
async function financialMutationScope(authorization?:CheckoutAuthorization):Promise<MutationScope&{token:string}>{
  const state=useShared.getState(),shop=state.active,token=authorization?.token??localStorage.getItem("pos.session"),
    lifecycle=capturePageLifecycle(),witness=localStorage.getItem(scopeBlockedKey());
  if(!token||!shop||shop.id!==remoteId)throw new SharedScopeError("店舗を確認してください");
  const current=()=>{
    try{
      assertRefreshScope(token,lifecycle);if(authorization)assertCheckoutAuthorization(authorization);
      const active=useShared.getState();
      return witness===null&&!localStorage.getItem(scopeBlockedKey())&&roleMatches(shop.role)&&
        active.active?.id===shop.id&&active.active.role===shop.role&&!active.offline&&!active.error;
    }catch{return false;}
  };
  if(!current())throw new SharedScopeError("店舗の権限が変更されました");
  const tokenHash=await sessionHash(token);
  if(!current())throw new SharedScopeError("店舗の権限が変更されました");
  return {store:shop.id,token,tokenHash,role:shop.role,current};
}
export async function checkoutShared(payload: CheckoutPayload, names: Record<string, string>, authorization?: CheckoutAuthorization) {
  const {publishConfirmedTransaction}=await import("./shared-confirmed-mutation");
  const { db } = await import("./db");
  const state = useShared.getState();
  if (!remoteId || !state.active) throw Error("共有店舗に接続してください");
  if (authorization) assertCheckoutAuthorization(authorization);
  // Ad hoc lines have no signed product proof. They may only use strict,
  // server-canonical checkout, even in a mixed cart. A dropped response keeps
  // the committing cart's exact UUID for idempotent retry; no fake grant.
  if(payload.lines.some(line=>line.adHoc)) {
    if(!state.account?.adHocCheckout || state.offline || !navigator.onLine)
      throw Error("未登録商品を含む会計はオンラインで確定してください");
    if(await db.pendingSales.count())throw Error("未同期会計を同期してから未登録商品を会計してください");
    for (const line of payload.lines) assertTaxRateAvailable(line.taxRate, Date.now(), state.account?.taxRateOne === true);
    let patched=false;
    try{
      await withSharedOperation(async () => {
        const scope=await financialMutationScope(authorization);
        const result=await api<unknown>("checkout",payload,remoteId,20000,authorization,scope.token);
        patched=await db.transaction("rw",db.tables,async()=>await publishConfirmedTransaction(db,result,scope,{
          id:payload.id,productIds:payload.lines.filter(line=>!line.adHoc).map(line=>line.id)
        }));
      });
    }finally{
      if(patched)scheduleMutationRefresh();else await refresh().catch(notifyReconnect);
    }
    return;
  }
  // A legacy server is still usable online. Never send deferred sales until
  // the new server has issued a signed catalog for this exact store/session.
  const cached = await db.sharedCache.get("catalog");
  if (!cached && !state.offline && !state.account?.offlineCheckout) {
    for (const line of payload.lines) assertTaxRateAvailable(line.taxRate, Date.now(), state.account?.taxRateOne === true);
    await withSharedOperation(async () => {
      if (authorization) assertCheckoutAuthorization(authorization);
      await api("checkout", payload, remoteId, 20000, authorization);
    }).finally(() => refresh().catch(notifyReconnect));
    return;
  }
  // Refresh an expired grant while connected instead of blocking a new sale.
  if (navigator.onLine && !state.offline) {
    try {
      if (!cached) throw Error("カタログ更新");
      capturedTime(cached);
      const proofs=await db.transaction("r",db.sharedProofs,async()=>Promise.all(payload.lines.map(line=>productProof(db,cached,line.id))));
      if(proofs.some(proof=>!proof))throw Error("商品マスタ更新");
    } catch {
      await refresh();
    }
  }
  let canonicalPublished=false;
  const mutationToken=localStorage.getItem("pos.session"),mutationLifecycle=capturePageLifecycle();
  await withSharedOperation(async () => {
    if (authorization) assertCheckoutAuthorization(authorization);
    const token = authorization?.token ?? localStorage.getItem("pos.session");
    const cache = await db.sharedCache.get("catalog");
    const active = useShared.getState().active;
    if (!token || !cache || !active || cache.shop.id !== remoteId ||
        cache.shop.id !== active.id || cache.tokenHash !== await sessionHash(token) ||
        (authorization && (cache.shop.role !== authorization.role || cache.grant.actor !== authorization.actor)))
      throw Error("再接続して商品マスタを取得してください");
    const checkoutLifecycle=capturePageLifecycle(),checkoutScopeStamp=localStorage.getItem(scopeBlockedKey());
    const checkoutGuard=()=>{
      assertRefreshScope(token,checkoutLifecycle);
      if(checkoutScopeStamp!==null||!roleMatches(active.role)||localStorage.getItem(scopeBlockedKey())!==checkoutScopeStamp||
          useShared.getState().active?.id!==active.id||useShared.getState().active?.role!==active.role)
        throw new SharedScopeError("店舗の権限が変更されました");
      if(authorization)assertCheckoutAuthorization(authorization);
    };
    const deferred = !navigator.onLine || useShared.getState().offline;
    const account=useShared.getState().account;
    if((payload.cartDiscount||payload.lines.some(line=>line.discount))&&!(deferred?cache.checkoutDiscounts:account?.checkoutDiscounts))
      throw Error("割引機能に対応するまで会計内容を保存します");
    if((payload.memo||payload.discountReason)&&!(deferred?cache.checkoutNotes:account?.checkoutNotes))
      throw Error("会計メモに対応するまで会計内容を保存します");
    const { entry, created } = await stageCheckout(db, cache, payload, deferred, names,checkoutGuard);
    useShared.setState({ pendingCount: await db.pendingSales.count() });
    if (!created || deferred) return;
    let serverConfirmed=false;
    try {
      // First request is strict, preserving the original online behavior.
      // The exact same UUID/payload is retained across a missing response.
      checkoutGuard();
      const result=await api<unknown>("checkout", payload, remoteId, 5000, authorization,token);
      serverConfirmed=true;
      checkoutGuard();
      canonicalPublished=await settleCheckout(db, entry.id,checkoutGuard,undefined,()=>publishConfirmedTransaction(db,result,{
        store:active.id,tokenHash:cache.tokenHash,role:active.role,current:()=>{
          try{checkoutGuard();return !useShared.getState().offline&&!useShared.getState().error;}catch{return false;}
        }
      },{id:payload.id,productIds:payload.lines.map(line=>line.id)}));
    } catch (error) {
      if(serverConfirmed){
        // The server acknowledged; never reject or delete the durable outbox
        // because local settlement failed. Refresh will reconcile the same ID.
        noteStorageFailure(error);
        throw new SharedNetworkError("会計結果を確認してください",{cause:error});
      }
      if (error instanceof SharedNetworkError) {
        // Always retain the exact staged UUID. A later authorized refresh
        // invalidates its cursor before replay, even if this page is stale.
        const retained=await db.pendingSales.update(entry.id, { deferred: true });
        const scopeStillCurrent=()=>{
          try{checkoutGuard();return true;}catch{return false;}
        };
        if(retained&&scopeStillCurrent()){
          // Do not erase a snapshot committed by a different authorization
          // while the response was uncertain. Guard both ends of the txn.
          try{await db.transaction("rw", db.sharedSync,async()=>{
            checkoutGuard();
            await db.sharedSync.delete("snapshot");
            checkoutGuard();
          });}catch(e){if(!(e instanceof SharedScopeError)&&!isNavigationInterruption(e))throw e;}
        }
        // A suspended page can lose the response after the server committed.
        // Keep the durable same-ID outbox, but do not claim a network outage.
        if(!isNavigationInterruption(error)&&scopeStillCurrent())await offlineCache(error,token,checkoutLifecycle);
      } else {
        await rejectCheckout(db, entry);
        throw error;
      }
    } finally {
      useShared.setState({ pendingCount: await db.pendingSales.count() });
    }
  }).finally(async () => {
    if(navigator.onLine&&mutationToken&&currentScope(mutationToken)&&!pageLifecycleEnded(mutationLifecycle)){
      if(canonicalPublished)scheduleMutationRefresh();else await refresh().catch(notifyReconnect);
    }
  });
}

export async function mutate(action: string, payload: unknown, authorization?: CheckoutAuthorization, guard?:()=>void) {
  const {publishConfirmedTransaction}=await import("./shared-confirmed-mutation");
  const {db}=await import("./db");
  let patched=false, acknowledged=false;
  try {
    await withSharedOperation(async () => {
      guard?.();
      if (action !== "checkout") await assertOnlineMutation();
      const scope=await financialMutationScope(authorization);
      const result=await api<unknown>(action,payload,scope.store,20000,authorization,scope.token);
      acknowledged=true;
      guard?.();
      // Dexie must recognize the callback itself as async to retain its
      // transaction context over nested native promises. Otherwise the
      // canonical read can commit before any of the affected writes.
      patched=await db.transaction("rw",db.tables,async()=>await publishConfirmedTransaction(db,result,scope));
    });
  } catch(error) {
    // A refund acknowledged by the server is not a failed refund if only
    // the local cache publication failed. Reconcile below and let the
    // caller check its exact ID before enabling another refund.
    if(action!=="returnProducts"||!acknowledged)throw error;
    reportPublicError(error);
    if(isStorageQuotaError(error))noteStorageFailure(error);
  } finally {
    if(patched)scheduleMutationRefresh();else await refresh().catch(notifyReconnect);
  }
}


export type CsvImportCounts = { rows: number; inserted: number; updated: number };
export type SharedCsvPreview = {
  csvHash: string;
  expectedVersion: number;
  store: string;
  tokenHash: string;
  actor?: string;
  pending?: PendingProductImport;
};

// Product export is available to the same shared-store roles that can edit
// products, independently of the server's bulk-import capability.
export function canExportSharedProducts(state: ReturnType<typeof useShared.getState>) {
  const shop = state.active;
  return Boolean(remoteId && shop?.id === remoteId &&
    (shop.role === "owner" || shop.role === "staff") && !state.offline && !state.error &&
    state.account?.stores.some(item => item.id === shop.id && item.role === shop.role));
}

function authorizedCsvImport() {
  const { account, active } = useShared.getState();
  if (!remoteId || !active || active.role === "cashier" || !account?.productBulkImport)
    throw Error("共有店舗のCSV取込権限がありません");
  return active;
}

function sameImportActor(pending: PendingProductImport, shop: SharedShop, hash: string, actor?: string) {
  return pending.store === shop.id &&
    (pending.actor && actor ? pending.actor === actor : pending.tokenHash === hash);
}

// No server request is required for preview. The exact locally confirmed store
// version travels with the CSV; if another terminal changes it before commit,
// the server rejects the whole import instead of overwriting concurrent edits.
export async function previewSharedCsv(csvHash: string): Promise<SharedCsvPreview> {
  return withSharedOperation(async () => {
    await assertOnlineMutation();
    const shop = authorizedCsvImport();
    const token = localStorage.getItem("pos.session");
    if (!token) throw Error("再ログインしてください");
    const tokenHash = await sessionHash(token);
    const { db } = await import("./db");
    return db.transaction("r", db.sharedSync, db.sharedCache, db.sharedImports, async () => {
      const snapshot = await db.sharedSync.get("snapshot");
      const cache = await db.sharedCache.get("catalog");
      if (!snapshot || !sameScope(snapshot, shop, tokenHash) || snapshot.dirtyProductIds?.length)
        throw Error("共有店舗を同期してからCSVを選び直してください");
      const actor = sameScope(cache, shop, tokenHash) ? cache?.grant.actor : undefined;
      const pending = await db.sharedImports.where("csvHash").equals(csvHash)
        .filter((entry) => sameImportActor(entry, shop, tokenHash, actor)).first();
      return {
        csvHash, expectedVersion: pending?.expectedVersion ?? snapshot.version, store: shop.id,
        tokenHash, actor, pending,
      };
    });
  });
}

export async function importSharedCsv(csv: string, preview: SharedCsvPreview, counts: CsvImportCounts) {
  const { db } = await import("./db");
  if (await sessionHash(csv) !== preview.csvHash) throw Error("選択したCSVが変更されました");
  let sent = false;
  let result: (CsvImportCounts & { importId: string; version: number }) | undefined;
  let synced = true;
  try {
    result = await withSharedOperation(async () => {
      await assertOnlineMutation();
      const shop = authorizedCsvImport();
      const token = localStorage.getItem("pos.session");
      if (!token || shop.id !== preview.store || await sessionHash(token) !== preview.tokenHash)
        throw Error("店舗またはログイン状態が変わりました。CSVを選び直してください");
      const pending = await db.transaction("rw", db.sharedSync, db.sharedCache, db.sharedImports, async () => {
        const snapshot = await db.sharedSync.get("snapshot");
        if (!snapshot || !sameScope(snapshot, shop, preview.tokenHash) || snapshot.dirtyProductIds?.length)
          throw Error("共有店舗を同期してからCSVを選び直してください");
        // A previous POST may have succeeded even if its response was lost.
        // Reuse the exact receipt ID/body/version instead of creating new IDs.
        const previous = await db.sharedImports.where("csvHash").equals(preview.csvHash)
          .filter((entry) => sameImportActor(entry, shop, preview.tokenHash, preview.actor)).first();
        if (previous) {
          if (previous.importId !== preview.pending?.importId)
            throw Error("未確定の取込があります。同じCSVを選び直してください");
          return previous;
        }
        if (preview.pending || snapshot.version !== preview.expectedVersion)
          throw Error("商品データが更新されました。CSVを選び直してください");
        const entry: PendingProductImport = {
          importId: crypto.randomUUID(), csvHash: preview.csvHash,
          store: shop.id, tokenHash: preview.tokenHash, actor: preview.actor,
          expectedVersion: preview.expectedVersion, ...counts,
        };
        await db.sharedImports.add(entry);
        return entry;
      });
      sent = true;
      try {
        const response = await api<CsvImportCounts & { importId: string; version: number }>(
          "importProductsCsv",
          { importId: pending.importId, expectedVersion: pending.expectedVersion, csv },
          shop.id, 120000,
        );
        if (response.importId !== pending.importId || response.rows !== pending.rows ||
            !Number.isSafeInteger(response.inserted) || response.inserted < 0 ||
            !Number.isSafeInteger(response.updated) || response.updated < 0 ||
            response.inserted + response.updated !== response.rows || !Number.isSafeInteger(response.version))
          throw new SharedNetworkError("CSV取込の確定結果を確認できませんでした");
        await db.sharedImports.delete(pending.importId);
        return response;
      } catch (error) {
        if (error instanceof SharedNetworkError)
          throw Error("CSV取込の結果が未確定です。同じCSVを選び直すと安全に確定結果を確認できます");
        // A definitive API rejection is atomic: nothing was imported. A new
        // attempt must be previewed against the latest synchronized version.
        await db.sharedImports.delete(pending.importId);
        throw error;
      }
    });
  } finally {
    if (sent) await refresh().catch(() => { synced = false; });
  }
  return { ...result!, synced };
}
