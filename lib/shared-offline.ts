import type { db as shopDatabase, Photo } from "./db";
import type { SharedShop } from "./shared";
import { safeCartTotals, type DiscountSpec } from "./checkout-discounts";
import { normalizeCheckoutNotes } from "./checkout-notes";
import { assertTaxRateAvailable } from "./tax-rate";

export type CheckoutPayload = {
  taxRateOne?: true;
  id: string;
  method: string;
  cashPayment: boolean;
  discount: number;
  cartDiscount?: DiscountSpec;
  memo?: string;
  discountReason?: string;
  paid: number;
  lines: { id: string; price: number; taxRate: number; quantity: number; discount?: DiscountSpec; adHoc?: {name:string} }[];
};
export type OfflineGrant = {
  actor: string;
  issuedAt: number;
  expiresAt: number;
  proofs: Record<string, string>;
};
export type SharedProof = { id: string; proof: string };
export type SharedImageReference = Omit<Photo, "src"> & { pending: 0 | 1; sha256?: string };
export type SharedCache = {
  id: "catalog";
  shop: SharedShop;
  tokenHash: string;
  checkoutNotes?: true;
  receivedAt: number;
  // Server clock at the last snapshot/delta, not the reused grant issuance.
  serverTime?: number;
  checkoutDiscounts?:true;
  grant: OfflineGrant;
  // New clients use one IndexedDB record per product, no full map clone.
  indexedProofs?: true;
};
export type SharedSync = {
  id: "snapshot";
  revision: string;
  shop: SharedShop;
  tokenHash: string;
  version: number;
  cursor?: string;
  // Highest locally acknowledged mutation, never used as cursor.
  mutationVersion?: number;
  imageRefs?: Omit<Photo, "src">[];
  pendingImageIds?: string[];
  // New clients use indexed SharedImageReference records instead.
  indexedImages?: true;
  // Strict online checkout may be an idempotent receipt replay. Request EVERY
  // optimistically touched product authoritatively even at an unchanged version.
  dirtyProductIds?: string[];
};
export type PendingProductImport = {
  importId: string;
  store: string;
  tokenHash: string;
  actor?: string;
  csvHash: string;
  expectedVersion: number;
  rows: number;
  inserted: number;
  updated: number;
};
export type PendingCheckout = {
  id: string;
  actor: string;
  store: string;
  startedAt: number;
  deferred: boolean;
  payload: CheckoutPayload;
  offline: {
    issuedAt: number;
    expiresAt: number;
    capturedAt: number;
    lines: { id: string; name: string; tracked: boolean; proof: string }[];
  };
};
// Capability is advertised only on the outgoing copy. Never modify the
// durable UUID, captured timestamp, proof, or legacy receipt payload.
export function checkoutReplayPayload(entry: PendingCheckout) {
  return { ...entry.payload, taxRateOne: true as const, offline: entry.offline };
}

export async function sessionHash(token: string) {
  return Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token))),
    (value) => value.toString(16).padStart(2, "0"),
  ).join("");
}
// Share the exact same trusted-clock check between the durable checkout
// and the UI. Never extend the signed grant using a client-side deadline.
export type OfflineCheckoutClock = Pick<SharedCache, "receivedAt" | "serverTime"> & {
  grant: Pick<OfflineGrant, "issuedAt" | "expiresAt">;
};
export const offlineCheckoutExpiredMessage = "オフライン会計の有効期限が切れました。再接続してください";
export class OfflineCheckoutExpiredError extends Error {
  constructor() { super(offlineCheckoutExpiredMessage); this.name = "OfflineCheckoutExpiredError"; }
}
export function capturedTime(cache: OfflineCheckoutClock, now = Date.now()) {
  const elapsed = now - cache.receivedAt;
  const serverTime = cache.serverTime ?? cache.grant.issuedAt;
  if (elapsed < -300000 || serverTime + Math.max(0, elapsed) > cache.grant.expiresAt)
    throw new OfflineCheckoutExpiredError();
  return Math.max(cache.grant.issuedAt, serverTime + Math.max(0, elapsed));
}
export async function productProof(db: typeof shopDatabase, cache: SharedCache, id: string) {
  return cache.indexedProofs ? (await db.sharedProofs.get(id))?.proof : cache.grant.proofs[id];
}

// A durably deferred sale is locally complete. Remove only the exact
// committing draft in its authenticated actor/role scope, in the very same
// transaction that persists the outbox and optimistic stock. A stale active
// draft from another checkout/account, or a held cart, is never touched.
async function settleDeferredDraft(db:typeof shopDatabase,cache:SharedCache,payload:CheckoutPayload,guard?:()=>void){
  const scope="actor:"+cache.grant.actor+":"+cache.shop.role,key="active:"+scope;
  guard?.();
  const draft=await db.cartDrafts.get(key);
  if(!draft||draft.scope!==scope||draft.checkoutId!==payload.id||draft.status!=="committing"||
     draft.payment?.paid!==payload.paid||draft.payment.method!==payload.method||draft.payment.cashPayment!==payload.cashPayment||
     draft.cart.length!==payload.lines.length||draft.cart.some((line,i)=>{
       const other=payload.lines[i];
       return line.p.id!==other.id||line.p.price!==other.price||line.p.taxRate!==other.taxRate||line.q!==other.quantity||
         JSON.stringify(line.discount??null)!==JSON.stringify(other.discount??null);
     }))return;
  // Committing drafts are frozen by cart-drafts.ts (retry changes only the
  // lease/revision), but additionally verify normalized checkout values so
  // even a malformed legacy draft cannot be mistaken for the accepted sale.
  const mode=draft.discountMode??"yen",value=Number(draft.discount);
  const totals=safeCartTotals(draft.cart,value,mode),extended=mode==="percent"||draft.cart.some(line=>line.discount!==undefined);
  if(!totals||totals.discount!==payload.discount||extended!==Boolean(payload.cartDiscount)||
     (extended&&(payload.cartDiscount?.mode!==mode||payload.cartDiscount.value!==value)))return;
  try{
    const notes=normalizeCheckoutNotes(draft.notes);
    if(notes?.memo!==payload.memo||notes?.discountReason!==payload.discountReason)return;
  }catch{return;}
  guard?.();
  await db.cartDrafts.delete(key);
}

