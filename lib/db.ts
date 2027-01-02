import {validProductImage} from "./product-image";
import {changedProductInfoTime} from "./product-updated-at";
import type {ProductReading} from "./product-readings";
import { assertSharedAvailable, logoutEpochChanged, readLogout, subscribeLogout } from "./logout-state";
import type {PendingSettingsSave} from "./pending-settings-save";
import type { ReceiptRecord } from "./receipt-model";
import { type RefundSignatureRecord } from "./refund-signature";
import { assertTaxRateAvailable } from "./tax-rate";
import { remoteId, useShared } from "../lib/shared";
import { currentShopId, shopGeneration, sharedDestination, localShopSelectionStamp } from "./shops";
import { type CashSession, type CashMovement } from "./cash-model";
import type { ReportLedger, ReportTotals } from "./report-index";
import Dexie, { type Table } from "dexie";
import type { PendingCheckout, SharedCache, SharedSync, SharedProof, SharedImageReference, PendingProductImport } from "./shared-offline";
import type { CartDraft } from "./cart-drafts";
import {saveSharedProduct,type PendingProductSave} from "./pending-product-save";
import { z } from "zod";
import { assignProductNumbers, nextProductNumber, parseProductNumber } from "./product-number";
import { discountSpecSchema } from "./checkout-discounts";
import { lowStockThreshold,stockMovement,type InventoryMovement,type StoredInventoryDraft,type PendingInventoryAdjustment } from "./inventory-model";
import { productCost, productMemo } from "./product-details";
import { checkoutNote } from "./checkout-notes";
import { isInternalCode, scanCodeSchema } from "./product-code";
export const taxRate = z
  .union([z.literal(0), z.literal(1), z.literal(8), z.literal(10)])
  .default(0);
