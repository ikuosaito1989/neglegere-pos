import { z } from "zod";
import { product, photo, named, paymentQr, sale, item as saleItem, type db as databaseType, type Product, type PaymentQr } from "./db";
import { cashSession, cashMovement } from "./cash-model";
import { indexLegacyImages, indexLegacyProofs, sameImage } from "./shared-assets";
import type { SharedSync } from "./shared-offline";
import {affectedReportSaleIds,updateReportIndex} from "./report-index";

export type MutationScope = { store:string;tokenHash:string;role:string;current:()=>boolean };
const version=z.number().int().nonnegative().safe();
const sha=z.string().regex(/^[0-9a-f]{64}$/);
// Lazily construct schemas after the cyclic db/shared module has initialized.
const confirmedProduct=()=>z.object({product,image:photo.omit({src:true}).extend({sha256:sha.optional()}).nullable(),version,category:named.optional()});
const confirmedPayment=()=>z.object({paymentQr:paymentQr.partial({src:true}).nullable(),version,sourceSha256:sha.optional()});
const confirmedTransaction=()=>z.object({version,products:product.array(),sales:sale.array(),saleItems:saleItem.array(),cashSessions:cashSession.array(),cashMovements:cashMovement.array()});

export async function imageSha256(src:string){
  // The server hashes original image bytes, not the MIME prefix/data URL.
  // Keep JPEG hashing compatible with the separate payment QR contract.
  if(!/^data:image\/(?:jpeg|webp);base64,[a-zA-Z0-9+/]+=*$/.test(src))return undefined;
  const binary=atob(src.slice(src.indexOf(",")+1));
  const bytes=new Uint8Array(binary.length);
  for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),byte=>byte.toString(16).padStart(2,"0")).join("");
}
const sameScope=(scope:MutationScope,snapshot:SharedSync|undefined)=>{
  return !!snapshot&&snapshot.shop.id===scope.store&&snapshot.shop.role===scope.role&&snapshot.tokenHash===scope.tokenHash;
};
function mutationGuard(scope:MutationScope){
  if(!scope.current())throw Error("店舗またはログイン状態が変更されました");
}
function matches(actual:Product,expected:Product){
  if(actual.id!==expected.id)return false;
  if(expected.deleted)return Boolean(actual.deleted);
  if(actual.deleted)return false;
  return (["name","category","price","stock","taxRate","scanCode","cost","memo","lowStockThreshold"] as const)
    .every(key=>expected[key]===undefined||Object.is(actual[key]??null,expected[key]??null));
}
// A grant signs these product fields, including whether stock is tracked.
// Optimistic quantities may change without invalidating its signed product.
const sameSignedProduct=(old:Product|undefined,next:Product)=>
  old&&!old.deleted&&!next.deleted&&old.name===next.name&&old.price===next.price&&
  old.taxRate===next.taxRate&&(old.stock===null)===(next.stock===null)&&old.cost===next.cost;

async function invalidateProductProofs(database:typeof databaseType,scope:MutationScope,previous:Product|undefined,next:Product){
  if(sameSignedProduct(previous,next))return;
  const cache=await database.sharedCache.get("catalog");
  if(!cache)return;
  if(cache.shop.id!==scope.store||cache.shop.role!==scope.role||cache.tokenHash!==scope.tokenHash)
    throw Error("店舗を確認してください");
  if(!cache.indexedProofs){
    await indexLegacyProofs(database,cache,()=>mutationGuard(scope));
    await database.sharedCache.put({...cache,indexedProofs:true,grant:{...cache.grant,proofs:{}}});
  }
  await database.sharedProofs.delete(next.id);
}

function updatedSnapshot(snapshot:SharedSync,mutationVersion:number,dirty:string[]=[]):SharedSync{
  // A mutation acknowledgment is NOT a sync cursor. Continue from the last
  // completed server cursor so unrelated cross-device writes cannot be skipped.
  return {...snapshot,mutationVersion,revision:crypto.randomUUID(),dirtyProductIds:[...new Set([...(snapshot.dirtyProductIds??[]),...dirty])]};
}

export async function publishConfirmedProduct(
  database:typeof databaseType, raw:unknown, expected:Product, src:string|undefined,
  scope:MutationScope, finish:()=>Promise<void>
):Promise<boolean>{
  const parsed=confirmedProduct().safeParse(raw);
  if(!parsed.success)return false; // legacy API: read back using full protocol
  const result=parsed.data;
  if(!matches(result.product,expected)||result.product.updatedAt<expected.updatedAt||
    result.image&&result.image.id!==expected.id||
    result.category&&result.category.name!==result.product.category||
    (src===""&&result.image!==null))return false;
  const digest=src?await imageSha256(src):undefined;
  if(src&&(!digest||result.image?.sha256!==digest))return false;
  mutationGuard(scope);
  return database.transaction("rw",[database.products,database.categories,database.productImages,database.sharedSync,
    database.sharedImageRefs,database.sharedCache,database.sharedProofs,database.pendingSales,database.pendingProductSaves],async()=>{
      mutationGuard(scope);
      const snapshot=await database.sharedSync.get("snapshot");
      if(!snapshot||!sameScope(scope,snapshot)||result.version<Math.max(snapshot.version,snapshot.mutationVersion??snapshot.version)||await database.pendingSales.count())return false;
      const old=await database.products.get(expected.id);
      if(old&&old.updatedAt>result.product.updatedAt)return false;
      // A legacy or partially migrated snapshot can be upgraded here, but the
      // image bytes are not reused until matching metadata is verified.
      if(!snapshot.indexedImages)await indexLegacyImages(database,snapshot,()=>mutationGuard(scope));
      await invalidateProductProofs(database,scope,old,result.product);
      if(result.category) {
        // Unique name index: applying a response on top of an older catalog
        // may collide with a different row. Abort rather than guessing identity.
        const sameName=await database.categories.where("name").equals(result.category.name).first();
        if(sameName&&sameName.id!==result.category.id)throw Error("カテゴリーを再同期してください");
        await database.categories.put(result.category);
      }
      await database.products.put(result.product);
      const previous=await database.sharedImageRefs.get(expected.id);
      if(result.image===null){
        if(previous||await database.productImages.where(":id").equals(expected.id).count()){
          await database.productImages.delete(expected.id);await database.sharedImageRefs.delete(expected.id);
        }
      }else if(src){
        // Atomic source-cache publication. Later delta read sees same metadata
        // and will not enqueue this uploaded-and-confirmed image again.
        if(!sameImage(previous,result.image)||previous?.pending!==0||previous.sha256!==digest){
          const {sha256: _hash,...reference}=result.image;void _hash;
          await database.productImages.put({...reference,src});
          await database.sharedImageRefs.put({...result.image,pending:0});
        }
      }else if(!sameImage(previous,result.image)){
        await database.productImages.delete(expected.id);
        await database.sharedImageRefs.put({...result.image,pending:1});
      }
      const {imageRefs: _refs,pendingImageIds: _ids,...compact}=snapshot;void _refs;void _ids;
      await database.sharedSync.put({...updatedSnapshot(compact,result.version,[expected.id]),indexedImages:true});
      await finish();mutationGuard(scope);return true;
    });
}

