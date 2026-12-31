import {stockMovement} from "./inventory-model";
import { updateReportIndex } from "./report-index";
import { currentShopId, sharedDestination } from "./shops";
import { remoteId, mutate, checkoutShared, useShared, refresh, SharedNetworkError, type CheckoutAuthorization } from "../lib/shared";
import {
  db,
  stamp,
  sale,
  item,
  hasProductName,
  type Sale,
  type Refund,
  product,
  type Item,
} from "./db";
import {
  activeRefunds,
  refundLine,
  refundMovements,
  returnDay,
  returnedQuantity,
} from "./refunds";
import { assertTaxRateAvailable } from "./tax-rate";
import { withCartWriteLock } from "./cart-drafts";
import { assertRefundScope, refundScopeCurrent, type RefundScope } from "./refund-scope";
import { reportPublicError } from "./public-error";
import { signatureData } from "./refund-signature";
import type { Line } from "./store";
import { normalizeCheckoutNotes, type CheckoutNotes } from "./checkout-notes";
import { adHocId, validateAdHocLine } from "./ad-hoc-item";
import { allocateDiscountedNets, cartTotals, discountLines, lineDiscounts, type DiscountMode } from "./checkout-discounts";
export function amount(cart: Line[], discount: number, paid: number, mode:DiscountMode="yen") {
  const {gross,total}=cartTotals(cart,discount,mode);
  if(!Number.isSafeInteger(paid)||paid<total)
    throw Error("数量・値引き・お預かりを確認してください");
  return {gross,total,change:paid-total};
}
export function saleLines(cart: Line[], gross: number, total: number) {
  const basis=lineDiscounts(discountLines(cart));
  if(basis.gross!==gross)throw Error("会計金額を確認してください");
  const nets=allocateDiscountedNets(basis.lineAmounts.map(l=>l.basis),total);
  return cart.map((line,i)=>({...line,net:nets[i]}));
}
export type CheckoutOptions = {discountMode?: DiscountMode;notes?:CheckoutNotes};

const atomic = (run: () => Promise<void>) =>
  db.transaction("rw", [db.products, db.sales, db.saleItems, db.cartDrafts, db.reportLedger, db.reportTotals,db.inventoryMovements], run);
