import type { db as shopDatabase, Photo } from "./db";
import type { SharedShop } from "./shared";
import type { DiscountSpec } from "./checkout-discounts";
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
};
export type SharedSync = {
  id: "snapshot";
  revision: string;
  shop: SharedShop;
  tokenHash: string;
  version: number;
  cursor?: string;
  imageRefs?: Omit<Photo, "src">[];
  pendingImageIds?: string[];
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
export function capturedTime(cache: SharedCache, now = Date.now()) {
  const elapsed = now - cache.receivedAt;
  const serverTime = cache.serverTime ?? cache.grant.issuedAt;
  if (elapsed < -300000 || serverTime + Math.max(0, elapsed) > cache.grant.expiresAt)
    throw Error("オフライン会計の有効期限が切れました。再接続してください");
  return Math.max(cache.grant.issuedAt, serverTime + Math.max(0, elapsed));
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
  return db.transaction("rw", db.products, db.pendingSales, db.sharedSync, async () => {
    assertScope?.();
    const original = await db.pendingSales.get(payload.id);
    assertScope?.();
    if (original) {
      if (original.actor !== cache.grant.actor || original.store !== cache.shop.id ||
          JSON.stringify({ ...original.payload, taxRateOne: undefined }) !== JSON.stringify({ ...payload, taxRateOne: undefined }))
        throw Error("同じ会計IDの内容が異なります");
      return { entry: original, created: false };
    }
    const capturedAt = capturedTime(cache);
    for (const line of payload.lines) assertTaxRateAvailable(line.taxRate, capturedAt);
    const lines: PendingCheckout["offline"]["lines"] = [];
    if (new Set(payload.lines.map((line) => line.id)).size !== payload.lines.length)
      throw Error("商品明細が重複しています");
    for (const line of payload.lines) {
      const current = await db.products.get(line.id);
      const proof = cache.grant.proofs[line.id];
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