export async function publishConfirmedPayment(database:typeof databaseType,raw:unknown,expected:PaymentQr|null,method:string,
  scope:MutationScope,finish:()=>Promise<void>):Promise<boolean>{
  const parsed=confirmedPayment().safeParse(raw);
  if(!parsed.success)return false;
  const result=parsed.data;
  const returned=result.paymentQr;
  if((!returned)!==(!expected))return false;
  if(returned&&expected){
    if(returned.id!==method||returned.name!==expected.name)return false;
    if(returned.src!==undefined ? returned.src!==expected.src :
      !result.sourceSha256||await imageSha256(expected.src)!==result.sourceSha256)return false;
  }
  mutationGuard(scope);
  return database.transaction("rw",database.paymentQrs,database.sharedSync,database.pendingSettingsSaves,database.pendingSales,async()=>{
    mutationGuard(scope);const snapshot=await database.sharedSync.get("snapshot");
    if(!snapshot||!sameScope(scope,snapshot)||result.version<Math.max(snapshot.version,snapshot.mutationVersion??snapshot.version)||await database.pendingSales.count())return false;
    const previous=await database.paymentQrs.get(method);
    if(returned&&expected){
      if(previous&&previous.updatedAt>returned.updatedAt)return false;
      await database.paymentQrs.put({...returned,src:expected.src});
    }else if(previous)await database.paymentQrs.delete(method);
    await database.sharedSync.put(updatedSnapshot(snapshot,result.version));
    await finish();mutationGuard(scope);return true;
  });
}

// Each canonical financial result includes only the affected rows of this
// mutation. All writes execute inside the caller's still-guarded transaction.
// Receipts and carts are settled by that same caller; no network here.
export async function publishConfirmedTransaction(database:typeof databaseType,raw:unknown,scope:MutationScope,
  checkout?:{id:string;productIds:string[]}):Promise<boolean>{
  const parsed=confirmedTransaction().safeParse(raw);
  if(!parsed.success)return false;
  const result=parsed.data;
  if(scope.role==="cashier"&&(result.sales.length||result.saleItems.length||result.cashSessions.length||result.cashMovements.length))return false;
  if(checkout){
    const ids=new Set(checkout.productIds);
    if(result.products.some(row=>!ids.has(row.id))||
      result.sales.some(row=>row.id!==checkout.id)||
      result.saleItems.some(row=>row.saleId!==checkout.id)||
      (scope.role!=="cashier"&&!result.sales.some(row=>row.id===checkout.id)))return false;
  }
  mutationGuard(scope);
  const snapshot=await database.sharedSync.get("snapshot");
  if(!snapshot||!sameScope(scope,snapshot)||result.version<Math.max(snapshot.version,snapshot.mutationVersion??snapshot.version))return false;
  const oldProducts=await database.products.bulkGet(result.products.map(row=>row.id));
  if(result.products.some((row,i)=>oldProducts[i]&&oldProducts[i]!.updatedAt>row.updatedAt))return false;
  const oldSales=await database.sales.bulkGet(result.sales.map(row=>row.id));
  if(result.sales.some((row,i)=>oldSales[i]&&oldSales[i]!.updatedAt>row.updatedAt))return false;
  const reportIds=await affectedReportSaleIds(database,{sales:result.sales,saleItems:result.saleItems},{});
  for(const [i,row] of result.products.entries()){
    await invalidateProductProofs(database,scope,oldProducts[i],row);
  }
  if(result.products.length)await database.products.bulkPut(result.products.map(row=>{
    if(scope.role!=="cashier")return row;
    const {cost,memo,lowStockThreshold,...safe}=row;void cost;void memo;void lowStockThreshold;return safe;
  }));
  if(result.sales.length)await database.sales.bulkPut(result.sales);
  if(result.saleItems.length)await database.saleItems.bulkPut(result.saleItems);
  if(result.cashSessions.length)await database.cashSessions.bulkPut(result.cashSessions);
  if(result.cashMovements.length)await database.cashMovements.bulkPut(result.cashMovements);
  await updateReportIndex(database,reportIds);
  await database.sharedSync.put(updatedSnapshot(snapshot,result.version,result.products.map(row=>row.id)));
  mutationGuard(scope);return true;
}