export function checkout(
  id: string,
  cart: Line[],
  discount: number,
  paid: number,
  method: string,
  cashPayment = method === "現金",
  authorization?: CheckoutAuthorization,
  options?: CheckoutOptions,
) {
  for (const line of cart) {
    if (line.adHoc) validateAdHocLine(line);
    else if (adHocId.test(line.p.id)) throw Error("未登録商品の入力内容を確認してください");
  }
  if(cart.some(l=>l.adHoc)&&new Set(cart.map(l=>l.p.id)).size!==cart.length)throw Error("商品明細が重複しています");
  const notes=normalizeCheckoutNotes(options?.notes);
  const mode=options?.discountMode??"yen";
  const values=cartTotals(cart,discount,mode);
  amount(cart,discount,paid,mode);
  const extended=mode==="percent"||cart.some(line=>line.discount!==undefined);
  const cartDiscount=extended?{mode,value:discount}:undefined;
  if (remoteId) {
    const state=useShared.getState();
    if(notes&&!(state.account?.checkoutNotes||(state.offline&&state.active&&state.cachedCheckoutNotes)))throw Error("会計メモを保存するため、最新版に更新して同期してください");
    if(extended&&!(state.account?.checkoutDiscounts||(state.offline&&state.active&&state.cachedCheckoutDiscounts)))throw Error("割引機能を使用するには店舗を同期してください");
    return checkoutShared({
      id,
      taxRateOne: true,
      discount: values.discount,
      ...(cartDiscount?{cartDiscount}:{}),
      paid,
      method,
      cashPayment,
      ...notes,
      lines: cart.map(({ p, q, discount: lineDiscount, adHoc }) => ({
        id: p.id,
        price: p.price,
        taxRate: p.taxRate,
        quantity: q,
        ...(adHoc ? {adHoc:{name:p.name}} : {}),
        ...(lineDiscount?{discount:lineDiscount}:{}),
      })),
    }, Object.fromEntries(cart.map(({ p }) => [p.id, p.name])), authorization);
  }
  return atomic(async () => {
    if (sharedDestination(currentShopId))
      throw Error("共有店舗で会計してください");
    const { total, gross } = amount(cart, discount, paid,mode);
    const checkoutTime = Date.now();
    for (const {p} of cart) assertTaxRateAvailable(p.taxRate, checkoutTime);
    await db.sales.add(
      sale.parse({ id, createdAt: checkoutTime, updatedAt: checkoutTime, total, discount:values.discount, ...(cartDiscount?{cartDiscount}:{}), paid, method, cashPayment, void: false, ...notes }),
    );
    for (const { p, q, net, discount: lineDiscount, adHoc } of saleLines(cart, gross, total)) {
      if (adHoc) {
        await db.saleItems.add(item.parse({
          id: crypto.randomUUID(), createdAt: checkoutTime, updatedAt: checkoutTime,
          saleId: id, productId: p.id, adHoc: true, name: p.name,
          price: p.price, taxRate: p.taxRate ?? 0, quantity: q, tracked: false, net,...(lineDiscount?{lineDiscount}:{}),
        }));
        continue;
      }
      const current = await db.products.get(p.id);
      if (
        !current ||
        current.deleted ||
        current.price !== p.price ||
        (current.taxRate ?? 0) !== (p.taxRate ?? 0) ||
        current.name !== p.name
      )
        throw Error("商品が変更されました。カートを入れ直してください");
      if (current.stock !== null) {
        if (current.stock < q) throw Error(p.name + " の在庫が不足しています");
        const updated={...current,stock:current.stock-q,productUpdatedAt:current.productUpdatedAt??current.updatedAt,updatedAt:Math.max(current.updatedAt+1,Date.now())};
        await db.products.put(updated);
        const movement=stockMovement(current,updated,"checkout",checkoutTime,id);
        if(movement)await db.inventoryMovements.add(movement);
      }
      await db.saleItems.add(
        item.parse({
          id: crypto.randomUUID(),
          createdAt: checkoutTime,
          updatedAt: checkoutTime,
          saleId: id,
          productId: p.id,
          productNumber: current.productNumber,
          name: p.name,
          price: p.price,
          cost: current.cost,
          taxRate: p.taxRate ?? 0,
          quantity: q,
          tracked: current.stock !== null,
          net,
          ...(lineDiscount?{lineDiscount}:{}),
        }),
      );
    }
    await updateReportIndex(db,[id]);
    await db.cartDrafts.where("checkoutId").equals(id).delete();
  });
}
/** Resolve only this refund, under the original authorized scope. Never
 * use another store's cache or a matching amount as proof of completion. */