export async function stageCheckout(
  db: typeof shopDatabase,
  cache: SharedCache,
  payload: CheckoutPayload,
  deferred: boolean,
  names?: Record<string, string>,
  assertScope?: () => void,
) {
  if(payload.lines.some(line=>line.adHoc)) throw Error("未登録商品は共有店舗でオンライン会計のみ利用できます");
  return db.transaction("rw", [db.products, db.pendingSales, db.sharedSync, db.sharedProofs, db.sharedCache, db.cartDrafts], async () => {
    assertScope?.();
    const original = await db.pendingSales.get(payload.id);
    assertScope?.();
    if (original) {
      if (original.actor !== cache.grant.actor || original.store !== cache.shop.id ||
          JSON.stringify({ ...original.payload, taxRateOne: undefined }) !== JSON.stringify({ ...payload, taxRateOne: undefined }))
        throw Error("同じ会計IDの内容が異なります");
      if(original.deferred)await settleDeferredDraft(db,cache,payload,assertScope);
      assertScope?.();
      return { entry: original, created: false };
    }
    // Cache/proof table is a single atomic grant; do not read if another tab
    // renewed or replaced the grant between authorization and this transaction.
    const currentCache = await db.sharedCache.get("catalog");
    if (cache.indexedProofs && (!currentCache?.indexedProofs || currentCache.tokenHash!==cache.tokenHash || currentCache.shop.id!==cache.shop.id || currentCache.shop.role!==cache.shop.role || currentCache.grant.actor!==cache.grant.actor || currentCache.grant.issuedAt!==cache.grant.issuedAt || currentCache.grant.expiresAt!==cache.grant.expiresAt))
      throw Error("再接続して商品マスタを取得してください");
    const capturedAt = capturedTime(cache);
    for (const line of payload.lines) assertTaxRateAvailable(line.taxRate, capturedAt);
    const lines: PendingCheckout["offline"]["lines"] = [];
    if (new Set(payload.lines.map((line) => line.id)).size !== payload.lines.length)
      throw Error("商品明細が重複しています");
    for (const line of payload.lines) {
      const current = await db.products.get(line.id);
      const proof = await productProof(db, cache, line.id);
      if (!current || current.deleted || !proof ||
          current.price !== line.price || (current.taxRate ?? 0) !== line.taxRate ||
          (names && current.name !== names[line.id]))
        throw Error("商品が変更されました。再接続してカートを入れ直してください");
      const tracked = current.stock !== null;
      if (tracked && current.stock! < line.quantity)
        throw Error(current.name + " の在庫が不足しています");
      lines.push({ id: line.id, name: current.name, tracked, proof });
      // Optimistic local stock is part of the same durable transaction, not
      // a timestamp/version change to the server's authoritative master.
      if (tracked)
        await db.products.update(line.id, { stock: current.stock! - line.quantity });
    }
    const entry: PendingCheckout = {
      id: payload.id,
      actor: cache.grant.actor,
      store: cache.shop.id,
      startedAt: Date.now(),
      deferred,
      payload,
      offline: {
        issuedAt: cache.grant.issuedAt,
        expiresAt: cache.grant.expiresAt,
        capturedAt,
        lines,
      },
    };
    // The cursor and optimistic stock are committed together. A recovered
    // outbox always forces a complete read, but direct online success can use
    // a delta which explicitly returns each dirty product.
    const sync = await db.sharedSync.get("snapshot");
    if (sync) {
      if (deferred) await db.sharedSync.delete("snapshot");
      else await db.sharedSync.put({
        ...sync,
        revision: crypto.randomUUID(),
        dirtyProductIds: [...new Set([...(sync.dirtyProductIds ?? []), ...payload.lines.map((line) => line.id)])],
      });
    }
    await db.pendingSales.add(entry);
    if(deferred)await settleDeferredDraft(db,cache,payload,assertScope);
    assertScope?.();
    return { entry, created: true };
  });
}
// Only a definitive rejection of the first online request can roll back a
// locally staged transaction. Network/ambiguous responses are never discarded.
export async function rejectCheckout(db: typeof shopDatabase, entry: PendingCheckout) {
  await db.transaction("rw", db.products, db.pendingSales, async () => {
    const current = await db.pendingSales.get(entry.id);
    if (!current || current.deferred) return;
    for (const [index, line] of entry.payload.lines.entries()) {
      const item = await db.products.get(line.id);
      if (entry.offline.lines[index].tracked && item && item.stock !== null)
        await db.products.update(line.id, { stock: item.stock + line.quantity });
    }
    await db.pendingSales.delete(entry.id);
  });
}