const integer = z.number().int().nonnegative();
const meta = z.object({
  id: z.string().min(1),
  createdAt: integer,
  updatedAt: integer,
});
export const product = meta.extend({
  productNumber: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
  productUpdatedAt: integer.optional(),
  deleted: z.boolean().optional(),
  id: z.string().regex(/^P[0-9A-F]{16}$/),
  name: z.string().trim().min(1).max(100),
  scanCode: scanCodeSchema.nullable().optional(),
  taxRate,
  price: integer.max(99999999),
  cost: productCost,
  memo: productMemo,
  stock: integer.max(99999999).nullable(),
  lowStockThreshold,
  category: z.string(),
});
const refund = meta.pick({ id: true, createdAt: true }).extend({
  signed: z.literal(true).optional(),
  cancelledAt: integer.optional(),
  returnDate: z.iso.date().optional(),
  restock: z.boolean(),
  lines: z
    .array(
      z.object({
        itemId: z.string().min(1),
        quantity: integer.positive(),
        net: integer,
      }),
    )
    .min(1),
});
export type Refund = z.infer<typeof refund>;
export const sale = meta.extend({
  cashier: z.string().optional(),
  cashPayment: z.boolean().optional(),
  offlineSyncedAt: integer.optional(),
  offlineStockReview: integer.optional(),
  total: integer,
  paid: integer,
  discount: integer,
  cartDiscount: discountSpecSchema.optional(),
  memo: checkoutNote,
  discountReason: checkoutNote,
  method: z.string().min(1),
  void: z.boolean(),
  refunds: refund.array().optional(),
});
export const item = meta.extend({
  saleId: z.string(),
  productId: z.string(),
  adHoc: z.literal(true).optional(),
  productNumber: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
  name: z.string(),
  taxRate,
  price: integer,
  cost: productCost,
  quantity: integer.positive(),
  tracked: z.boolean(),
  net: integer,
  lineDiscount: discountSpecSchema.optional(),
});
export const photo = meta.extend({
  src: z.string().refine(validProductImage,"商品画像の形式または容量が不正です"),
});
export const paymentQr = meta.extend({
  src: z.string().regex(/^data:image\/jpeg;base64,[a-zA-Z0-9+/]+=*$/),
  name: z.string().trim().min(1).max(40),
});
export type PaymentQr = z.infer<typeof paymentQr>;
export const named = meta.extend({ name: z.string() });
export type Product = z.infer<typeof product>;
export type Sale = z.infer<typeof sale>;
export type Item = z.infer<typeof item>;
export type Photo = z.infer<typeof photo>;
type Named = z.infer<typeof named>;
export function openShopDatabase(id: string, generation = shopGeneration) {
  if(generation==="remote")assertSharedAvailable();
  const database = new Dexie(
    generation
      ? "neglegere-pos-" + generation + "-" + id
      : id === "default"
        ? "neglegere-pos"
        : "neglegere-pos-" + id,
  ) as Dexie & {
    products: Table<Product, string>;
    productReadings: Table<ProductReading,string>;
    sales: Table<Sale, string>;
    saleItems: Table<Item, string>;
    categories: Table<Named, string>;
    productImages: Table<Photo, string>;
    settings: Table<Named, string>;
    pendingSettingsSaves: Table<PendingSettingsSave,string>;
    paymentQrs: Table<PaymentQr, string>;
    cashSessions: Table<CashSession, string>;
    cashMovements: Table<CashMovement, string>;
    pendingSales: Table<PendingCheckout, string>;
    sharedCache: Table<SharedCache, string>;
    sharedSync: Table<SharedSync, string>;
    sharedProofs: Table<SharedProof, string>;
    sharedImageRefs: Table<SharedImageReference, string>;
    sharedImports: Table<PendingProductImport, string>;
    refundSignatures: Table<RefundSignatureRecord, [string, string]>;
    cartDrafts: Table<CartDraft, string>;
    receiptRecords: Table<ReceiptRecord, [string,string]>;
    pendingProductSaves: Table<PendingProductSave,string>;
    reportLedger: Table<ReportLedger,string>;
    reportTotals: Table<ReportTotals,string>;
    inventoryMovements: Table<InventoryMovement,string>;
    inventoryDrafts: Table<StoredInventoryDraft,string>;
    pendingInventoryAdjustments: Table<PendingInventoryAdjustment,string>;
  };
  database.version(1).stores({
    products: "id,jan,updatedAt",
    categories: "id,&name",
    productImages: "id",
    sales: "id,createdAt",
    saleItems: "id,saleId,productId",
    settings: "id",
  });
  database
    .version(2)
    .stores({ products: "id,updatedAt", paymentQrs: "id" })
    .upgrade((tx) =>
      tx
        .table("products")
        .toCollection()
        .modify((product) => {
          delete product.jan;
        }),
    );
  database
    .version(3)
    .stores({})
    .upgrade(async (tx) => {
      for (const table of ["products", "saleItems"])
        await tx
          .table(table)
          .toCollection()
          .modify((row) => {
            row.taxRate ??= 0;
          });
    });
  database.version(4).stores({ cashSessions: "id,openedAt", cashMovements: "id,sessionId" });
  database.version(5).stores({ products: "id,scanCode,updatedAt" });
  database.version(6).stores({ pendingSales: "id,startedAt", sharedCache: "id" });
  database.version(7).stores({ sharedSync: "id" });
  database.version(8).stores({ sharedImports: "importId,csvHash" });
  database.version(9).stores({ cartDrafts: "id,scope,checkoutId" });
  database.version(10).stores({ refundSignatures: "[saleId+refundId],saleId" });
  database.version(11).stores({ receiptRecords: "[saleId+scope],saleId" });
  database.version(12).stores({ products: "id,scanCode,updatedAt,&productNumber" }).upgrade(async tx => {
    // The server is authoritative for shared-store numbers; never invent local ones.
    if (generation === "remote") return;
    const products = assignProductNumbers(await tx.table<Product>("products").toArray());
    await tx.table("products").bulkPut(products);
    const numbers = new Map(products.map(p => [p.id, p.productNumber]));
    await tx.table("saleItems").toCollection().modify(row => {
      if (row.productNumber === undefined) row.productNumber = numbers.get(row.productId);
    });
  });
  // Sales touched by a recent refund can predate the ranking window.
  // Add an index only; no records or backup format are modified.
  database.version(13).stores({ sales: "id,createdAt,updatedAt" });
  database.version(14).stores({pendingProductSaves:"id",pendingSettingsSaves:"id"});
  // Reporting-only projections: no business-row rewrite on upgrade; lazily rebuild.
  database.version(15).stores({ sales:"id,createdAt,updatedAt,[createdAt+id]", reportLedger:"id,*days,*aliases", reportTotals:"id", products:"id,scanCode,updatedAt,&productNumber,createdAt,[createdAt+productNumber]", cashSessions:"id,openedAt,close.at" });
  // Disposable, derived local reading index; never part of server or backup.
  database.version(16).stores({productReadings:"id"});
  // Local authorization-scoped derivatives only. Existing embedded grants and
  // references remain readable until atomic, successful synchronization.
  database.version(17).stores({sharedProofs:"id",sharedImageRefs:"id,pending"});
  // Journal starts prospectively; existing product and sale rows are not fabricated as movements.
  database.version(18).stores({inventoryMovements:"id,[createdAt+id],[productId+createdAt+id],operationId",inventoryDrafts:"id",pendingInventoryAdjustments:"id"});
  return database;
}
export const db = remoteId
  ? openShopDatabase(remoteId, "remote")
  : openShopDatabase(currentShopId);