export async function refundRecorded(id:string,request:Refund,signature:string|undefined,scope:RefundScope){
  if(!refundScopeCurrent(scope))return false;
  try{
    const saved=(await db.sales.get(id))?.refunds?.find(row=>row.id===request.id);
    return refundScopeCurrent(scope)&&!!saved&&saved.cancelledAt===undefined&&
      saved.returnDate===request.returnDate&&saved.restock===request.restock&&
      !!saved.signed===!!signature&&saved.lines.length===request.lines.length&&
      request.lines.every(line=>saved.lines.some(row=>row.itemId===line.itemId&&row.quantity===line.quantity&&row.net===line.net));
  }catch(error){reportPublicError(error);return false;}
}
export async function refreshRecordedRefund(id:string,request:Refund,signature:string|undefined,scope:RefundScope){
  assertRefundScope(scope);
  if(scope.store!==null)await refresh();
  return refundRecorded(id,request,signature,scope);
}
export function returnProducts(id: string, request: Refund, signature?: string, scope?: RefundScope): Promise<void | "confirmed-pending"> {
  if (scope) assertRefundScope(scope);
  if (signature) signatureData.parse(signature);
  if (signature && !scope) throw Error("店舗を確認して署名し直してください");
  if (remoteId) {
    const payload = {
      saleId: id,
      request: {
        id: request.id,
        returnDate: request.returnDate,
        restock: request.restock,
        lines: request.lines,
      },
      ...(signature ? {signature} : {}),
    };
    if (!scope || scope.store === null) return mutate("returnProducts", payload);
    return (async()=>{
      try{
        await mutate("returnProducts",payload,scope,()=>{
          assertRefundScope(scope);
          if(signature && !useShared.getState().account?.refundSignatures) throw Error("署名保存に対応していません");
        });
      }catch(error){
        // A lost response can still have committed. The finally-read in
        // mutate may already have recovered the exact same refund.
        if(error instanceof SharedNetworkError&&await refundRecorded(id,request,signature,scope))return;
        throw error;
      }
      // Server success is definitive; if the local history is not updated
      // yet, do not let the user resubmit as a fresh refund.
      if(!await refundRecorded(id,request,signature,scope)) return "confirmed-pending" as const;
    })();
  }
  return withCartWriteLock(db.name,()=>db.transaction("rw",[db.products,db.sales,db.saleItems,db.refundSignatures,db.reportLedger,db.reportTotals,db.inventoryMovements],async () => {
    if (scope) assertRefundScope(scope);
    if (sharedDestination(currentShopId))
      throw Error("部分返品は端末内の店舗で利用できます");
    const original = await db.sales.get(id);
    if (!original || original.void) throw Error("この取引は返品できません");
    const prior = original.refunds?.find((entry) => entry.id === request.id);
    if (prior?.cancelledAt !== undefined || request.cancelledAt !== undefined)
      throw Error("取り消した返品は再登録してください");
    if (prior) {
      const existing = await db.refundSignatures.get([id,request.id]);
      if ((existing?.signature ?? undefined) !== signature || Boolean(prior.signed) !== Boolean(signature) || prior.returnDate !== request.returnDate || prior.restock !== request.restock || JSON.stringify(prior.lines) !== JSON.stringify(request.lines)) throw Error("同じ返品IDの内容が異なります");
      return;
    }
    if (
      request.returnDate !== undefined &&
      (request.returnDate < returnDay(original.createdAt) ||
        request.returnDate > returnDay(Date.now()))
    )
      throw Error("返品日は会計日から今日までの範囲で指定してください");
    const lines = await db.saleItems.where("saleId").equals(id).toArray();
    const itemById = new Map(lines.map((line) => [line.id, line]));
    if (
      !request.lines.length ||
      new Set(request.lines.map((line) => line.itemId)).size !==
        request.lines.length
    )
      throw Error("返品する商品を確認してください");
    const entries = [];
    const now = Math.max(
      original.updatedAt + 1,
      original.createdAt,
      Date.now(),
    );
    for (const requested of request.lines) {
      const line = itemById.get(requested.itemId);
      if (!line) throw Error("この取引の商品が見つかりません");
      const returned = refundLine(
        line,
        returnedQuantity(original, line.id),
        requested.quantity,
        activeRefunds(original),
      );
      if (returned.net !== requested.net)
        throw Error("返金額が変わりました。返品内容を確認し直してください");
      entries.push(returned);
      if (!request.restock || !line.tracked) continue;
      const current = await db.products.get(line.productId);
      if (!current || current.stock === null)
        throw Error("在庫管理を再開するか、「在庫に戻す」をオフにしてください");
      const updated = product.parse({
        ...current,
        stock: current.stock + returned.quantity,
        deleted:
          !!current.deleted &&
          !!(await hasProductName(current.name, current.id)),
        productUpdatedAt: current.productUpdatedAt??current.updatedAt,
          updatedAt: Math.max(current.updatedAt + 1, now),
      });
      await db.products.put(updated);
      const movement=stockMovement(current,updated,"returnProducts",now,request.id);
      if(movement)await db.inventoryMovements.add(movement);
    }
    await db.sales.put(
      sale.parse({
        ...original,
        updatedAt: Math.max(original.updatedAt + 1, now),
        refunds: [
          ...(original.refunds ?? []),
          { ...request, signed: signature ? true : undefined, createdAt: now, lines: entries },
        ],
      }),
    );
    await updateReportIndex(db,[id]);
    if (signature) await db.refundSignatures.add({saleId:id,refundId:request.id,signature});
    if (scope) assertRefundScope(scope);
  }));
}
export function cancelRefund(saleId: string, refundId: string) {
  if (remoteId) return mutate("cancelRefund", { saleId, refundId });
  return withCartWriteLock(db.name,()=>atomic(async () => {
    if (sharedDestination(currentShopId))
      throw Error("共有店舗で操作してください");
    const original = await db.sales.get(saleId);
    const entry = original?.refunds?.find((refund) => refund.id === refundId);
    if (!original || original.void || !entry)
      throw Error("返品履歴が見つかりません");
    if (entry.cancelledAt !== undefined) return;
    const now = Math.max(
      Date.now(),
      original.updatedAt + 1,
      entry.createdAt + 1,
    );
    if (entry.restock) {
      for (const line of entry.lines) {
        const item = await db.saleItems.get(line.itemId);
        if (!item || item.saleId !== saleId)
          throw Error("返品明細が見つかりません");
        if (!item.tracked) continue;
        const current = await db.products.get(item.productId);
        if (!current || current.stock === null)
          throw Error("在庫管理を再開してください");
        if (current.stock < line.quantity)
          throw Error(
            item.name + " の在庫が不足しているため返品を取り消せません",
          );
        const updated={...current,stock:current.stock-line.quantity,productUpdatedAt:current.productUpdatedAt??current.updatedAt,updatedAt:Math.max(current.updatedAt+1,now)};
        await db.products.put(updated);
        const movement=stockMovement(current,updated,"cancelRefund",now,refundId);
        if(movement)await db.inventoryMovements.add(movement);
      }
    }
    entry.cancelledAt = now;
    original.updatedAt = now;
    await db.sales.put(original);
    await updateReportIndex(db,[saleId]);
  }));
}

