import "fake-indexeddb/auto";
import { expect, it, beforeEach } from "vitest";
import { normalizeCheckoutNotes, checkoutNote } from "../lib/checkout-notes";
import { db, blank, save } from "../lib/db";
import { day, checkout, cancel } from "../lib/sales";
import { salesDetailCsvTable, salesDocuments, reportCsv } from "../lib/sales-documents";
import { checkoutCartDraft, initializeCartDrafts, mutateCartDraft, holdActiveCart, previewHeldCart, resumeHeldCart } from "../lib/cart-drafts";
import { usePOS } from "../lib/store";
import { backup, validate } from "../lib/backup";

beforeEach(async () => {
  await db.delete();
  await db.open();
});
it("会計メモは任意・絵文字を含む300文字上限、制御文字と過大入力を拒否", () => {
  expect(normalizeCheckoutNotes({memo:"",discountReason:"  "})).toBeUndefined();
  expect(normalizeCheckoutNotes({memo:"🙂".repeat(300),discountReason:"改行\nあり"})).toEqual({memo:"🙂".repeat(300),discountReason:"改行\nあり"});
  expect(checkoutNote.safeParse("🙂".repeat(301)).success).toBe(false);
  expect(checkoutNote.safeParse("不正\u0000文字").success).toBe(false);
  expect(checkoutNote.safeParse(null).success).toBe(false);
});
it("会計メモは保留・再開・会計・取消・バックアップで保持され、売上明細CSVにのみ追加", async () => {
  const p = {...blank(), name:"メモ商品", stock:3, price:150};
  await save(p);
  const product = (await db.products.get(p.id))!;
  await initializeCartDrafts();
  const notes = {memo:"=1+1\n絵文字🙂",discountReason:"セット購入"};
  await mutateCartDraft(current => ({...current, cart:[{p:product,q:2}], discount:"10", notes}));
  const id=usePOS.getState().id;
  await holdActiveCart();
  expect(usePOS.getState().notes).toBeUndefined();
  await initializeCartDrafts();
  await resumeHeldCart(await previewHeldCart("held:"+id),"empty");
  expect(usePOS.getState().notes).toEqual(notes);
  await checkoutCartDraft({paid:300,method:"現金",cashPayment:true},
    (draft,payment,authorization)=>checkout(draft.checkoutId,draft.cart,Number(draft.discount),payment.paid,payment.method,payment.cashPayment,authorization,{notes:draft.notes}));
  expect(await db.sales.get(id)).toMatchObject({...notes,total:290,discount:10});
  expect(usePOS.getState().notes).toBeUndefined();
  await cancel(id);
  const sales=await db.sales.toArray(), items=await db.saleItems.toArray(), date=day(Date.now());
  expect(sales[0]).toMatchObject({...notes, total:290,void:true});
  expect(validate(await backup()).sales[0]).toMatchObject(notes);
  const detail=salesDocuments(sales,items,{start:date,end:date}).売上明細表;
  expect(detail.headings).not.toContain("会計メモ");
  const table=salesDetailCsvTable(detail,sales);
  expect(table.headings.slice(-3)).toEqual(["会計メモ","値引き理由","担当者"]);
  expect(table.rows.map(row=>row.slice(-3))).toEqual([[notes.memo,notes.discountReason,""],[notes.memo,notes.discountReason,""]]);
  expect(await reportCsv(table).text()).toContain("'=1+1");
});
it("不正な会計メモは会計前に拒否し、売上や在庫を変えない", async () => {
  const p={...blank(),name:"テスト商品",stock:2,price:100};await save(p);
  expect(()=>checkout("invalid",[{p,q:1}],0,100,"現金",true,undefined,{notes:{memo:"🙂".repeat(301)}})).toThrow();
  expect(await db.sales.count()).toBe(0);
  expect((await db.products.get(p.id))?.stock).toBe(2);
});

it("売上明細CSVの担当者は会計時の値を保持し、顧客向け帳票と他の集計を変えない", () => {
  const date=day(Date.now());
  const createdAt=Date.now();
  const sales=["変更前","変更後","=不正な式"].map((cashier,i)=>({id:"sale-"+i,createdAt,updatedAt:createdAt,total:100,paid:100,discount:0,method:"現金",void:false,cashier}));
  const items=sales.map(sale=>({id:sale.id+"-item",saleId:sale.id,productId:"P0000000000000001",name:"合成商品",createdAt,updatedAt:createdAt,price:100,taxRate:0 as const,quantity:1,net:100,tracked:false}));
  const documents=salesDocuments(sales,items,{start:date,end:date});
  expect(documents.売上明細表.headings).not.toContain("担当者");
  expect(documents.商品別売上表.headings).not.toContain("担当者");
  const table=salesDetailCsvTable(documents.売上明細表,sales);
  expect(table.headings.at(-1)).toBe("担当者");
  expect(table.rows.map(row=>row.at(-1))).toEqual(["変更前","変更後","=不正な式"]);
});