if(typeof window!=="undefined"&&remoteId){
  subscribeLogout(()=>{
    try{if(logoutEpochChanged()||readLogout()?.phase==="cleanup")db.close();}
    catch{db.close();}
  });
}
export const stamp = (id: string) => ({
  id,
  createdAt: Date.now(),
  updatedAt: Date.now(),
});
export const blank = (): Product => ({
  ...stamp(
    "P" + crypto.randomUUID().replaceAll("-", "").slice(-16).toUpperCase(),
  ),
  name: "",
  price: 0,
  taxRate: 10,
  stock: 1,
  category: "",
});
export async function lookup(code: string) {
  if (isInternalCode(code)) {
    const p = await db.products.get(code);
    return p?.deleted ? undefined : p;
  }
  if (!scanCodeSchema.safeParse(code).success) return undefined;
  const matches = await db.products.where("scanCode").equals(code).filter((p) => !p.deleted).toArray();
  return matches.length === 1 ? matches[0] : undefined;
}
export async function lookupProductNumber(value: string) {
  const n = parseProductNumber(value);
  if (n === undefined) return undefined;
  const p = await db.products.where("productNumber").equals(n).first();
  return p?.deleted ? undefined : p;
}
export const productNameKey = (name: string) =>
  name.normalize("NFKC").trim().toLowerCase();