export function cancel(id: string) {
  if (remoteId) return mutate("cancel", id);
  return withCartWriteLock(db.name,()=>atomic(async () => {
    if (sharedDestination(currentShopId)) throw Error("共有店舗で操作してください");
    const s = await db.sales.get(id);
    if (!s || s.void) throw Error("取消済みです");
    if (activeRefunds(s).length)
      throw Error("残りの商品は「商品を返品」から返品してください");
    for (const line of await db.saleItems
      .where("saleId")
      .equals(id)
      .toArray()) {
      if (!line.tracked) continue;
      const p = await db.products.get(line.productId);
      if (!p || p.stock === null)
        throw Error("在庫管理を再開してから取り消してください");
      const updated=product.parse({...p,deleted:!!p.deleted&&!!(await hasProductName(p.name,p.id)),stock:p.stock+line.quantity,productUpdatedAt:p.productUpdatedAt??p.updatedAt,updatedAt:Math.max(p.updatedAt+1,Date.now())});
      await db.products.put(updated);
      const movement=stockMovement(p,updated,"cancel",updated.updatedAt,id);
      if(movement)await db.inventoryMovements.add(movement);
    }
    await db.sales.update(id, { void: true, updatedAt: Date.now() });
    await updateReportIndex(db,[id]);
  }));
}
export const day = (t: number) => new Date(t).toLocaleDateString("sv-SE");
export type SummaryMap=Map<string,{label:string;count:number;value:number}>;
export function summarize(sales: Sale[], items: Item[], mode: string, dateOf = day) {
  const map:SummaryMap=new Map();
  summarizeBatch(map,sales,items,mode,dateOf);
  return finishSummary(map,mode);
}
export function summarizeBatch(map:SummaryMap,sales:Sale[],items:Item[],mode:string,dateOf=day,phase:"all"|"sale"|"refund"="all"){
  const active = new Map(sales.filter((s) => !s.void).map((s) => [s.id, s]));
  const movements = [
    ...(phase==="refund"?[]:items.flatMap((line) => {
      const sale = active.get(line.saleId);
      return sale ? [{ line, sale, date: dateOf(sale.createdAt), sign: 1 }] : [];
    })),
    ...(phase==="sale"?[]:refundMovements(sales, items).flatMap(
      ({ items, sale, time, returnDate }) =>
        items.map((line) => ({
          line,
          sale,
          date: returnDate ?? dateOf(time),
          sign: -1,
        })),
    )),
  ];
  for (const { line: l, sale: s, date, sign } of movements) {
    const key =
      mode === "税率別"
        ? String(l.taxRate ?? 0)
        : mode === "商品別"
          ? l.productId
          : mode === "支払い別"
            ? s.method
            : date.slice(0, mode === "月別" ? 7 : 10);
    const row = map.get(key) ?? {
      label:
        mode === "税率別"
          ? key === "0"
            ? "税設定なし"
            : key + "%"
          : mode === "商品別"
            ? l.name
            : key,
      count: 0,
      value: 0,
    };
    row.count += sign * l.quantity;
    row.value += sign * l.net;
    map.set(key, row);
  }
}
export function finishSummary(map:SummaryMap,mode:string){
  const rows = [...map.values()];
  // IndexedDB item IDs and refund movements do not imply chronological order.
  // ISO date/month labels sort lexicographically, before UI pagination.
  if (mode === "日別" || mode === "月別")
    rows.sort((a, b) => b.label.localeCompare(a.label));
  return rows;
}

export function includedTax(amount: number, rate: number) {
  return Number((BigInt(amount) * BigInt(rate)) / BigInt(100 + rate));
}
