import {z} from "zod";
import type {Product} from "./db";

const stockCount=z.number().int().nonnegative().max(99999999);
export const lowStockThreshold=stockCount.nullable().optional();
export const inventoryKind=z.enum(["create","edit","delete","csv","checkout","returnProducts","cancelRefund","cancel","stocktake","receipt","adjustment"]);
export const inventoryReason=z.enum(["receipt","damage","lost","other","stocktake"]);
export const inventoryMovement=z.object({
  id:z.string().min(1).max(100),productId:z.string().regex(/^P[0-9A-F]{16}$/),
  productName:z.string().min(1).max(100),productNumber:z.number().int().positive().safe().optional(),
  kind:inventoryKind,reason:inventoryReason.optional(),before:stockCount.nullable(),after:stockCount.nullable(),
  delta:z.number().int().min(-99999999).max(99999999).nullable(),
  createdAt:z.number().int().nonnegative().safe(),actor:z.string().min(1).max(100).optional(),
  operationId:z.string().min(1).max(255).optional(),
}).refine(m=>m.delta===(m.before===null||m.after===null?null:m.after-m.before)&&!(m.before===null&&m.after===null),"在庫履歴の数量を確認してください");
export type InventoryMovement=z.infer<typeof inventoryMovement>;
export const inventoryChangeInput=z.object({
  productId:z.string().regex(/^P[0-9A-F]{16}$/),expectedUpdatedAt:z.number().int().nonnegative().safe(),
  expectedStock:stockCount,stock:stockCount,kind:z.enum(["stocktake","receipt","adjustment"]),reason:inventoryReason.optional(),
}).refine(l=>l.kind==="stocktake"||l.kind==="receipt"&&l.stock>l.expectedStock||l.kind==="adjustment"&&l.stock!==l.expectedStock,"在庫の数量を確認してください")
  .refine(l=>l.kind==="stocktake"?l.reason===undefined||l.reason==="stocktake":l.kind==="receipt"?l.reason===undefined||l.reason==="receipt":l.reason==="other"||((l.reason==="damage"||l.reason==="lost")&&l.stock<l.expectedStock),"在庫変更の理由を確認してください");
export type InventoryChangeInput=z.infer<typeof inventoryChangeInput>;
export const inventoryOperation=z.object({operationId:z.uuid(),lines:inventoryChangeInput.array().min(1).max(500)})
  .refine(o=>new Set(o.lines.map(l=>l.productId)).size===o.lines.length,"同一商品が重複しています");
export const inventoryCursor=z.object({createdAt:z.number().int().nonnegative().safe(),id:z.string().min(1).max(100)});
export type InventoryCursor=z.infer<typeof inventoryCursor>;
const inventoryDraftSchema=z.object({operationId:z.uuid(),lines:inventoryChangeInput.array().max(500),updatedAt:z.number().int().nonnegative().safe(),pending:z.boolean().optional()})
  .refine(o=>new Set(o.lines.map(l=>l.productId)).size===o.lines.length,"同一商品が重複しています");
export {inventoryDraftSchema};
export type InventoryDraft=z.infer<typeof inventoryDraftSchema>;
export type InventoryDraftScope={store:string|null;role?:"owner"|"staff";tokenHash?:string;actor?:string};
export type StoredInventoryDraft=InventoryDraft&InventoryDraftScope&{id:"current"};
export type PendingInventoryAdjustment=StoredInventoryDraft & {pending:true};
export const isLowStock=(p:Pick<Product,"stock"|"deleted"|"lowStockThreshold">)=>!p.deleted&&p.stock!==null&&p.lowStockThreshold!=null&&p.stock<=p.lowStockThreshold;

/** No synthetic movement for an existing row, untracked item, or information-only edit.
 * Deleting a tracked row records its retained quantity; returns may revive its identity.
 */
export function stockMovement(previous:Product|undefined,next:Product,kind:InventoryMovement["kind"],createdAt:number,
  operationId?:string,reason?:InventoryMovement["reason"]):InventoryMovement|undefined {
  const before=previous?.stock??null,after=next.stock;
  if(before===null&&after===null)return;
  const lifecycle=!previous||Boolean(previous.deleted)!==Boolean(next.deleted);
  if(before===after&&!lifecycle&&kind!=="stocktake")return;
  return inventoryMovement.parse({
    id:crypto.randomUUID(),productId:next.id,productName:next.name,productNumber:next.productNumber,
    kind,reason,before,after,delta:before===null||after===null?null:after-before,createdAt,operationId,
  });
}