export function hasProductName(name: string, exceptId: string) {
  const key = productNameKey(name);
  return db.products
    .filter(
      (p) => !p.deleted && p.id !== exceptId && productNameKey(p.name) === key,
    )
    .first();
}
export function captureLocalProductScope(){
  const stamp=typeof window==="undefined"?null:localShopSelectionStamp();
  return ()=>{
    if(sharedDestination(currentShopId)||typeof window!=="undefined"&&(stamp!==localShopSelectionStamp()||localStorage.getItem("pos.remote")))throw Error("店舗を確認して開き直してください");
  };
}
export async function save(input: Product, edit = false, src?: string, rememberTax?:true) {
  const p = product.parse(input);
  if (remoteId) {
    if(p.lowStockThreshold!==undefined&&useShared.getState().account?.inventoryManagement!==true)throw Error("在庫通知に対応するまで店舗を同期して最新版へ更新してください");
    if(p.stock===null&&p.lowStockThreshold!=null)p.lowStockThreshold=null;
    if (!p.deleted) assertTaxRateAvailable(p.taxRate, Date.now(), useShared.getState().account?.taxRateOne === true);
    return saveSharedProduct(p, edit, src, rememberTax);
  }
  const guard=captureLocalProductScope();
  const {withCartWriteLock}=await import("./cart-drafts");
  await withCartWriteLock(db.name,()=>db.transaction(
    "rw",
    db.products,
    db.categories,
    db.productImages,
    db.inventoryMovements,
    async () => {
      guard();
      const old = await db.products.get(p.id);
      if (edit && old?.updatedAt !== p.updatedAt)
        throw Error("商品が更新されました。開き直してください");
      // Ignore caller-supplied numbers; the original row owns its immutable number.
      p.productNumber = old?.productNumber ?? nextProductNumber(
        (await db.products.orderBy("productNumber").last())?.productNumber,
      );
      if (p.cost === undefined && old?.cost !== undefined) p.cost = old.cost;
      if (p.memo === undefined && old?.memo !== undefined) p.memo = old.memo;
      if (p.lowStockThreshold === undefined && old?.lowStockThreshold !== undefined) p.lowStockThreshold = old.lowStockThreshold;
      if (p.stock===null&&p.lowStockThreshold!=null) p.lowStockThreshold=null;
      if (p.scanCode === undefined && old?.scanCode !== undefined) p.scanCode = old.scanCode;
      if (p.deleted) p.scanCode = null;
      if (p.scanCode && await db.products.where("scanCode").equals(p.scanCode).filter((item) => !item.deleted && item.id !== p.id).first())
        throw Error("同じ商品コードが登録済みです");
      if (await hasProductName(p.name, p.id))
        throw Error("同じ名前の商品が登録済みです");
      if (
        p.category &&
        !(await db.categories.where("name").equals(p.category).count())
      )
        await db.categories.add({
          ...stamp(crypto.randomUUID()),
          name: p.category,
        });
      if (!p.deleted) assertTaxRateAvailable(p.taxRate);
      p.updatedAt = Math.max(Date.now(), p.updatedAt + 1);
      const priorPhoto=src===undefined?undefined:await db.productImages.get(p.id);
      p.productUpdatedAt=changedProductInfoTime(p,old,src!==undefined&&(priorPhoto?.src??"")!==src);
      if (edit) await db.products.put(p);
      else await db.products.add(p);
      const movement=stockMovement(old,p,p.deleted?"delete":old?"edit":"create",p.updatedAt);
      if(movement)await db.inventoryMovements.add(movement);
      if (src) await db.productImages.put(photo.parse({ ...stamp(p.id), src }));
      else if (src === "") await db.productImages.delete(p.id);
      guard();
    },
  ));
}
export async function remove(id: string, expectedUpdatedAt?: number) {
  function assertCurrent(p?: Product) {
    if (expectedUpdatedAt !== undefined && (!p || p.deleted || p.updatedAt !== expectedUpdatedAt))
      throw Error("商品が更新されました。開き直してください");
  }
  if (remoteId) {
    const p = await db.products.get(id);
    assertCurrent(p);
    if (p) return save({ ...p, deleted: true, scanCode: null, ...(!useShared.getState().account?.inventoryManagement?{lowStockThreshold:undefined}:{}) }, true, "");
    return;
  }
  const guard=captureLocalProductScope();
  const {withCartWriteLock}=await import("./cart-drafts");
  return withCartWriteLock(db.name,()=>db.transaction("rw", db.products, db.productImages, db.inventoryMovements, async () => {
    guard();
    const old=await db.products.get(id);
    assertCurrent(old);
    if(!old||old.deleted)return;
    await db.productImages.delete(id);
    const next:Product={...old,deleted:true,scanCode:null,updatedAt:Math.max(Date.now(),old.updatedAt+1)};
    await db.products.put(next);
    const movement=stockMovement(old,next,"delete",next.updatedAt);
    if(movement)await db.inventoryMovements.add(movement);
    guard();
  }));
}
