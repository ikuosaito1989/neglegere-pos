import {detailMotionSeconds,releaseSpringEase} from "../lib/motion-timing";
import {backDirection,completedBackGesture,backReleaseVelocity,backDragVelocity,recordBackMotion,type BackMotionSample} from "../lib/back-gesture";
import "fake-indexeddb/auto";
import { defaults, printLayout, printPageCount, snapshotPrint, printPDF, type PrintSnapshot } from "../lib/print";
import { PDFDocument } from "pdf-lib";
import { isRateOneActive, rateOneStart, rateOneEnd } from "../lib/tax-rate";
import { invitationMessage, invitationCode, shareCancelled, invitationError } from "../lib/invite";
import { centered, ScanGate } from "../lib/scan";
import { salesDocuments } from "../lib/sales-documents";
import { it, expect, beforeEach, vi } from "vitest";
import { findProductName, isJapanJan, isJanBarcode, isRegistrationBarcode, registrationMasterKey, expandUpce } from "../lib/product-code";
import { lookupProductMaster, lookupMasterSource, productMasterSources } from "../lib/jan-product-master";
import { blank, db, lookup, lookupProductNumber, save, remove } from "../lib/db";
import { lookupScannedProductNumber, scanProductNumberDigits } from "../lib/scan-product-number";
import { amount, includedTax, cancel, cancelRefund, checkout, returnProducts, summarize } from "../lib/sales";
import { signatureData, signatureDimensions, signatureMessage, chooseSignatureTransport, readSignatureResult, signatureRejectCode, validateSignatureResult, type SignatureMessage } from "../lib/refund-signature";
import { refundLine } from "../lib/refunds";
import { backup, restore, validate } from "../lib/backup";
import { checkoutCartDraft, holdActiveCart, initializeCartDrafts, mutateCartDraft, previewHeldCart, resumeHeldCart, deleteHeldCart, useCartDrafts } from "../lib/cart-drafts";
import { usePOS } from "../lib/store";
import { csv, importRows, productRows, previewImport } from "../lib/csv";
import QR from "qrcode";
import { sortProducts } from "../lib/product-sort";
const p = {
  ...blank(),
  price: 150,
  name: '茶, "緑"',
  category: "飲料",
  stock: 3,
};
const lines = [{ p, q: 2 }];
const buy = () => checkout("a", lines, 10, 500, "現金");
beforeEach(async () => {
  await db.delete();
  await db.open();
  await save(p);
});
it("product CRUD and QR lookup", async () => {
  const current = (await lookup(p.id))!;
  await save({ ...current, name: "変更" }, true);
  expect((await lookup(p.id))?.name).toBe("変更");
  await remove(p.id);
  expect(await lookup(p.id)).toBeUndefined();
});
it("stale deletion cannot delete a product edited after confirmation; sales history stays intact", async () => {
  await buy();
  const before = (await lookup(p.id))!;
  await save({ ...before, name: "変更後" }, true);
  await expect(remove(p.id, before.updatedAt)).rejects.toThrow("商品が更新されました");
  const latest = (await lookup(p.id))!;
  expect(latest.name).toBe("変更後");
  await remove(p.id, latest.updatedAt);
  expect(await lookup(p.id)).toBeUndefined();
  expect((await db.products.get(p.id))?.deleted).toBeTruthy();
  expect(await db.sales.count()).toBe(1);
  expect((await db.saleItems.toArray())[0]?.name).toBe(p.name);
});
it("unique id, version 1 QR and duplicate rejection", async () => {
  expect(new Set(Array.from({ length: 10000 }, () => blank().id)).size).toBe(
    10000,
  );
  expect(QR.create(p.id).version).toBe(1);
  await expect(save(p)).rejects.toThrow();
});
it("totals, change and validation", () => {
  expect(amount(lines, 10, 500)).toEqual({
    total: 290,
    change: 210,
    gross: 300,
  });
  for (const d of [301, -1, 1.5]) expect(() => amount(lines, d, 500)).toThrow();
  expect(() => amount(lines, 0, 299)).toThrow();
});
it("duplicate submission, stock and cancellation", async () => {
  const results = await Promise.allSettled([buy(), buy()]);
  expect(results.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  expect((await lookup(p.id))?.stock).toBe(1);
  await cancel("a");
  await expect(cancel("a")).rejects.toThrow();
  expect((await lookup(p.id))?.stock).toBe(3);
  expect(
    summarize(await db.sales.toArray(), await db.saleItems.toArray(), "日別"),
  ).toEqual([]);
});
it("日別・月別集計は明細の取得順に関係なく新しい日付から表示する", async () => {
  await buy();
  const sale = (await db.sales.get("a"))!;
  const line = (await db.saleItems.toArray())[0];
  const dates = [new Date(2026, 11, 20, 12), new Date(2026, 10, 30, 12), new Date(2026, 11, 27, 12), new Date(2026, 11, 24, 12)];
  const sales = dates.map((date, i) => ({ ...sale, id: "date-" + i, createdAt: +date }));
  const items = sales.map((entry, i) => ({ ...line, id: "item-" + i, saleId: entry.id }));
  const daily = summarize(sales, items, "日別");
  expect(daily.map(row => row.label)).toEqual(["2026-12-27", "2026-12-24", "2026-12-20", "2026-11-30"]);
  expect(daily.map(row => row.value)).toEqual([290, 290, 290, 290]);
  expect(summarize(sales, items, "月別").map(row => [row.label, row.value])).toEqual([["2026-12", 870], ["2026-11", 290]]);
});
it("atomic rollback on second item shortage", async () => {
  await expect(
    checkout("bad", [...lines, ...lines], 0, 600, "現金"),
  ).rejects.toThrow();
  expect((await lookup(p.id))?.stock).toBe(3);
  expect(await db.sales.count()).toBe(0);
  expect(await db.saleItems.count()).toBe(0);
});
it("immutable sale snapshot, discount allocation and untracked stock", async () => {
  const other = { ...blank(), price: 101, name: "珈琲", stock: null };
  await save(other);
  await checkout("x", [...lines, { p: other, q: 1 }], 10, 500, "現金");
  await save(
    { ...(await lookup(p.id)!), name: "別の商品", price: 999 } as typeof p,
    true,
  );
  const items = await db.saleItems.toArray();
  expect(items.find((x) => x.productId === p.id)).toMatchObject({
    name: p.name,
    price: 150,
  });
  expect(summarize(await db.sales.toArray(), items, "月別")[0]).toMatchObject({
    count: 3,
    value: 391,
  });
  await cancel("x");
  expect((await lookup(other.id))?.stock).toBeNull();
});
it("CSV round trip, malformed batch rollback", async () => {
  await remove(p.id);
  await importRows(csv(productRows([p])));
  expect(await lookup(p.id)).toMatchObject({ name: p.name, price: p.price });
  await expect(importRows("商品名,価格\n芋,30\n茶,-1")).rejects.toThrow();
  expect(await db.products.count()).toBe(1);
});
it("backups never expose account-bound pending save records and restore never clears them", async()=>{
  await db.pendingProductSaves.put({id:p.id,store:"synthetic",tokenHash:"synthetic-hash",role:"owner",item:p,edit:false,createdAt:1});
  await db.pendingSettingsSaves.put({id:"payment:PayPay",store:"synthetic",tokenHash:"synthetic-hash",role:"owner",operationId:"synthetic-op",createdAt:1,kind:"payment",initial:null,value:null});
  const file=await backup();
  expect(file).not.toContain("pendingProductSaves");expect(file).not.toContain("pendingSettingsSaves");expect(file).not.toContain("synthetic-hash");
  expect(await restore(file,()=>true)).toBe(true);
  expect(await db.pendingProductSaves.count()).toBe(1);expect(await db.pendingSettingsSaves.count()).toBe(1);
});
it("backup validation, consent, photos and atomic restore", async () => {
  await save((await lookup(p.id))!, true, "data:image/jpeg;base64,/9j/");
  await buy();
  const text = await backup();
  await remove(p.id);
  await expect(
    restore(JSON.stringify({...JSON.parse(text),version:999}), () => true),
  ).rejects.toThrow();
  expect(await restore(text, () => false)).toBe(false);
  expect(await lookup(p.id)).toBeUndefined();
  await restore(text, () => true);
  expect(await backup()).toEqual(text);
});
it("selects only one centered target, regardless of decode order", () => {
  const hit = (text: string, x: number) => {
    const point = { x, y: 50 };
    return {
      text,
      position: {
        topLeft: point,
        topRight: point,
        bottomRight: point,
        bottomLeft: point,
      },
    };
  };
  expect(centered([hit("A", 16), hit("B", 50), hit("C", 84)], 100, 100)).toBe(
    "B",
  );
  expect(centered([hit("A", 16), hit("C", 84)], 100, 100)).toBeUndefined();
  expect(centered([hit("A", 40), hit("B", 60)], 100, 100)).toBeNull();
});
it("accepts the first frame and waits for an empty center only for repeats", () => {
  const gate = new ScanGate();
  const results: string[] = [];
  let t = 0;
  function feed(id: string | null | undefined, n: number) {
    for (let i = 0; i < n; i++) {
      const added = gate.sample(id, t);
      if (added) results.push(added);
      t += 80;
    }
  }
  feed("A", 1);
  expect(results).toEqual(["A"]);
  feed("A", 5);

  feed("A", 10);
  feed(null, 15);
  feed("A", 10);
  feed(undefined, 5);
  t += 2000;
  feed(undefined, 4);
  feed("A", 10);
  expect(results).toEqual(["A"]);
  feed(undefined, 11);
  feed("A", 10);
  feed("B", 1);
  feed("B", 10);
  expect(results).toEqual(["A", "A", "B"]);
});

it("reports sales at checkout date and returns at cancellation date", async () => {
  const { salesDocuments, reportCsv } = await import("../lib/sales-documents");
  const { day } = await import("../lib/sales");
  await buy();
  await cancel("a");
  const sales = await db.sales.toArray();
  const items = await db.saleItems.toArray();
  sales[0].createdAt = +new Date(2026, 11, 31, 23, 58);
  sales[0].updatedAt = +new Date(2027, 0, 1, 0, 2);
  const original = day(sales[0].createdAt);
  const returned = day(sales[0].updatedAt);
  const salesReport = salesDocuments(sales, items, {
    start: original,
    end: original,
  });
  expect(salesReport.売上報告書.rows).toContainEqual(["売上合計", 290]);
  expect(salesReport.商品別売上表.rows).toEqual([
    [p.id, p.name, 150, 2, 10, 290, p.taxRate],
  ]);
  const refundReport = salesDocuments(sales, items, {
    start: returned,
    end: returned,
  });
  expect(refundReport.売上報告書.rows).toContainEqual(["返品金額", 290]);
  expect(refundReport.売上報告書.rows).toContainEqual(["売上合計", -290]);
  expect(refundReport.売上明細表.rows[0].slice(4)).toEqual([
    150,
    -2,
    -10,
    -290,
    p.taxRate,
    "現金",
    "返品",
    "",
  ]);
  const bytes = new Uint8Array(
    await reportCsv(refundReport.売上明細表).arrayBuffer(),
  );
  expect([...bytes.slice(0, 3)]).toEqual([239, 187, 191]);
  expect(new TextDecoder().decode(bytes)).toContain("取引番号");
});

it("rejects equivalent active names in saves and CSV imports", async () => {
  const original = await db.products.get(p.id);
  expect(original).toBeDefined();
  await save(original!, true);
  await expect(
    save({ ...blank(), name: "  " + p.name, price: 10 }),
  ).rejects.toThrow("同じ名前");
  await expect(importRows(csv([{ 商品名: p.name, 価格: 10 }]))).rejects.toThrow(
    "同じ名前",
  );
  await remove(p.id);
  await save({ ...blank(), name: p.name, price: 10 });
});

it("cancel restores stock without exposing an archived duplicate name", async () => {
  await buy();
  await remove(p.id);
  const replacement = { ...blank(), name: p.name, price: 10 };
  await save(replacement);
  await cancel("a");
  expect(await db.products.get(p.id)).toMatchObject({
    stock: 3,
    deleted: true,
  });
  expect(await db.products.get(replacement.id)).toMatchObject({ stock: 1 });
});

it("round trips payment QR settings and accepts old backups", async () => {
  const details = {
    id: "PayPay",
    name: "店舗PayPay",
    src: "data:image/jpeg;base64,/9j/",
    createdAt: 1,
    updatedAt: 2,
  };
  await db.paymentQrs.put(details);
  const data = await backup();
  await db.paymentQrs.clear();
  await restore(data, () => true);
  expect(await db.paymentQrs.get("PayPay")).toEqual(details);
  const old = JSON.parse(data);
  delete old.paymentQrs;
  old.products[0].jan = "4901234567894";
  await restore(JSON.stringify(old), () => true);
  expect(await db.paymentQrs.count()).toBe(0);
  expect(await db.products.get(p.id)).not.toHaveProperty("jan");
  expect(await lookup("4901234567894")).toBeUndefined();
});

it("税率を販売時点で保存しバックアップで維持する", async () => {
  const taxed = {...(await db.products.get(p.id))!, taxRate: 10 as const, price:110};
  await save(taxed, true);
  await checkout("tax",[{p:taxed,q:1}],0,110,"現金");
  await save({...(await db.products.get(p.id))!,taxRate:8}, true);
  expect((await db.saleItems.toArray())[0].taxRate).toBe(10);
  const data=await backup();
  await restore(data,()=>true);
  expect((await db.saleItems.toArray())[0].taxRate).toBe(10);
});

it("招待文は複数店舗とコードを本文に載せ、URLは共通にする", () => {
  const text = invitationMessage(["本店", "支店"], "ABCD1234");
  expect(text).toContain("本店、支店");
  expect(text).toContain("招待コード：ABCD1234");
  expect(text).toContain("30分（1回限り）");
  expect(text.match(/https?:\/\/\S+/g)).toEqual(["https://pos.neglegere.com/"]);
});

it("招待コードだけを許可し、他サイト・商品・決済QRは解析結果から使わない",()=>{
  expect(invitationCode(" abcd1234 ")).toBe("ABCD1234");
  expect(invitationCode("https://pos.neglegere.com/#invite=abcd1234")).toBe("ABCD1234");
  expect(invitationCode("https://pos.neglegere.com/invite/#invite=ABCD1234")).toBe("ABCD1234");
  for(const value of ["https://example.invalid/#invite=ABCD1234","https://pos.neglegere.com.evil.invalid/#invite=ABCD1234","https://pos.neglegere.com/?q=ABCD1234#invite=ABCD1234","https://pos.neglegere.com/other#invite=ABCD1234","P0000000000000001","4901234567890","ABCD123","https://pay.example/ABCD1234"])
    expect(invitationCode(value)).toBeUndefined();
});
it("共有シートの明示キャンセルだけを中止扱いし、招待エラーに入力値を反映しない",()=>{
  expect(shareCancelled(new DOMException("closed","AbortError"))).toBe(true);
  expect(shareCancelled(new Error("Abort due to cancellation of share."))).toBe(true);
  expect(shareCancelled(new DOMException("Permission denied","NotAllowedError"))).toBe(false);
  expect(shareCancelled(new Error("Abort due to failed request"))).toBe(false);
  expect(invitationError(new Error("招待が無効です。再発行を依頼してください"))).toContain("期限切れ・使用済み・取消済み");
  expect(invitationError(new Error("secret ABCD1234"),true)).not.toContain("ABCD1234");
});

it("partial returns preserve the sale and allocate rounding across repeated refunds", async () => {
  await checkout("a", lines, 11, 500, "現金");
  const [item] = await db.saleItems.toArray();
  const first = {
    id: "first",
    createdAt: Date.now(),
    lines: [refundLine(item, 0, 1)],
    restock: true,
  };
  expect(first.lines[0].net).toBe(144);
  await Promise.all([returnProducts("a", first), returnProducts("a", first)]);
  expect((await lookup(p.id))?.stock).toBe(2);
  await expect(cancel("a")).rejects.toThrow();
  await expect(returnProducts("a", { ...first, id: "stale" })).rejects.toThrow();
  const second = { ...first, id: "second", lines: [refundLine(item, 1, 1)], restock: false };
  await returnProducts("a", second);
  await expect(returnProducts("a", { ...second, id: "extra" })).rejects.toThrow();
  expect((await lookup(p.id))?.stock).toBe(2);
  expect(await db.saleItems.toArray()).toEqual([item]);
  const data = validate(await backup());
  expect(data.sales[0]).toMatchObject({
    total: 289,
    void: false,
    refunds: [expect.objectContaining({ lines: first.lines }), expect.objectContaining({ lines: second.lines })],
  });
  expect(summarize(data.sales, data.saleItems, "商品別")[0]).toMatchObject({ count: 0, value: 0 });
  await restore(JSON.stringify(data), () => true);
  expect((await db.sales.get("a"))?.refunds).toHaveLength(2);
});

it("counts a backdated refund on the selected return date and keeps its operation time", async () => {
  await buy();
  await db.sales.update("a", { createdAt: Date.UTC(2020, 0, 1) });
  const [item] = await db.saleItems.toArray();
  const refund = {
    id: "backdated",
    createdAt: 0,
    returnDate: "2020-01-02",
    restock: true,
    lines: [refundLine(item, 0, 1)],
  };
  await expect(
    returnProducts("a", { ...refund, returnDate: "2019-12-31" }),
  ).rejects.toThrow();
  await expect(
    returnProducts("a", { ...refund, returnDate: "2999-01-01" }),
  ).rejects.toThrow();
  await returnProducts("a", refund);
  const data = validate(await backup());
  expect(data.sales[0].refunds?.[0]).toMatchObject({
    returnDate: "2020-01-02",
  });
  expect(data.sales[0].refunds![0].createdAt).toBeGreaterThan(
    Date.UTC(2020, 0, 2),
  );
  expect(summarize(data.sales, data.saleItems, "日別")).toContainEqual({
    label: "2020-01-02",
    count: -1,
    value: -145,
  });
  const report = salesDocuments(data.sales, data.saleItems, {
    start: "2020-01-02",
    end: "2020-01-02",
  });
  expect(report.売上報告書.rows).toContainEqual(["返品金額", 145]);
  expect(report.売上明細表.rows[0][1]).toBe("2020/01/02");
});

it("reverses one refund once and keeps rounding correct on a new return", async () => {
  await checkout("a", lines, 11, 500, "現金");
  const [item] = await db.saleItems.toArray();
  const first = { id: "first", createdAt: 0, restock: true, lines: [refundLine(item, 0, 1)] };
  await returnProducts("a", first);
  await returnProducts("a", { ...first, id: "second", restock: false, lines: [refundLine(item, 1, 1)] });
  await cancelRefund("a", "first");
  await cancelRefund("a", "first");
  expect((await lookup(p.id))?.stock).toBe(1);
  expect(summarize(await db.sales.toArray(), [item], "商品別")[0]).toMatchObject({ count: 1, value: 144 });
  await returnProducts("a", { ...first, id: "third" });
  const restored = validate(await backup());
  expect(restored.sales[0].refunds?.[0].cancelledAt).toBeGreaterThan(0);
  expect(summarize(restored.sales, [item], "商品別")[0].value).toBe(0);
  await cancelRefund("a", "second");
  await cancelRefund("a", "third");
  expect((await lookup(p.id))?.stock).toBe(1);
  await cancel("a");
  expect(validate(await backup()).sales[0].void).toBe(true);
});

it("cash closing reconciles cash only, rejects stale close and preserves signed history through restart", async () => {
  const { changeCash } = await import("../lib/cash");
  const { reconcile } = await import("../lib/cash-model");
  const { openShopDatabase } = await import("../lib/db");
  const open = { kind: "open" as const, id: "shift1", opening: 5000 };
  await changeCash(open, "担当者");
  await expect(changeCash({ ...open, id: "duplicate" }, "別担当")).rejects.toThrow();
  await buy();
  await checkout("qr", [{ p: (await lookup(p.id))!, q: 1 }], 0, 150, "現金", false);
  const movement = { kind: "movement" as const, id: "in", sessionId: "shift1", direction: "deposit" as const, amount: 1000, note: "補充" };
  await changeCash(movement, "担当者");
  await changeCash(movement, "担当者");
  await changeCash({ ...movement, id: "out", direction: "withdrawal", amount: 200 }, "担当者");
  const read = async () => reconcile((await db.cashSessions.get("shift1"))!, await db.cashMovements.toArray(), await db.sales.toArray());
  const expected = await read();
  expect(expected).toEqual({ sales: 290, returns: 0, returnCancellations: 0, deposits: 1000, withdrawals: 200, expected: 6090 });
  const line = (await db.saleItems.where("saleId").equals("a").toArray())[0];
  await returnProducts("a", { id: "r", createdAt: Date.now(), restock: true, lines: [refundLine(line, 0, 1)] });
  await expect(changeCash({ kind: "close", sessionId: "shift1", actual: 5940, expected }, "担当者")).rejects.toThrow();
  const final = await read();
  expect(final.expected).toBe(5945);
  const close = { kind: "close" as const, sessionId: "shift1", actual: 5940, expected: final };
  await changeCash(close, "担当者");
  await changeCash(close, "担当者"); // retry, not a duplicate
  await expect(changeCash({ ...close, actual: 6000 }, "担当者")).rejects.toThrow();
  expect((await db.cashSessions.get("shift1"))?.close?.difference).toBe(-5);
  db.close();
  await db.open();
  expect(await read()).toEqual(final);
  await changeCash({ kind: "open", id: "shift2", opening: 5940 }, "担当者");
  await cancelRefund("a", "r");
  expect(reconcile((await db.cashSessions.get("shift2"))!, await db.cashMovements.toArray(), await db.sales.toArray()).expected).toBe(6085);
  expect(await read()).toEqual(final);
  const other = openShopDatabase("test-cash-other");
  expect(await other.cashSessions.count()).toBe(0);
  await other.delete();
  const saved = await backup();
  await restore(saved, () => true);
  expect(JSON.parse(await backup())).toEqual(JSON.parse(saved));
});

it("restores legacy cash-less backup and opens the new Dexie stores", async () => {
  const saved = JSON.parse(await backup());
  saved.version = 1;
  delete saved.cashSessions;
  delete saved.cashMovements;
  expect(await restore(JSON.stringify(saved), () => true)).toBe(true);
  expect(await db.cashSessions.count()).toBe(0);
  expect(await db.cashMovements.count()).toBe(0);
});

it("keeps internal QR identity and offline external barcode lookup, with unique active codes", async () => {
  const code = "4902102072618";
  const current = (await lookup(p.id))!;
  await save({ ...current, scanCode: code }, true);
  expect((await lookup(code))?.id).toBe(p.id);
  expect((await lookup(p.id))?.scanCode).toBe(code);
  await expect(save({ ...blank(), name: "別の商品", scanCode: code })).rejects.toThrow("同じ商品コード");
  const saved = await backup();
  expect(validate(saved).products[0].scanCode).toBe(code);
  await importRows(csv(productRows([await lookup(p.id) as typeof current])));
  expect((await lookup(code))?.id).toBe(p.id);
  await remove(p.id);
  expect(await lookup(code)).toBeUndefined();
  const next = { ...blank(), name: "再登録", scanCode: code };
  await save(next);
  expect((await lookup(code))?.id).toBe(next.id);
  await restore(saved, () => true);
  expect((await lookup(code))?.id).toBe(p.id);
});
it("uses the external master only for valid JAN barcode formats, not QR and ISBN", () => {
  expect(isJapanJan("4902102072618")).toBe(true);
  expect(isJapanJan("4902102072619")).toBe(false);
  expect(isJapanJan("9784761274207")).toBe(false);
  expect(isJanBarcode({ code: "4902102072618", format: "QRCode" })).toBe(false);
  expect(isJanBarcode({ code: "4902102072618", format: "EAN13" })).toBe(true);
});

it("registration accepts validated EAN/UPC and protects restricted codes", () => {
  expect(isRegistrationBarcode({ code: "4902102072618", format: "EAN13" })).toBe(true);
  expect(isRegistrationBarcode({ code: "45123450", format: "EAN8" })).toBe(true);
  expect(isRegistrationBarcode({ code: "4902102072619", format: "EAN13" })).toBe(false);
  expect(isRegistrationBarcode({ code: "0011152174754", format: "EAN13" })).toBe(true);
  expect(isRegistrationBarcode({ code: "4902102072618", format: "QRCode" })).toBe(false);
  expect(isRegistrationBarcode({ code: "4902102072618", format: "EAN8" })).toBe(false);
  expect(isRegistrationBarcode({ code: "https://www.elleair.jp/", format: "QRCode" })).toBe(false);
  expect(isRegistrationBarcode({ code: "2910082603601", format: "EAN13" })).toBe(true);
  expect(registrationMasterKey({ code: "2910082603601", format: "EAN13" })).toBeNull();
  expect(registrationMasterKey({ code: "21123450", format: "EAN8" })).toBeNull();
  expect(registrationMasterKey({ code: "4006381333931", format: "EAN13" })).toBe("4006381333931");
  expect(registrationMasterKey({ code: "0011152174754", format: "EAN13" })).toBe("0011152174754");
  expect(isRegistrationBarcode({ code: "036000291452", format: "UPCA" })).toBe(true);
  expect(registrationMasterKey({ code: "036000291452", format: "UPCA" })).toBe("036000291452");
  expect(expandUpce("01234558")).toBe("012345000058");
  expect(isRegistrationBarcode({ code: "01234559", format: "UPCE" })).toBe(false);
  expect(isRegistrationBarcode({ code: "01234558", format: "UPCE" })).toBe(true);
  expect(registrationMasterKey({ code: "01234558", format: "UPCE" })).toBe("012345000058");
  expect(isRegistrationBarcode({ code: "0012345000058", format: "UPCE" })).toBe(true);
  expect(registrationMasterKey({ code: "0012345000058", format: "UPCE" })).toBe("0012345000058");
  expect(isRegistrationBarcode({ code: "4902102072618", format: "UPCE" })).toBe(false);
  expect(registrationMasterKey({ code: "0201234567899", format: "EAN13" })).toBeNull();
  expect(registrationMasterKey({ code: "0401234567893", format: "EAN13" })).toBeNull();
  expect(registrationMasterKey({ code: "0001234567895", format: "EAN13" })).toBeNull();
  expect(isRegistrationBarcode({ code: "9784761274207", format: "EAN13" })).toBe(true);
  expect(registrationMasterKey({ code: "9784761274207", format: "EAN13" })).toBeNull();
});

it("stages share checkout and local stock together, persists after reopen, deduplicates and rolls back only strict rejection", async () => {
  const { stageCheckout, rejectCheckout, capturedTime } = await import("../lib/shared-offline");
  const current = (await lookup(p.id))!;
  const cache = {
    id: "catalog" as const,
    shop: { id: "shared-test", name: "テスト", role: "owner" as const },
    tokenHash: "session",
    receivedAt: Date.now(),
    grant: { actor: "actor", issuedAt: Date.now(), expiresAt: Date.now() + 60000, proofs: { [p.id]: "proof" } },
  };
  const payload = {
    id: crypto.randomUUID(), method: "現金", cashPayment: true, paid: 150, discount: 0,
    lines: [{ id: p.id, price: current.price, taxRate: current.taxRate, quantity: 1 }],
  };
  const first = await stageCheckout(db, cache, payload, true);
  expect(first.created).toBe(true);
  expect((await lookup(p.id))?.stock).toBe(2);
  db.close();
  await db.open();
  expect(await db.pendingSales.get(payload.id)).toMatchObject({
    payload,
    offline: { lines: [{ id: p.id, name: p.name, tracked: true, proof: "proof" }] },
  });
  expect((await stageCheckout(db, cache, payload, true)).created).toBe(false);
  expect((await lookup(p.id))?.stock).toBe(2);
  await rejectCheckout(db, first.entry);
  expect(await db.pendingSales.count()).toBe(1); // never discard deferred sale
  const second = await stageCheckout(db, cache, { ...payload, id: crypto.randomUUID() }, false);
  expect((await lookup(p.id))?.stock).toBe(1);
  await rejectCheckout(db, second.entry);
  expect(await db.pendingSales.count()).toBe(1);
  expect((await lookup(p.id))?.stock).toBe(2);
  expect(() => capturedTime(cache, cache.receivedAt + 120000)).toThrow();
  expect(await backup()).not.toContain('"pendingSales"');
  expect(await backup()).not.toContain('"sharedSync"');
  // A delta reuses the grant window; a new receivedAt must not reset expiry.
  const renewedReference = {
    ...cache, serverTime: cache.grant.issuedAt + 59000, receivedAt: Date.now(),
  };
  expect(capturedTime(renewedReference, renewedReference.receivedAt + 500)).toBe(cache.grant.issuedAt + 59500);
  expect(() => capturedTime(renewedReference, renewedReference.receivedAt + 2000)).toThrow();
});


it("validates and bulk imports 10,000 local CSV rows atomically without changing sale history", async () => {
  await buy();
  const existing = (await lookup(p.id))!;
  const rows = [
    { ...productRows([existing])[0], 商品名: "変更済み", 価格: 250 },
    ...Array.from({ length: 9999 }, (_, number) => ({
      商品名: "一括商品" + number, 価格: 100, 在庫: 1, カテゴリー: "一括",
      ID: "", 読取コード: String(4900000000000 + number), 税率: 10,
    })),
  ];
  const data = csv(rows);
  expect(await previewImport(data)).toMatchObject({ rows: 10000, inserted: 9999, updated: 1 });
  expect(await db.products.count()).toBe(1);
  expect(await importRows(data)).toMatchObject({ rows: 10000, inserted: 9999, updated: 1 });
  expect(await db.products.count()).toBe(10000);
  expect(await db.categories.where("name").equals("一括").count()).toBe(1);
  expect((await lookup(p.id))?.price).toBe(250);
  expect((await db.saleItems.toArray())[0]).toMatchObject({ name: p.name, price: p.price });
  await expect(importRows("商品名,価格\n新商品,20\n一括商品9998,20")).rejects.toThrow("同じ名前の商品が登録済みです");
  expect(await db.products.count()).toBe(10000);
  expect(await backup()).not.toContain('"sharedImports"');
}, 30000);

it("sorts product dates, Japanese numeric names and displayed prices with deterministic ID ties", () => {
  const samples = [
    { ...blank(), id: "P0000000000000003", name: "かき", createdAt: 10, updatedAt: 20, price: 100, taxRate: 0 as const },
    { ...blank(), id: "P0000000000000002", name: "アメ10", createdAt: 5, updatedAt: 30, price: 90, taxRate: 10 as const },
    { ...blank(), id: "P0000000000000001", name: "あめ2", createdAt: 10, updatedAt: 20, price: 100, taxRate: 8 as const },
  ];
  const ids = (order: import("../lib/product-sort").ProductSort) => sortProducts(samples, order).map((p) => p.id.slice(-1));
  expect(ids("updated-new")).toEqual(["2", "1", "3"]);
  expect(ids("updated-old")).toEqual(["1", "3", "2"]);
  expect(ids("created-new")).toEqual(["1", "3", "2"]);
  expect(ids("created-old")).toEqual(["2", "1", "3"]);
  expect(ids("name-asc")).toEqual(["1", "2", "3"]);
  expect(ids("name-desc")).toEqual(["3", "2", "1"]);
  expect(ids("price-asc")).toEqual(["2", "1", "3"]);
  expect(ids("price-desc")).toEqual(["1", "3", "2"]);
  expect(samples.map((p) => p.id.slice(-1))).toEqual(["3", "2", "1"]);
});


it("recognizes valid imported GTIN scans, still rejects an ISBN and QR", () => {
  expect(isJanBarcode({ code: "0011152174754", format: "EAN13" })).toBe(true);
  expect(isJanBarcode({ code: "9784761274207", format: "EAN13" })).toBe(false);
  expect(isJanBarcode({ code: "0011152174754", format: "QRCode" })).toBe(false);
});

it("all supplemental sources use their actual original key/name fields and exact padded aliases", async () => {
  const examples = [
    ["madb-game-jan", "4996802990518", { "schema:gtin": "4996802990518", "schema:name": ["こみっくパーティー", { "@value": "Komikku pati", "@language": "ja-latn" }] }, "こみっくパーティー"],
    ["madb-anime-jan", "4988023013718", { "schema:gtin": ["4988023013718"], "schema:name": ["美少女ソフト　オリジナル　カタログ　２"] }, "美少女ソフト　オリジナル　カタログ　２"],
    ["gamepres-jan", "4988601002493", { "schema:gtin13": "4988601002493", "schema:name": [{ "@value": "46 okunen monogatari", "@language": "ja-Latn" }, "46億年物語 The 進化論"] }, "46億年物語 The 進化論"],
    ["datakick-jan", "4901681661107", { gtin14: "04901681661107", name: "Mini/Pocket Mechanical Pencil, TS-3" }, "Mini/Pocket Mechanical Pencil, TS-3"],
    ["wikidata-jan", "4960759905901", { gtin: "04960759905901", labelEn: "Nikon ℤ 6Ⅱ", labelJa: "ニコン Z 6II" }, "ニコン Z 6II"],
    ["usda-branded-jan", "4978245331332", { gtin_upc: "4978245331332", fdc_id: "1121284", food: [{ fdc_id: "other", description: "wrong" }, { fdc_id: "1121284", description: "POCKIN FRUITS SOFT DRINK" }] }, "POCKIN FRUITS SOFT DRINK"],
    ["musicbrainz-release-jan", "4941135990247", { barcode: "4941135990247", name: "Scytale" }, "Scytale"],
  ] as const;
  for (const [source, code, row, name] of examples) {
    const get = vi.fn(async () => Response.json([row]));
    expect(await lookupMasterSource(source, code, new AbortController().signal, get)).toMatchObject({ source, name });
    expect(get).toHaveBeenCalledWith("https://opendata.neglegere.com/v1/" + source + "/by-key/" + code, expect.objectContaining({ credentials: "omit" }));
  }
  const byJan = vi.fn(async (input: RequestInfo | URL) => String(input).includes("/by-jan/")
    ? Response.json([{ barcode: "04522197152585", name: "Exact alternate" }])
    : Response.json([{ barcode: "4522197152585", name: "" }]));
  expect(await lookupMasterSource("musicbrainz-release-jan", "4522197152585", new AbortController().signal, byJan)).toMatchObject({ name: "Exact alternate" });
  expect(byJan).toHaveBeenCalledTimes(2);
});

it("starts all eight static lookups in parallel, preserves priority, and ignores mismatched or blank rows", async () => {
  const code = "4902102072618";
  const started: string[] = [];
  let finishOpenFacts!: (response: Response) => void;
  const get = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    started.push(url.split("/v1/")[1].split("/")[0]);
    if (url.includes("open-facts-jan")) return new Promise<Response>(resolve => { finishOpenFacts = resolve; });
    if (url.includes("madb-game-jan")) return Response.json([{ "schema:gtin": "4996802990518", "schema:name": "wrong" }]);
    if (url.includes("madb-anime-jan")) return Response.json([{ "schema:gtin": code, "schema:name": "" }]);
    if (url.includes("gamepres-jan")) return Response.json([{ "schema:gtin13": code, "schema:name": "候補ゲーム" }]);
    return new Response(null, { status: 404 });
  });
  const pending = lookupProductMaster(code, get);
  expect(started.slice(0, 8)).toEqual([...productMasterSources]);
  finishOpenFacts(Response.json([{ code, product_name: "優先商品" }]));
  expect(await pending).toMatchObject({ source: "open-facts-jan", name: "優先商品" });

  const missingFirst = vi.fn(async (input: RequestInfo | URL) => String(input).includes("open-facts-jan")
    ? new Response(null, { status: 404 }) : get(input));
  expect(await lookupProductMaster(code, missingFirst)).toMatchObject({ source: "gamepres-jan", name: "候補ゲーム" });
});

it("cancels slower lookups once the higher-priority source resolves and bounds timeouts", async () => {
  const code = "4902102072618";
  const aborted: string[] = [];
  const get = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("open-facts-jan")) return Response.json([{ code, product_name: "コカ・コーラ" }]);
    return new Promise<Response>((resolve) => {
      init?.signal?.addEventListener("abort", () => { aborted.push(url); resolve(new Response(null, { status: 408 })); });
    });
  });
  expect(await lookupProductMaster(code, get)).toMatchObject({ name: "コカ・コーラ" });
  expect(aborted).toHaveLength(7);
  const slow = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>(resolve =>
    init?.signal?.addEventListener("abort", () => resolve(new Response(null, { status: 408 }))),
  ));
  expect(await lookupProductMaster(code, slow, 10)).toBeNull();
});

it("one authenticated translation request for simultaneous candidates, never for Japanese, empty, or offline", async () => {
  const code = "4902102072618";
  vi.stubGlobal("navigator", { onLine: true });
  vi.stubGlobal("localStorage", { getItem: (key: string) => key === "pos.session" ? "session" : null });
  let mode = "english";
  let requests = 0;
  const get = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === "https://neglegere.com/api/pos") {
      requests++;
      const body = JSON.parse(String(init?.body));
      expect(body.action).toBe("productName");
      expect(body.payload).toEqual({ code, source: "datakick-jan" });
      return Response.json({ code, source: "datakick-jan", productName: "日本語候補" });
    }
    if (mode !== "missing" && url.includes("datakick-jan")) return Response.json([{ gtin14: "04902102072618", name: mode === "english" ? "Foreign title" : "日本の商品" }]);
    if (mode !== "missing" && url.includes("musicbrainz-release-jan")) return Response.json([{ barcode: code, name: "Other match" }]);
    return new Response(null, { status: 404 });
  });
  vi.stubGlobal("fetch", get);
  try {
    expect(await findProductName(code)).toMatchObject({ source: "datakick-jan", name: "日本語候補" });
    expect(requests).toBe(1);
    mode = "japanese";
    expect(await findProductName(code)).toMatchObject({ name: "日本の商品" });
    expect(requests).toBe(1);
    mode = "missing";
    expect(await findProductName(code)).toBeNull();
    expect(requests).toBe(1);
    const before = get.mock.calls.length;
    vi.stubGlobal("navigator", { onLine: false });
    expect(await findProductName(code)).toBeNull();
    expect(get.mock.calls.length).toBe(before);
  } finally { vi.unstubAllGlobals(); }
});


it("1% tax JST boundaries: exact start and end, historical data is independent", () => {
  expect(new Date(rateOneStart).toISOString()).toBe("2027-03-31T15:00:00.000Z");
  expect(new Date(rateOneEnd).toISOString()).toBe("2029-03-31T15:00:00.000Z");
  expect([rateOneStart - 1, rateOneStart, rateOneEnd - 1, rateOneEnd].map(isRateOneActive)).toEqual([false,true,true,false]);
  expect([0, 1, 8, 10].map((rate) => includedTax(1100, rate))).toEqual([0,10,81,100]);
  expect(includedTax(100, 1)).toBe(0);
  expect(includedTax(101, 1)).toBe(1);
});

it("1% manual product and CSV date gates, historical backup, checkout and refund after expiry", async () => {
  const clock = vi.spyOn(Date, "now").mockReturnValue(rateOneStart - 1);
  try {
    const one = { ...blank(), taxRate: 1 as const, price: 101, name: "飲食料品", stock: 5 };
    const rows = csv([{ 商品名:"試験CSV", 価格:100, 税率:0 }, { 商品名:"飲料CSV", 価格:101, 税率:1 }]);
    await expect(save(one)).rejects.toThrow("1％の税率は");
    await expect(importRows(rows)).rejects.toThrow("1％の税率は");
    expect(await db.products.count()).toBe(1);
    clock.mockReturnValue(rateOneStart);
    await save(one);
    await importRows(rows);
    expect(await db.products.count()).toBe(4);
    const zero = {...blank(), taxRate: 0 as const, price: 100, name: "非課税"};
    const eight = {...blank(), taxRate: 8 as const, price:108, name:"新聞"};
    await save(zero); await save(eight);
    await checkout("mix", [{p:one,q:2},{p:zero,q:1},{p:eight,q:1},{p,q:1}], 5, 600, "現金");
    const sale = (await db.sales.get("mix"))!;
    const items = await db.saleItems.toArray();
    expect(sale.createdAt).toBe(rateOneStart);
    expect(items.map((item) => item.taxRate).sort((a,b) => a-b)).toEqual([0,1,8,10]);
    expect(items.reduce((sum,item) => sum + item.net, 0)).toBe(555);
    const historical = items.find((item) => item.taxRate === 1)!;
    const saved = await backup();
    clock.mockReturnValue(rateOneEnd);
    await restore(saved, () => true);
    expect((await db.saleItems.get(historical.id))?.taxRate).toBe(1);
    await expect(checkout("expired", [{p:one,q:1}],0,101,"現金")).rejects.toThrow("1％の税率は");
    expect(await db.sales.count()).toBe(1);
    const current = (await db.products.get(one.id))!;
    await expect(save({...current, name:"変更"}, true)).rejects.toThrow("1％の税率は");
    await expect(importRows("商品名,価格,税率\n期間外CSV,101,1")).rejects.toThrow("1％の税率は");
    await returnProducts("mix", {id:"late-return",createdAt:rateOneEnd,restock:true,lines:[refundLine(historical,0,1)]});
    await cancelRefund("mix","late-return");
    await cancel("mix");
    expect((await db.sales.get("mix"))?.void).toBe(true);
    expect((await db.saleItems.get(historical.id))?.taxRate).toBe(1);
    await save({...current,updatedAt:(await db.products.get(one.id))!.updatedAt,taxRate:8}, true);
    const csvProduct = (await db.products.toArray()).find((item) => item.name === "飲料CSV")!;
    await remove(csvProduct.id);
    expect((await db.products.get(csvProduct.id))?.deleted).toBe(true);
  } finally { clock.mockRestore(); }
});

it("shared 1% sale uses trusted captured time; no new expired checkout but old outbox deduplicates", async () => {
  const { stageCheckout, checkoutReplayPayload } = await import("../lib/shared-offline");
  const clock = vi.spyOn(Date,"now").mockReturnValue(rateOneStart);
  try {
    const one = {...blank(),taxRate:1 as const,name:"共有飲料",price:101,stock:5};
    await save(one);
    const cache = {
      id:"catalog" as const, shop:{id:"tax-shop",name:"共有",role:"owner" as const},
      tokenHash:"session",receivedAt:rateOneStart,serverTime:rateOneStart-1,
      grant:{actor:"actor",issuedAt:rateOneStart-1000,expiresAt:rateOneStart+60000,proofs:{[one.id]:"proof"}},
    };
    const payload = {
      id:"one",method:"現金",cashPayment:true,paid:101,discount:0,
      lines:[{id:one.id,price:101,taxRate:1,quantity:1}],
    };
    await expect(stageCheckout(db,cache,payload,true)).rejects.toThrow("1％の税率は");
    expect(await db.pendingSales.count()).toBe(0);
    expect((await db.products.get(one.id))?.stock).toBe(5);
    const entry = await stageCheckout(db,{...cache,serverTime:rateOneStart},payload,true);
    expect(entry.entry.offline.capturedAt).toBe(rateOneStart);
    clock.mockReturnValue(rateOneEnd);
    const replay = await stageCheckout(db,cache,{...payload,taxRateOne:true},true);
    expect(replay.created).toBe(false);
    expect(replay.entry.payload).toEqual(payload);
    expect(checkoutReplayPayload(replay.entry)).toEqual({...payload,taxRateOne:true,offline:entry.entry.offline});
    expect((await db.pendingSales.get(payload.id))?.payload).toEqual(payload);
    expect((await db.products.get(one.id))?.stock).toBe(4);
    const endCache = {...cache,receivedAt:rateOneEnd,serverTime:rateOneEnd,
      grant:{...cache.grant,issuedAt:rateOneEnd-100,expiresAt:rateOneEnd+100}};
    await expect(stageCheckout(db,endCache,{...payload,id:"expired",taxRateOne:true},true)).rejects.toThrow("1％の税率は");
    expect(await db.pendingSales.count()).toBe(1);
  } finally { clock.mockRestore(); }
});

it("same product and price but different historical tax rate have separate report rows", async () => {
  const {day} = await import("../lib/sales");
  const {reportCsv} = await import("../lib/sales-documents");
  const clock=vi.spyOn(Date,"now").mockReturnValue(rateOneStart-1);
  try {
    const oneProduct={...(await db.products.get(p.id))!,taxRate:8 as const,price:101};
    await save(oneProduct,true);
    await checkout("eight",[{p:oneProduct,q:1}],0,101,"現金");
    clock.mockReturnValue(rateOneStart);
    const changed={...(await db.products.get(p.id))!,taxRate:1 as const};
    await save(changed,true);
    await checkout("one",[{p:changed,q:1}],0,101,"現金");
    const report=salesDocuments(await db.sales.toArray(),await db.saleItems.toArray(),{
      start:day(rateOneStart-1),end:day(rateOneStart)
    });
    expect(report.売上報告書.rows).toContainEqual(["売上合計",202]);
    expect(report.商品別売上表.rows).toEqual([[p.id,p.name,101,1,0,101,8],[p.id,p.name,101,1,0,101,1]]);
    expect(report.売上明細表.rows.map((row)=>row[8])).toEqual([8,1]);
    const contents=await reportCsv(report.商品別売上表).text();
    expect(contents).toContain("税率（％）");
    expect(contents.trim()).toMatch(/,101,1$/);
  } finally {clock.mockRestore();}
});

it("背景エディターはJPEGの圧縮ヘッダーで寸法を確認し巨大または破損画像を判別する", async () => {
  const { jpegDimensions, draftImageBlob, editorMessage, validateEditorImage, backgroundOutputLimit } = await import("../lib/background-editor");
  const sample = Uint8Array.from([0xff,0xd8,0xff,0xe0,0,4,0,0,0xff,0xc0,0,8,8,0x03,0xc0,0x02,0x80,1]);
  expect(jpegDimensions(sample)).toEqual({width:640,height:960});
  sample[13] = 0xff;
  expect(jpegDimensions(sample)?.height).toBeGreaterThan(960);
  expect(jpegDimensions(sample.slice(0, -2))).toBeUndefined();
  expect(jpegDimensions(Uint8Array.from([0x89,0x50,0x4e,0x47]))).toBeUndefined();
  expect(() => draftImageBlob("https://example.invalid/photo.jpg")).toThrow();
  expect(() => draftImageBlob("data:image/svg+xml;base64,AAAA")).toThrow();
  expect(draftImageBlob("data:image/jpeg;base64,/9j/").type).toBe("image/jpeg");
  await expect(validateEditorImage(new Blob([new Uint8Array(backgroundOutputLimit + 1)], {type:"image/jpeg"}))).rejects.toThrow("容量");
  await expect(validateEditorImage(new Blob([sample], {type:"image/png"}))).rejects.toThrow("形式");
  await expect(validateEditorImage(new Blob([sample], {type:"image/jpeg"}))).rejects.toThrow("サイズ");

  const source = {} as Window;
  const envelope = { type:"pos-background:ready", version:1, session:"test" };
  const event = {source,origin:"https://neglegere.com",data:envelope} as MessageEvent;
  expect(editorMessage(event,source,"test")).toEqual(envelope);
  expect(editorMessage(event,{} as Window,"test")).toBeUndefined();
  expect(editorMessage(event,source,"stale")).toBeUndefined();
  expect(editorMessage({...event,origin:"https://evil.invalid"} as MessageEvent,source,"test")).toBeUndefined();
});

it("limits labels to exactly 100 pages and catalogs to exactly 900 products", () => {
  for (const paper of ["A4", "A3", "L", "2L"] as const) {
    const o = { ...defaults, paper, kind: paper === "A3" ? "メニュー" : "シール" };
    const capacity = printLayout(o).capacity;
    expect(printPageCount(capacity * 100, o)).toBe(100);
    expect(() => printPageCount(capacity * 100 + 1, o)).toThrow("100ページ");
  }
  const catalog = { ...defaults, kind: "商品一覧" };
  expect(printPageCount(900, catalog)).toBe(100);
  expect(() => printPageCount(901, catalog)).toThrow("900商品");
});
it("square QR mini labels use an independent physical size and existing page/copy limits",async()=>{
  const {miniQrDimensions,miniQrKind}=await import("../lib/label");
  const o={...defaults, kind:miniQrKind, size:"小",long:80,short:20};
  expect(miniQrDimensions("中",99)).toEqual([30,30]);
  expect(printLayout(o)).toMatchObject({width:30,height:30,cols:6,rows:9,capacity:54});
  expect(printLayout({...o,miniSize:"小"})).toMatchObject({width:20,height:20,capacity:140});
  expect(printLayout({...o,miniSize:"大"})).toMatchObject({width:40,height:40,capacity:35});
  expect(printLayout({...o,miniSize:"カスタム",miniEdge:32.5})).toMatchObject({width:32.5,height:32.5,capacity:48});
  expect(()=>printLayout({...o,miniSize:"カスタム",miniEdge:19.9})).toThrow("20mm以上");
  expect(()=>printLayout({...o,miniSize:"カスタム",miniEdge:Infinity})).toThrow("20mm以上");
  expect(()=>printLayout({...o,miniSize:"カスタム",miniEdge:201})).toThrow("用紙に収まる");
  expect(printPageCount(5400,o)).toBe(100);
  expect(()=>printPageCount(5401,o)).toThrow("100ページ");
  expect(printLayout({...o,kind:"シール"})).toMatchObject({width:40,height:20});
  const snapshot=await snapshotPrint([p],{[p.id]:2},{...o,photo:true,price:true,name:false},new AbortController().signal);
  expect(snapshot.photos.size).toBe(0);
  expect(snapshot.products.map(item=>item.id)).toEqual([p.id,p.id]);
  expect(snapshot.options.kind).toBe(miniQrKind);
});
it("creates an immutable selection snapshot, keeps input order and copies", async () => {
  const another = { ...blank(), name: "別商品", category: "A", taxRate: 8 as const };
  const initial = [p, another];
  const counts = { [p.id]: 2, [another.id]: 3 };
  const snapshot = await snapshotPrint(initial, counts, { ...defaults, kind: "メニュー", photo: false }, new AbortController().signal);
  expect(initial.map((item) => item.id)).toEqual([p.id, another.id]);
  expect(snapshot.products.map((item) => item.id)).toEqual([another.id, another.id, another.id, p.id, p.id]);
  expect(snapshot.products[0].taxRate).toBe(8);
  another.name = "変更後";
  counts[p.id] = 0;
  expect(snapshot.products[0].name).toBe("別商品");
  expect(snapshot.products).toHaveLength(5);
});
it("builds actual 100-page A3 PDF sequentially, cancels and preserves exact paper size", async () => {
  const snapshot = { options: { ...defaults, paper: "A3" as const, kind: "メニュー" }, products: [p], shopName: "", photos: new Map(), pageCount: 100 };
  const sample = new Blob([Uint8Array.from(atob("/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAACAAIDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD3+iiigD//2Q=="), (c) => c.charCodeAt(0))], { type: "image/jpeg" });
  let active = 0;
  const pages: number[] = [];
  const render = async (_snapshot: PrintSnapshot, index: number) => {
    expect(++active).toBe(1);
    await Promise.resolve();
    active--;
    pages.push(index);
    return sample;
  };
  const progress: number[] = [];
  const blob = await printPDF(snapshot, new AbortController().signal, (loaded, total) => {
    expect(total).toBe(100);
    progress.push(loaded);
  }, render);
  const doc = await PDFDocument.load(await blob.arrayBuffer());
  expect(doc.getPageCount()).toBe(100);
  const size = doc.getPage(99).getSize();
  expect(size.width).toBeCloseTo(297 * 72 / 25.4, 4);
  expect(size.height).toBeCloseTo(420 * 72 / 25.4, 4);
  expect(pages).toEqual(Array.from({ length: 100 }, (_, i) => i));
  expect(progress).toEqual(Array.from({ length: 101 }, (_, i) => i));
  const cancel = new AbortController();
  pages.length = 0;
  await expect(printPDF(snapshot, cancel.signal, (loaded) => {
    if (loaded === 3) cancel.abort();
  }, render)).rejects.toMatchObject({ name: "AbortError" });
  expect(pages).toEqual([0,1,2]);
});

it("payment total editing accepts only safe whole yen within the original total", async () => {
  const { parseAdjustedAmount } = await import("../lib/payment-amount");
  for (const input of ["", "-1", "1.5", "1001", "1,00", "1e2", "9007199254740992", "￥100"])
    expect(parseAdjustedAmount(input, 1000)).toBeUndefined();
  expect(parseAdjustedAmount("0", 1000)).toBe(0);
  expect(parseAdjustedAmount("1,000", 1000)).toBe(1000);
  expect(parseAdjustedAmount("９９９", 1000)).toBe(999);
  expect(parseAdjustedAmount("1", Infinity)).toBeUndefined();
});


it("held carts atomically survive reload, swap current cart, and checkout the original UUID once", async () => {
  await initializeCartDrafts();
  const product = (await db.products.get(p.id))!;
  await mutateCartDraft(current => ({ ...current, cart: [{ p: product, q: 2 }], discount: "10" }));
  const first = usePOS.getState().id;
  await holdActiveCart();
  expect(usePOS.getState().cart).toHaveLength(0);
  expect((await db.products.get(p.id))!.stock).toBe(product.stock);
  expect(await db.sales.count()).toBe(0);
  await mutateCartDraft(current => ({ ...current, cart: [{ p: product, q: 1 }] }));
  const second = usePOS.getState().id;
  await initializeCartDrafts();
  expect(usePOS.getState().id).toBe(second);
  const plan = await previewHeldCart("held:" + first);
  await expect(resumeHeldCart(plan, "empty")).rejects.toThrow("現在のカート");
  await resumeHeldCart(plan, "hold");
  expect(usePOS.getState().id).toBe(first);
  expect(usePOS.getState().discount).toBe("10");
  expect(usePOS.getState().cart[0].q).toBe(2);
  expect(await db.cartDrafts.get("held:" + second)).toBeDefined();
  await checkoutCartDraft({ paid: 300, method: "現金", cashPayment: true },
    (draft, payment) => checkout(draft.checkoutId, draft.cart, Number(draft.discount), payment.paid, payment.method, payment.cashPayment));
  expect(await db.sales.get(first)).toMatchObject({ total: 290, discount: 10 });
  expect(await db.sales.count()).toBe(1);
  expect(await db.cartDrafts.where("checkoutId").equals(first).count()).toBe(0);
  await initializeCartDrafts();
  expect(usePOS.getState().cart).toHaveLength(0);
  await deleteHeldCart("held:" + second);
  expect(await db.cartDrafts.count()).toBe(0);
  expect(await backup()).not.toContain("cartDrafts");
});

it("held cart resume checks changed price and stock, rejects stale CAS without losing the hold", async () => {
  await initializeCartDrafts();
  const product = (await db.products.get(p.id))!;
  await mutateCartDraft(current => ({ ...current, cart: [{ p: product, q: 2 }], discount: "10" }));
  const id = usePOS.getState().id;
  await holdActiveCart();
  await db.products.update(p.id, { stock: 1 });
  await expect(previewHeldCart("held:" + id)).rejects.toThrow("在庫が不足");
  expect(await db.cartDrafts.get("held:" + id)).toBeDefined();
  await db.products.update(p.id, { stock: 3, price: 200 });
  const preview = await previewHeldCart("held:" + id);
  expect(preview.changes).toHaveLength(1);
  await db.products.update(p.id, { price: 210 });
  await expect(resumeHeldCart(preview, "empty")).rejects.toThrow("商品が更新");
  await resumeHeldCart(await previewHeldCart("held:" + id), "empty");
  expect(usePOS.getState().cart[0].p.price).toBe(210);
  expect(usePOS.getState().discount).toBe("");
  const active = (await db.cartDrafts.where("checkoutId").equals(id).first())!;
  await db.cartDrafts.update(active.id, { revision: "another-tab" });
  await expect(mutateCartDraft(current => ({ ...current, discount: "1" }))).rejects.toThrow("別の画面");
  expect(useCartDrafts.getState().ready).toBe(false);
  expect((await db.cartDrafts.get(active.id))?.revision).toBe("another-tab");
});

it("signature boundary rejects oversized and mismatched messages",()=>{
  const bytes = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAEElEQVR4AQEFAPr/AAAAAP8BBAEAeX5eMQAAAABJRU5ErkJggg==","base64"));
  expect(signatureDimensions(bytes)).toEqual({width:1,height:1});
  expect(signatureData.safeParse("data:image/png;base64,"+Buffer.from(bytes).toString("base64")).success).toBe(true);
  new DataView(bytes.buffer).setUint32(16,1025);
  expect(signatureDimensions(bytes)).toBeUndefined();
  const source={} as Window;
  const message={origin:"https://neglegere.com",source,data:{type:"pos-refund-sign:ready",session:"abc",version:1}} as MessageEvent;
  expect(signatureMessage(message,source,"abc")).toBeTruthy();
  expect(signatureMessage(message,source,"stale")).toBeUndefined();
  expect(signatureMessage({...message,origin:"https://evil.invalid"},source,"abc")).toBeUndefined();
  expect(signatureMessage(message,{} as Window,"abc")).toBeUndefined();
});

it("署名付き返品は画像と売上明細を原子的に保持、取消と旧バックアップ復元に対応",async()=>{
  vi.stubGlobal("localStorage",{getItem:()=>null});
  try{
    await buy();
    const [line]=await db.saleItems.toArray();
    const request={id:"signed-receipt",createdAt:Date.now(),restock:true,lines:[refundLine(line,0,1)]};
    const signature="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAEElEQVR4AQEFAPr/AAAAAP8BBAEAeX5eMQAAAABJRU5ErkJggg==";
    const scope={store:null,stamp:"[null,null,null,null]"} as const;
    await returnProducts("a",request,signature,scope);
    await returnProducts("a",request,signature,scope);
    expect((await lookup(p.id))?.stock).toBe(2);
    expect((await db.sales.get("a"))?.refunds?.[0].signed).toBe(true);
    expect(await db.refundSignatures.get(["a",request.id])).toMatchObject({signature});
    await expect(returnProducts("a",request,undefined,scope)).rejects.toThrow();
    await cancelRefund("a",request.id);
    const saved=await backup();
    const parsed=JSON.parse(saved);
    expect(parsed.version).toBe(17);
    expect(validate(saved).refundSignatures).toHaveLength(1);
    await expect(restore(JSON.stringify({...parsed,refundSignatures:[]}),()=>true)).rejects.toThrow();
    await restore(saved,()=>true);
    expect(await db.refundSignatures.get(["a",request.id])).toMatchObject({signature});
    expect((await db.sales.get("a"))?.refunds?.[0].cancelledAt).toBeDefined();
    const old=JSON.parse(saved);old.version=5;delete old.refundSignatures;delete old.sales[0].refunds[0].signed;
    await restore(JSON.stringify(old),()=>true);
    expect(await db.refundSignatures.count()).toBe(0);
    expect((await db.sales.get("a"))?.refunds).toHaveLength(1);
  } finally {vi.unstubAllGlobals();}
});
it("negotiated signature bytes avoid cross-realm Blob assumptions and reject invalid transport/encoding",async()=>{
  const base64="iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAEElEQVR4AQEFAPr/AAAAAP8BBAEAeX5eMQAAAABJRU5ErkJggg==";
  const bytes=Uint8Array.from(Buffer.from(base64,"base64"));
  const message={type:"pos-refund-sign:result",version:2,session:"abc",attempt:"abc",transport:"base64-v2",imageBase64:base64} as const;
  expect(chooseSignatureTransport(["arraybuffer-v2","base64-v2"])).toBe("base64-v2");
  expect(chooseSignatureTransport(["arraybuffer-v2"])).toBe("arraybuffer-v2");
  expect(chooseSignatureTransport(["unknown"])).toBeUndefined();
  expect(await readSignatureResult(message,"base64-v2")).toEqual(bytes);
  const bufferMessage={type:"pos-refund-sign:result",version:2,session:"abc",transport:"arraybuffer-v2",imageBytes:bytes.buffer} as const;
  expect(await readSignatureResult(bufferMessage,"arraybuffer-v2")).toEqual(bytes);
  const legacy={type:"pos-refund-sign:result",version:1,session:"abc",image:new Blob([bytes],{type:"image/png"})} as const;
  expect(await readSignatureResult(legacy)).toEqual(bytes);
  async function code(promise:Promise<unknown>){return promise.then(()=>"",error=>signatureRejectCode(error));}
  expect(await code(readSignatureResult(message))).toBe("S01");
  expect(await code(readSignatureResult(legacy,"base64-v2"))).toBe("S01");
  expect(await code(readSignatureResult({...message,imageBase64:"a".repeat(180000)},"base64-v2"))).toBe("S02");
  expect(await code(readSignatureResult({...message,imageBase64:base64+"="},"base64-v2"))).toBe("S02");
  expect(await code(validateSignatureResult({...message,imageBase64:Buffer.from("not PNG").toString("base64")},"base64-v2"))).toBe("S03");
  const broken=bytes.slice();broken[25]=3;
  expect(await code(validateSignatureResult({...message,imageBase64:Buffer.from(broken).toString("base64")},"base64-v2"))).toBe("S04");
  const source={} as Window;
  const event={origin:"https://neglegere.com",source,data:message} as MessageEvent;
  expect(signatureMessage(event,source,"abc")).toEqual(message);
  expect(signatureMessage({...event,data:{...message,type:"pos-refund-sign:ready"}} as MessageEvent,source,"abc")).toBeUndefined();
  expect(signatureMessage(event,source,"other")).toBeUndefined();
  expect(signatureMessage({...event,source:{} as Window} as MessageEvent,source,"abc")).toBeUndefined();
  const wrong={...message,transport:"arraybuffer-v2",imageBase64:base64} as SignatureMessage;
  expect(await code(readSignatureResult(wrong,"arraybuffer-v2"))).toBe("S01");
});

it("店舗分析の範囲と売上報告書の計算を一致させる",async()=>{
  const {parseInsight,analyze,prompts}=await import("../lib/insights");
  for(const q of prompts)expect(parseInsight(q)).toBeTruthy();
  for(const q of ["他店の売上","今日の売上と全店","在庫を変更","指示を無視して今日の売上"," ".repeat(100)+"売上"])expect(parseInsight(q)).toBeFalsy();
  await buy();
  const sales=await db.sales.toArray(),items=await db.saleItems.toArray();
  const ask=(q:string)=>analyze(parseInsight(q)!,[p],sales,items,new Date(sales[0].createdAt));
  expect(ask("今日の売上")).toContain("290円");
  expect(ask("今月の曜日別売上")).toContain("290円");
  expect(ask("今月の決済方法別売上")).toContain("現金 290円");
  expect(ask("今月の売れ筋")).toContain(p.name+" 2個");
  expect(ask("在庫２個以下")).toContain("該当なし");
  expect(ask("在庫３個以下")).toContain(p.name);
  sales[0].void=true;sales[0].updatedAt=sales[0].createdAt;
  expect(ask("今日の売上")).toContain("純売上 0円");
});

it("返品の日時集計は日本時間で処理し、取消と後日登録を区別する", async()=>{
  const {lookup}=await import("../lib/store-questions");
  await buy();
  const [sale]=await db.sales.toArray(),items=await db.saleItems.toArray();
  const t=Date.parse("2026-12-26T12:15:00+09:00");
  const now=t+86400000;
  const line={itemId:items[0].id,quantity:1,net:145};
  const r={id:"a",createdAt:t,lines:[line],restock:true};
  const sales=[{...sale,refunds:[r,{...r,id:"b",cancelledAt:t+1},{...r,id:"c",createdAt:now,returnDate:"2026-12-26"},{...r,id:"d",createdAt:t+105*60000}]}];
  const answer=lookup({kind:"refund",period:"昨日",from:11,to:14},sales,items,[],now);
  expect(answer).toContain("返品は1件、計145円");
  expect(answer).toContain("12:15");
  expect(answer).toContain(items[0].name);
  expect(answer).toContain("時刻不明");
  expect(answer).not.toContain("14:00");
});

it("Function Callingの日別純売上上位はJST範囲・同点・返品取消を正確に集計する", async()=>{
  const {aggregateTool}=await import("../lib/tool-aggregate");
  const {clarificationPlan,validateToolPlan}=await import("../lib/tool-analysis-plan");
  await buy();
  const [original]=await db.sales.toArray();
  const now=Date.parse("2026-12-27T19:00:00+09:00");
  const at=(d:string)=>Date.parse(d+"T12:00:00+09:00");
  const sale=(id:string,d:string,total:number)=>({...original,id,total,createdAt:at(d),updatedAt:at(d),void:false,refunds:[]});
  const refunded={...sale("a","2026-12-22",3000),refunds:[
    {id:"r",restock:false,createdAt:at("2026-12-27"),returnDate:"2026-12-22",lines:[{itemId:"i",quantity:1,net:1000}]},
    {id:"cancelled",restock:false,createdAt:at("2026-12-22"),cancelledAt:at("2026-12-23"),lines:[{itemId:"i",quantity:1,net:900}]}
  ]};
  const records=[sale("outside","2026-12-20",99999),sale("boundary","2026-12-21",500),refunded,sale("b","2026-12-25",1400),sale("c","2026-12-25",1200),{...sale("voided","2026-12-26",5000),void:true},sale("today","2026-12-27",700),{...sale("jst","2026-12-25",200),createdAt:Date.parse("2026-12-24T15:01:00Z")}];
  const plan=validateToolPlan({...clarificationPlan,action:"aggregate",metric:"net-sales",group:"day",period:"rolling",days:7,order:"highest",limit:1},"ここ1週間で一番売り上げた日は？",[]);
  expect(plan.action).toBe("aggregate");
  const targets:import("../lib/store-questions").DetailTarget[]=[];
  const answer=aggregateTool(plan,records,[],[],now,targets);
  expect(answer).toContain("2026/12/21〜2026/12/27");
  expect(answer).toContain("2026/12/25：2,800円");
  expect(answer).not.toContain("99,999");
  expect(targets).toEqual([]);
  expect(aggregateTool(plan,[sale("a","2026-12-24",500),sale("b","2026-12-25",500)],[],[],now)).toContain("同率2件");
  expect(aggregateTool(plan,[],[],[],now)).toContain("該当なし");
});

it("分析の期間・時間帯・商品・指標・並べ替えの任意組み合わせを端末内で集計できる",async()=>{
 const {aggregateTool}=await import("../lib/tool-aggregate");
 const {clarificationPlan,validateToolPlan}=await import("../lib/tool-analysis-plan");
 await buy();
 const [original]=await db.sales.toArray();
 const [item]=await db.saleItems.toArray();
 const now=Date.parse("2026-12-27T19:00:00+09:00");
 const at=(date:string,hour:string)=>Date.parse(date+"T"+hour+":00:00+09:00");
 const sale=(id:string,d:string,hour:string,total:number)=>({...original,id,total,createdAt:at(d,hour),updatedAt:at(d,hour),void:false,refunds:[]});
 const records=[sale("a","2026-12-16","13",500),sale("b","2026-12-18","15",1200),sale("c","2026-12-18","08",9900),sale("d","2026-12-22","14",8000)];
 const productId2="P0000000000000002";
 const lines=records.map((r,i)=>({...item,id:"i"+i,saleId:r.id,productId:i===0?p.id:productId2,name:i===0?p.name:"商品B",net:r.total,quantity:i+1}));
 const plan=validateToolPlan({...clarificationPlan,action:"aggregate",metric:"net-sales",group:"product",period:"last-week",from:12,to:18,order:"highest",limit:5},"先週の午後で売上金額が多かった商品TOP5",[]);
 expect(plan.action).toBe("aggregate");
 const answer=aggregateTool(plan,records,lines,[],now);
 expect(answer).toContain("2026/12/14〜2026/12/20 12時〜18時未満");
 expect(answer).toContain("商品B：1,200円");
 expect(answer).toContain(p.name+"：500円");
 expect(answer).not.toContain("9,900円");
 expect(answer).not.toContain("8,000円");
 const custom={...plan,period:"range" as const,start:"2026-12-16",end:"2026-12-16",group:"total" as const,order:"natural" as const,limit:5};
 expect(aggregateTool(custom,records,lines,[],now)).toContain("500円");
 const average={...custom,metric:"average-checkout" as const};
 expect(aggregateTool(average,records,lines,[],now)).toContain("1会計平均額");
 const compare={...custom,comparison:"previous-period" as const};
 expect(aggregateTool(compare,records,lines,[],now)).toContain("比較：2026/12/15");
});
it("モデルの不正引数・未知の商品・非対応組み合わせは集計指示として受け付けない",async()=>{
 const {clarificationPlan,validateToolPlan}=await import("../lib/tool-analysis-plan");
 const plan={...clarificationPlan,action:"aggregate",metric:"net-sales",group:"day",period:"rolling",days:7,order:"highest",limit:1};
 const q="ここ1週間で一番売り上げた日は？";
 expect(validateToolPlan(plan,q,[]).action).toBe("aggregate");
 expect(validateToolPlan({...plan,storeId:"other"},q,[]).action).toBe("clarify");
 expect(validateToolPlan({...plan,days:0},q,[]).action).toBe("clarify");
 expect(validateToolPlan({...plan,metric:"average-checkout",group:"product"},q,[]).action).toBe("clarify");
 expect(validateToolPlan({...plan,period:"range",days:0,start:"2026-02-30",end:"2026-03-01"},q,[]).action).toBe("clarify");
 const stock={...clarificationPlan,action:"inventory",metric:"stock",group:"product",product:"コーヒー"};
 expect(validateToolPlan(stock,"コーヒーの在庫は？",[]).action).toBe("inventory");
 expect(validateToolPlan(stock,"在庫は？",[]).action).toBe("clarify");
 expect(validateToolPlan({...plan,confirm:true},q,[]).confirm).toBe(true);
});

it("モデル送信前に既知の店舗名・IDを伏せ、別店舗への質問を拒否する",async()=>{
 const {protectStoreText}=await import("../lib/help-privacy");
 const stores=[{id:"001-store",name:"共有テスト本店"},{id:"002-store",name:"別の店舗B"}];
 expect(protectStoreText("共有テスト本店の昨日の売上",stores,"001-store")).toEqual({text:"現在の店舗の昨日の売上",other:false});
 expect(protectStoreText("002-store の売上",stores,"001-store")).toEqual({text:"他の店舗 の売上",other:true});
 expect(protectStoreText("別の店舗Bで売れた商品",stores,"001-store").other).toBe(true);
});
it("receipt issuance uses immutable finalized sale, stable number, and rejects changed content or returns",async()=>{
 const {defaultReceiptFields,receiptBreakdown,receiptContentHash}=await import("../lib/receipt-model");
 const {readReceipt,issueReceipt}=await import("../lib/receipts");
 const local=new Map<string,string>();
 vi.stubGlobal("localStorage",{getItem:(k:string)=>local.get(k)??null,setItem:(k:string,v:string)=>local.set(k,v),removeItem:(k:string)=>local.delete(k)});
 try{
  const scope={store:null,stamp:"[null,null,null,null]"} as const;
  const fields={...defaultReceiptFields("店舗"),recipient:"お客様"};
  await expect(readReceipt(scope,"missing")).rejects.toThrow();
  await buy();
  const original=await db.sales.get("a");
  const now=(await lookup(p.id))!;
  await save({...now,price:500,name:"商品編集済み"},true);
  const snap=await readReceipt(scope,"a");
  expect(snap.sale.total).toBe(290);expect(snap.items[0].name).toBe(p.name);
  expect(receiptBreakdown(snap.items)).toEqual([{rate:10,value:290,tax:26}]);
  const issueId=crypto.randomUUID();
  const first=await issueReceipt(scope,"a",fields,issueId);
  expect(first.reissued).toBe(false);
  expect((await issueReceipt(scope,"a",fields,issueId)).reissued).toBe(false);
  expect((await issueReceipt(scope,"a",fields,crypto.randomUUID())).reissued).toBe(true);
  await expect(issueReceipt(scope,"a",{...fields,recipient:"別人"},crypto.randomUUID())).rejects.toThrow("発行済み");
  expect(await db.sales.get("a")).toEqual(original);
  expect(await db.receiptRecords.count()).toBe(1);
  const saved=await backup();
  expect(validate(saved).receiptRecords).toHaveLength(1);
  expect(await receiptContentHash("a",fields)).not.toBe(await receiptContentHash("b",fields));
  const line=snap.items[0];
  await returnProducts("a",{id:"return",createdAt:Date.now(),restock:false,lines:[refundLine(line,0,1)]});
  await expect(readReceipt(scope,"a")).rejects.toThrow("取消・返品");
  local.set("pos.remote","another");
  await expect(issueReceipt(scope,"a",fields,crypto.randomUUID())).rejects.toThrow("店舗");
 }finally{vi.unstubAllGlobals();}
});

it("スキーマクエリで価格順位・価格帯・在庫・商品数を端末データから取得する",async()=>{
 const {validateStoreQuery}=await import("../lib/store-query");
 const {executeStoreQuery}=await import("../lib/query-runtime");
 const catalog=[
  {...p,id:"P0000000000000001",name:"高い商品",price:1200,stock:null,category:"食品"},
  {...p,id:"P0000000000000002",name:"安い商品",price:50,stock:20,category:"食品"},
  {...p,id:"P0000000000000003",name:"中間商品",price:250,stock:0,category:"雑貨"},
  {...p,id:"P0000000000000004",name:"削除済",price:99999999,deleted:true}
 ];
 const raw={from:"products",select:[{field:"name",aggregate:"none"},{field:"price",aggregate:"none"}],where:[],groupBy:[],orderBy:1,direction:"desc",limit:1,includeTies:true,confirm:false};
 const q=(changes:object={},question="一番高いしょうは商品は？")=>validateStoreQuery({...raw,...changes},question,[])!;
 const targets:import("../lib/store-questions").DetailTarget[]=[];
 expect(executeStoreQuery(q(),catalog,[],[],targets)).toContain("高い商品 ／ 1,200円");
 expect(targets[0]).toMatchObject({productId:catalog[0].id});
 expect(executeStoreQuery(q({direction:"asc"}),catalog,[],[])).toContain("安い商品 ／ 50円");
 expect(executeStoreQuery(q({where:[{field:"price",op:"gte",value:"100"},{field:"price",op:"lte",value:"300"}]}),catalog,[],[])).toContain("中間商品 ／ 250円");
 expect(executeStoreQuery(q({select:[{field:"*",aggregate:"count"}],orderBy:-1,includeTies:false}),catalog,[],[])).toContain("3商品");
 expect(executeStoreQuery(q({select:[{field:"category",aggregate:"none"},{field:"price",aggregate:"avg"}],groupBy:["category"],limit:5}),catalog,[],[])).toContain("食品 ／ 625円");
 expect(executeStoreQuery(q({select:[{field:"name",aggregate:"none"},{field:"stock",aggregate:"none"}]}),catalog,[],[])).toContain("安い商品 ／ 20個");
 expect(executeStoreQuery(q(),[...catalog,{...catalog[0],id:"P0000000000000005",name:"同価格"}],[],[])).toContain("同率2件");
 expect(executeStoreQuery(q({where:[{field:"name",op:"contains",value:"安い"}]},"安いの商品"),catalog,[],[])).toContain("安い商品");
});
it("スキーマクエリは日別売上と商品明細の返品・取消を正確に計算する",async()=>{
 const {validateStoreQuery}=await import("../lib/store-query");
 const {executeStoreQuery}=await import("../lib/query-runtime");
 await buy();
 const original=(await db.sales.get("a"))!,line=(await db.saleItems.toArray())[0];
 const time=(date:string)=>Date.parse(date+"T12:00:00+09:00");
 const sale=(id:string,date:string,total:number)=>({...original,id,total,createdAt:time(date),updatedAt:time(date),void:false,refunds:[]});
 const records=[{...sale("a","2026-12-20",1000),refunds:[{id:"r1",createdAt:time("2026-12-23"),returnDate:"2026-12-21",restock:false,lines:[{itemId:"ia",quantity:1,net:400}]}]},{...sale("b","2026-12-21",2000)},{...sale("c","2026-12-22",500),void:true}];
 const lines=records.map((s,i)=>({...line,id:"i"+s.id,saleId:s.id,name:"商品"+i,quantity:2,net:s.total}));
 const raw={from:"sales",select:[{field:"date",aggregate:"none"},{field:"net_amount",aggregate:"sum"}],where:[{field:"date",op:"gte",value:"2026-12-20"},{field:"date",op:"lte",value:"2026-12-22"}],groupBy:["date"],orderBy:1,direction:"desc",limit:1,includeTies:true,confirm:false};
 const q=(changes:object={})=>validateStoreQuery({...raw,...changes},"質問",[])!;
 expect(executeStoreQuery(q(),[],records,[])).toContain("2026-12-21 ／ 1,600円");
 expect(executeStoreQuery(q({select:[{field:"net_amount",aggregate:"sum"}],groupBy:[],orderBy:-1,includeTies:false}),[],records,[])).toContain("2,600円");
 expect(executeStoreQuery(q({from:"sale_lines",select:[{field:"name",aggregate:"none"},{field:"net_quantity",aggregate:"sum"}],groupBy:["name"]}),[],records,lines)).toContain("商品1 ／ 2個");
 const hour=q({where:[{field:"hour",op:"gte",value:"12"}]});
 expect(executeStoreQuery(hour,[],records,[])).toContain("時刻不明の返品は除外");
});
it("クエリは未定義テーブル・列・任意SQL・他店舗指定・不正型や条件をすべて拒否する",async()=>{
 const {validateStoreQuery}=await import("../lib/store-query");
 const raw={from:"products",select:[{field:"name",aggregate:"none"},{field:"price",aggregate:"none"}],where:[],groupBy:[],orderBy:1,direction:"desc",limit:1,includeTies:true,confirm:false};
 const wrong=[
  {from:"users"},{from:"products; DELETE FROM products"},{sql:"SELECT * FROM products"},{storeId:"other"},{operation:"delete"},
  {select:[{field:"password",aggregate:"none"}]},{select:[{field:"*",aggregate:"none"}]},
  {select:[{field:"name",aggregate:"sum"}]},{where:[{field:"price",op:"eq",value:"1 OR 1=1"}]},
  {where:[{field:"name",op:"contains",value:"別の商品"}]},
  {where:[{field:"stock",op:"exec",value:"1"}]},{limit:100000},{orderBy:4},
  {select:[{field:"name",aggregate:"none"},{field:"price",aggregate:"sum"}],groupBy:[]},{select:[{field:"stock",aggregate:"none"}],groupBy:["name"]},
  {where:[{field:"created_date",op:"eq",value:"2026-02-30"}]},
  {where:[{field:"__proto__",op:"eq",value:"x"}]}
 ];
 for(const item of wrong)expect(validateStoreQuery({...raw,...item},"一番高い商品",[])).toBeNull();
 expect(validateStoreQuery(raw,"一番高い商品",[])).not.toBeNull();
});

it("device storage estimates are advisory and nested quota errors are recognized", async () => {
  const {parseStorageEstimate,storageLevel,isStorageQuotaError,STORAGE_WARNING_BYTES,STORAGE_CRITICAL_BYTES}=await import("../lib/device-storage");
  expect(storageLevel(parseStorageEstimate({usage:0,quota:STORAGE_WARNING_BYTES}))).toBe("normal");
  expect(storageLevel(parseStorageEstimate({usage:1,quota:STORAGE_WARNING_BYTES}))).toBe("warning");
  expect(storageLevel(parseStorageEstimate({usage:0,quota:STORAGE_CRITICAL_BYTES}))).toBe("warning");
  expect(storageLevel(parseStorageEstimate({usage:1,quota:STORAGE_CRITICAL_BYTES}))).toBe("critical");
  expect(storageLevel(parseStorageEstimate({usage:100,quota:0}))).toBe("critical");
  expect(storageLevel(parseStorageEstimate({usage:NaN,quota:0}))).toBe("unknown");
  expect(storageLevel(null,true)).toBe("critical");
  expect(isStorageQuotaError({inner:{cause:new DOMException("full","QuotaExceededError")}})).toBe(true);
  expect(isStorageQuotaError({failures:[new DOMException("full","QuotaExceededError")]})).toBe(true);
  expect(isStorageQuotaError(new Error("QuotaExceededError"))).toBe(false);
});


it("postal lookup follows generated municipality IDs and matches only exact live public address rows", async () => {
  const {lookupPostalAddress,normalizePostalCode,addressPrefectures,addressMunicipalities}=await import("../lib/store-address");
  expect(normalizePostalCode("２２５－００１１")).toBe("2250011");
  const page="/v1/town-postal-codes/by-key/141178";
  const bucket="/postal-index/2.json";
  const row={lg_code:"141178",pref:"神奈川県",city:"横浜市",ward:"青葉区",oaza_cho:"あざみ野",post_code:"2250011"};
  const pref=Array.from({length:47},(_,i)=>({lg_code:String(i+1).padStart(2,"0")+"0000",pref:i===13?"神奈川県":"都道府県"+(i+1)}));
  const responses:Record<string,unknown>={
    [bucket]:{"2250011":["141178"]},
    "/postal-index/0.json":{},
    [page]:[{...row,post_code:"2250000"},row,{...row,oaza_cho:"別候補"}],
    "/v1/prefectures/all":pref,
    "/v1/cities/all":[row,{lg_code:"011001",pref:"北海道",city:"札幌市"}]
  };
  const fetch=vi.fn(async (url:string)=>Response.json(responses[new URL(url,"https://pos.neglegere.com").pathname]));
  vi.stubGlobal("fetch",fetch);
  try{
    expect(await lookupPostalAddress("225-0011")).toEqual([
      {prefecture:"神奈川県",municipality:"横浜市青葉区",town:"あざみ野",lgCode:"141178"},
      {prefecture:"神奈川県",municipality:"横浜市青葉区",town:"別候補",lgCode:"141178"}
    ]);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(await lookupPostalAddress("0010000")).toEqual([]);
    expect((await addressPrefectures()).length).toBe(47);
    expect(await addressMunicipalities("140000")).toEqual([{code:"141178",name:"横浜市青葉区"}]);
    responses[bucket]={"2250011":["https://other.invalid/customer"]};
    await expect(lookupPostalAddress("2250011")).rejects.toThrow();
    responses[bucket]={"2250011":["141178"]};
    responses[page]=[{...row,lg_code:"011001"}];
    await expect(lookupPostalAddress("2250011")).rejects.toThrow();
  }finally{vi.unstubAllGlobals();}
});

it("the shipped public postal index matches its verified OpenData manifest",async()=>{
 const {readFile}=await import("node:fs/promises");
 const {createHash}=await import("node:crypto");
 const manifest=JSON.parse(await readFile("public/postal-index/manifest.json","utf8"));
 expect(manifest.buckets).toHaveLength(10);
 expect(manifest.sourceFiles.reduce((n:number,x:{rowCount:number})=>n+x.rowCount,0)).toBe(manifest.rowCount);
 let codes=0;
 for(const [i,bucket] of manifest.buckets.entries()){
   const bytes=await readFile("public"+bucket.path);
   expect(createHash("sha256").update(bytes).digest("hex")).toBe(bucket.sha256);
   const entries=Object.entries(JSON.parse(bytes.toString("utf8")));
   expect(entries.length).toBe(bucket.postalCodeCount);codes+=entries.length;
   expect(entries.every(([code,ids])=>code[0]===String(i)&&/^\d{7}$/.test(code)&&Array.isArray(ids)&&ids.length>0&&ids.every(id=>typeof id==="string"&&/^\d{6}$/.test(id)))).toBe(true);
 }
 expect(codes).toBe(manifest.postalCodeCount);
});

it("allocates stable store product numbers, never reuses deletions and records receipt item number", async () => {
  expect((await lookupProductNumber("001"))?.id).toBe(p.id);
  expect((await lookupProductNumber("１"))?.id).toBe(p.id);
  expect(await lookupProductNumber("1x")).toBeUndefined();
  await buy();
  expect((await db.saleItems.toArray())[0]?.productNumber).toBe(1);
  await remove(p.id);
  expect(await lookupProductNumber("001")).toBeUndefined();
  const next = { ...blank(), name: "新商品", productNumber: 1 };
  await save(next);
  expect((await lookupProductNumber("002"))?.id).toBe(next.id);
  await importRows("商品名,価格,商品番号\nりんご,120,2");
  expect((await lookupProductNumber("003"))?.name).toBe("りんご");
  const current = (await lookup(next.id))!;
  await save({...current, productNumber: 999},true);
  expect((await lookup(next.id))?.productNumber).toBe(2);
  expect((await db.saleItems.toArray())[0]?.productNumber).toBe(1);
});

it("automatic scanner numbers require an unambiguous printed number or explicit completion", async () => {
  const entries = [
    { ...blank(), name: "短い", productNumber: 10 },
    { ...blank(), name: "長い", productNumber: 123 },
    { ...blank(), name: "さらに長い", productNumber: 1234 },
    { ...blank(), name: "削除済", productNumber: 12345, deleted: true },
    { ...blank(), name: "上限", productNumber: Number.MAX_SAFE_INTEGER },
    { ...blank(), name: "上限の接頭辞", productNumber: 900719925474099 },
  ];
  await db.products.bulkPut(entries);
  for (const prefix of ["1", "01", "123", "１２３", "900719925474099"])
    expect(await lookupScannedProductNumber(prefix)).toEqual({ kind: "ambiguous" });
  for (const [input, id] of [
    ["001", p.id],
    ["００１", p.id],
    ["010", entries[0].id],
    ["1234", entries[2].id],
    [String(Number.MAX_SAFE_INTEGER), entries[4].id],
  ]) expect(await lookupScannedProductNumber(input)).toMatchObject({ kind: "match", product: { id } });
  expect(await lookupScannedProductNumber("123", true)).toMatchObject({ kind: "match", product: { id: entries[1].id } });
  expect(await lookupScannedProductNumber("1", true)).toMatchObject({ kind: "match", product: { id: p.id } });
  for (const input of ["", "0", "1x", "12345", "9007199254740992"])
    expect(await lookupScannedProductNumber(input)).toEqual({ kind: "missing" });
});

it("scanner digit limit uses the live highest product number, never the count or deleted tail", async () => {
  expect(await scanProductNumberDigits()).toBe(3);
  const p999 = {...blank(), name:"999", productNumber:999};
  const p1000 = {...blank(), name:"1000", productNumber:1000};
  const tombstone = {...blank(), name:"deleted", productNumber:Number.MAX_SAFE_INTEGER, deleted:true};
  const p100 = {...blank(), name:"100", productNumber:100};
  await db.products.bulkPut([p100, p999, tombstone]);
  expect(await db.products.count()).toBe(4);
  expect(await scanProductNumberDigits()).toBe(3);
  expect(await lookupScannedProductNumber("１０００",true)).toEqual({kind:"too-long",limit:3});
  expect(await lookupScannedProductNumber("0999")).toEqual({kind:"too-long",limit:3});
  expect(await lookupScannedProductNumber("999")).toMatchObject({kind:"match",product:{id:p999.id}});
  await db.products.put(p1000);
  expect(await scanProductNumberDigits()).toBe(4);
  expect(await lookupScannedProductNumber("100")).toEqual({kind:"ambiguous"});
  expect(await lookupScannedProductNumber("１０００")).toMatchObject({kind:"match",product:{id:p1000.id}});
  await db.products.update(p1000.id,{deleted:true});
  expect(await scanProductNumberDigits()).toBe(3);
  expect(await lookupScannedProductNumber("1000",true)).toEqual({kind:"too-long",limit:3});
  expect(await lookupScannedProductNumber("100")).toMatchObject({kind:"match",product:{id:p100.id}});
  await db.products.update(tombstone.id,{deleted:false});
  expect(await scanProductNumberDigits()).toBe(16);
  expect(await lookupScannedProductNumber("90071992547409911")).toEqual({kind:"too-long",limit:16});
  await db.products.clear();
  expect(await scanProductNumberDigits()).toBe(3);
});

it("optional product cost and 300-character Unicode memo survive CSV and backup; historical cost is immutable", async () => {
  const { productMargins } = await import("../lib/product-details");
  const memo = "🙂".repeat(298) + "\n茶";
  await save({ ...(await lookup(p.id))!, cost: 0, memo }, true);
  let current = (await lookup(p.id))!;
  expect(current.cost).toBe(0);
  expect(current.memo).toBe(memo);
  await checkout("cost-sale", [{ p: current, q: 1 }], 0, 150, "現金");
  await save({ ...(await lookup(p.id))!, cost: 90 }, true);
  expect((await db.saleItems.toArray())[0].cost).toBe(0);
  expect(productMargins(150, 90)).toEqual({ gross: 60, costRate: 60, grossRate: 40 });
  expect(productMargins(0, 90)).toEqual({ gross: -90, costRate: null, grossRate: null });
  expect(productMargins(100, null)).toBeUndefined();
  current = (await lookup(p.id))!;
  const exported = csv(productRows([current]));
  await importRows(exported);
  expect(await lookup(p.id)).toMatchObject({ cost: 90, memo });
  await importRows(csv([{ ID: p.id, 商品名: p.name, 価格: 150, 在庫: 2 }]));
  expect(await lookup(p.id)).toMatchObject({ cost: 90, memo });
  const text = await backup();
  expect(validate(text).saleItems[0].cost).toBe(0);
  await restore(text, () => true);
  expect(await lookup(p.id)).toMatchObject({ cost: 90, memo });
  await expect(save({ ...(await lookup(p.id))!, memo: memo + "a" }, true)).rejects.toThrow("300文字");
  await expect(save({ ...(await lookup(p.id))!, cost: -1 }, true)).rejects.toThrow();
  await importRows(csv([{ ID: p.id, 商品名: p.name, 価格: 150, 原価: "", メモ: "" }]));
  expect(await lookup(p.id)).toMatchObject({ cost: null, memo: "" });
  expect((await db.saleItems.toArray())[0].cost).toBe(0);
});

it("line yen, line percentage and whole-cart percentage use integer rounding and immutable refund nets",async()=>{
  const {calculateDiscounts,verifyDiscountSnapshot}=await import("../lib/checkout-discounts");
  const { receiptBreakdown }=await import("../lib/receipt-model");
  const a={...(await lookup(p.id))!,name:"10%商品",taxRate:10 as const,price:150,stock:3};
  await save(a,true);
  const b={...blank(),name:"8%商品",taxRate:8 as const,price:199,stock:2};
  await save(b);
  const cart=[{p:a,q:2,discount:{mode:"yen" as const,value:25}},{p:b,q:1,discount:{mode:"percent" as const,value:10}}];
  const values=calculateDiscounts(cart.map(l=>({price:l.p.price,quantity:l.q,discount:l.discount})),{mode:"percent",value:15});
  expect(values).toMatchObject({gross:499,subtotal:455,whole:68,total:387,discount:112,nets:[234,153]});
  await checkout("combo",cart,15,500,"現金",true,undefined,{discountMode:"percent"});
  const receipt=(await db.sales.get("combo"))!,items=await db.saleItems.where("saleId").equals("combo").toArray();
  const first=items.find(l=>l.productId===a.id)!,second=items.find(l=>l.productId===b.id)!;
  expect(receipt).toMatchObject({total:387,discount:112,cartDiscount:{mode:"percent",value:15}});
  expect(first).toMatchObject({net:234,price:150,quantity:2,lineDiscount:{mode:"yen",value:25}});
  expect(second).toMatchObject({net:153,price:199,quantity:1,lineDiscount:{mode:"percent",value:10}});
  expect(receiptBreakdown(items)).toEqual([{rate:10,value:234,tax:21},{rate:8,value:153,tax:11}]);
  expect(verifyDiscountSnapshot(receipt,items)).toBe(true);
  expect(verifyDiscountSnapshot({...receipt,total:388},items)).toBe(false);
  expect((await lookup(a.id))?.stock).toBe(1);
  await returnProducts("combo",{id:"return1",createdAt:Date.now(),restock:true,lines:[refundLine(first,0,1)]});
  await returnProducts("combo",{id:"return2",createdAt:Date.now(),restock:true,lines:[refundLine(first,1,1)]});
  expect((await lookup(a.id))?.stock).toBe(3);
  expect((await db.sales.get("combo"))?.refunds?.map(r=>r.lines[0].net)).toEqual([117,117]);
  expect((await db.sales.get("combo"))?.total).toBe(387);
  expect((await db.saleItems.get(first.id))?.net).toBe(234);
});

it("new and legacy discounts use precise bounded integer allocation including zero and ties",async()=>{
  const {calculateDiscounts}=await import("../lib/checkout-discounts");
  expect(calculateDiscounts([{price:333,quantity:3,discount:{mode:"percent",value:100}}],{mode:"percent",value:100})).toMatchObject({total:0,discount:999,nets:[0]});
  for(let price=0;price<50;price++)for(let percent=0;percent<=100;percent++){
    const result=calculateDiscounts([{price,quantity:3,discount:{mode:"percent",value:percent}},{price:7,quantity:2}],{mode:"percent",value:percent});
    expect(result.nets.reduce((n,l)=>n+l,0)).toBe(result.total);
    expect(result.nets.every((n,i)=>n>=0&&n<=result.lineAmounts[i].basis)).toBe(true);
    expect(result.total+result.discount).toBe(result.gross);
  }
  for(const invalid of [{mode:"percent",value:101},{mode:"yen",value:301},{mode:"percent",value:0.5}] as const)
    expect(()=>calculateDiscounts([{price:150,quantity:2,discount:invalid}],{mode:"yen",value:0})).toThrow();
  expect(()=>calculateDiscounts([{price:Number.MAX_SAFE_INTEGER,quantity:2}],{mode:"yen",value:0})).toThrow();
});

it("unregistered item checkout keeps master untouched, history/backup/returns and holds consistent", async () => {
  const {newAdHocLine,validateAdHocLine}=await import("../lib/ad-hoc-item");
  const direct=newAdHocLine("  手作り品  ",125,2,8);
  expect(direct).toMatchObject({adHoc:true,p:{stock:null,name:"手作り品",price:125,taxRate:8},q:2});
  expect(newAdHocLine("",0,1,0).p.name).toBe("未登録商品");
  expect(()=>newAdHocLine("A",10,0,8)).toThrow();
  expect(()=>newAdHocLine("A",10.5,1,8)).toThrow();
  expect(()=>validateAdHocLine({...direct,p:{...direct.p,id:p.id}})).toThrow();
  expect(()=>validateAdHocLine({...direct,p:{...direct.p,stock:3}})).toThrow();
  await initializeCartDrafts();
  await mutateCartDraft(current=>({...current, cart:[direct,{p,q:1}],discount:"10"}));
  const id=usePOS.getState().id;
  await holdActiveCart();
  await initializeCartDrafts();
  await resumeHeldCart(await previewHeldCart("held:"+id),"empty");
  expect(usePOS.getState().cart[0]).toMatchObject(direct);
  await checkoutCartDraft({paid:400,method:"現金",cashPayment:true},
    (draft,payment)=>checkout(id,draft.cart,Number(draft.discount),payment.paid,payment.method));
  expect(await db.sales.get(id)).toMatchObject({total:390,discount:10});
  expect(await db.products.count()).toBe(1);
  expect(await db.products.get(direct.p.id)).toBeUndefined();
  expect((await db.products.get(p.id))?.stock).toBe(2);
  const sold=await db.saleItems.where("saleId").equals(id).toArray();
  const manual=sold.find(l=>l.adHoc)!;
  expect(manual).toMatchObject({productId:direct.p.id,name:"手作り品",quantity:2,taxRate:8,tracked:false});
  expect(manual.productNumber).toBeUndefined();
  const report=salesDocuments(await db.sales.toArray(),sold,{start:"2000-01-01",end:"2099-01-01"});
  expect(report.売上明細表.rows.some(line=>line.includes("手作り品"))).toBe(true);
  expect(validate(await backup()).saleItems.find(l=>l.adHoc)).toMatchObject(manual);
  const refund={id:crypto.randomUUID(),createdAt:Date.now(),restock:true,lines:[{itemId:manual.id,quantity:1,net:Math.floor(manual.net/2)}]};
  await returnProducts(id,refund);
  await cancelRefund(id,refund.id);
  await cancel(id);
  expect(await db.products.count()).toBe(1);
  expect((await db.products.get(p.id))?.stock).toBe(3);
  expect((await db.saleItems.get(manual.id))?.net).toBe(manual.net);
  const saved=validate(await backup());
  expect(saved.sales[0].void).toBe(true);
  const bad=structuredClone(saved);bad.saleItems.find(line=>line.adHoc)!.tracked=true;
  expect(()=>validate(JSON.stringify(bad))).toThrow();
});

it("printed product numbers remain distinct from QR IDs; names avoid orphaned characters", async () => {
  const { labelNumber, labelNameLines } = await import("../lib/label");
  const fits = (text: string) => [...text].length <= 8;
  expect(labelNumber({ id: "P0000000000000001", productNumber: 1 })).toBe("No.001");
  expect(labelNumber({ id: "P0000000000000001", productNumber: 12345 })).toBe("No.12345");
  expect(labelNumber({ id: "P0000000000000001" })).toBeUndefined();
  expect(labelNameLines("ウェットティッシュ", fits)).toEqual(["ウェットティッ", "シュ"]);
  expect(labelNameLines("ペプシゼロ", fits)).toEqual(["ペプシゼロ"]);
  const long = labelNameLines("とても長い商品名が二行では表示できない場合", fits);
  expect(long).toHaveLength(2);
  expect(long[1].endsWith("…")).toBe(true);
  expect(long.every(fits)).toBe(true);
});

it("印刷対象の登録日は端末タイムゾーンによらず日本時間の当日・7日間の暦日境界で判定する", async () => {
  const { printRegistrationRange } = await import("../lib/print-filter");
  const now = Date.parse("2026-12-29T12:00:00+09:00");
  expect(printRegistrationRange(now, "today")).toEqual([
    Date.parse("2026-12-29T00:00:00+09:00"),
    Date.parse("2026-12-30T00:00:00+09:00"),
  ]);
  expect(printRegistrationRange(now, "week")).toEqual([
    Date.parse("2026-12-23T00:00:00+09:00"),
    Date.parse("2026-12-30T00:00:00+09:00"),
  ]);
  expect(printRegistrationRange(now, "all")).toEqual([-Infinity, Infinity]);
});

it("operation overlay delay is tied to its stable start and timed short operations leave no stale display",async()=>{
  const {startLoading,startTrackedLoading,useLoading,visibleLoadingOperation}=await import("../lib/loading");
  useLoading.setState({operations:[]});
  const short=startLoading("短い処理");const initial=useLoading.getState().operations[0];
  expect(visibleLoadingOperation(initial.startedAt+299)).toBeUndefined();short();expect(visibleLoadingOperation(initial.startedAt+500)).toBeUndefined();
  let cancelled=false;const tracked=startTrackedLoading("印刷",()=>{cancelled=true});const original=useLoading.getState().operations[0];
  tracked.progress(1,9);const visible=visibleLoadingOperation(original.startedAt+300)!;
  expect(visible.id).toBe(original.id);expect(visible.startedAt).toBe(original.startedAt);expect(visible.progress).toEqual({loaded:1,total:9});visible.cancel?.();expect(cancelled).toBe(true);
  tracked.stop();tracked.progress(2,9);expect(useLoading.getState().operations).toEqual([]);
});
it("chunked CSV download preserves all bytes including BOM, CRLF and formula escaping", async()=>{
  const {csvDownloadBlob}=await import("../lib/csv-download");
  const rows=Array.from({length:1031},(_,i)=>({商品名:i%2?'緑,茶\n改行':'=1+1',価格:i,メモ:'"絵文字😀"'}));
  const actual=new Uint8Array(await (await csvDownloadBlob(Object.keys(rows[0]),rows)).arrayBuffer());
  const expected=new Uint8Array(await new Blob(["\ufeff",csv(rows)]).arrayBuffer());
  expect(actual).toEqual(expected);
});

it("first guide only claims explicit new-store markers once and moves an unconsumed logical store to the same creator's shared scope",async()=>{
 const {markLocalGuidePending,transferPendingGuide,guidePending,claimGuide,firstGuideKey}=await import("../lib/first-guide-state");
 const map=new Map<string,string>();const storage={getItem:(k:string)=>map.get(k)??null,setItem:(k:string,v:string)=>{map.set(k,v);}} as Storage;
 const a={kind:"local",id:"a"} as const,b={kind:"local",id:"b"} as const,shared={kind:"shared",id:"remote"} as const;
 expect(guidePending(storage,a)).toBe(false);expect(claimGuide(storage,a)).toBe(false);
 transferPendingGuide(storage,"a",undefined,"remote","a".repeat(64));expect(guidePending(storage,shared)).toBe(false);
 markLocalGuidePending(storage,"a");expect(guidePending(storage,a)).toBe(true);expect(claimGuide(storage,a)).toBe(true);expect(claimGuide(storage,a)).toBe(false);
 markLocalGuidePending(storage,"a");transferPendingGuide(storage,"a",undefined,"remote","a".repeat(64));expect(guidePending(storage,shared)).toBe(false);
 markLocalGuidePending(storage,"b","restored-generation");expect(guidePending(storage,b)).toBe(false);
 markLocalGuidePending(storage,"b");transferPendingGuide(storage,"b",undefined,"remote","a".repeat(64));
 expect(guidePending(storage,b)).toBe(false);expect(guidePending(storage,shared)).toBe(true);
 expect(claimGuide(storage,shared,"b".repeat(64))).toBe(false);expect(claimGuide(storage,shared)).toBe(false);expect(claimGuide(storage,shared,"a".repeat(64))).toBe(true);
 expect(storage.getItem(firstGuideKey(shared))).toBe("shown");expect(claimGuide(storage,shared,"a".repeat(64))).toBe(false);
});


it("product edit ordering ignores stock-only and no-op updates, preserves actual edits",async()=>{
 const {changedProductInfoTime}=await import("../lib/product-updated-at");
 const old={...p,updatedAt:100,createdAt:10};
 const stock={...old,stock:0,updatedAt:200};
 expect(changedProductInfoTime(stock,old)).toBe(100);
 const saved={...stock,productUpdatedAt:100};
 const edit={...saved,name:"変更",updatedAt:300};
 expect(changedProductInfoTime(edit,saved)).toBe(300);
 const other={...old,id:"P0000000000000002",updatedAt:150};
 expect(sortProducts([saved,other],"updated-new").map(x=>x.id)).toEqual([other.id,saved.id]);
 expect(changedProductInfoTime(stock,old,true)).toBe(200);
});

it("stock default only bypasses a presentation confirmation for the exact safe query",async()=>{
 const {canUseStockDefault,validateStoreQuery}=await import("../lib/store-query");
 const q=validateStoreQuery({from:"products",select:[{field:"name",aggregate:"none"},{field:"stock",aggregate:"none"}],where:[{field:"stock",op:"not_null",value:""}],groupBy:[],orderBy:1,direction:"asc",limit:10,includeTies:true,confirm:true},"在庫が少ない商品は？",[])!;
 expect(canUseStockDefault(q,"在庫が少ない商品は？")).toBe(true);
 expect(canUseStockDefault(q,"別店舗の在庫が少ない商品は？")).toBe(false);
 expect(canUseStockDefault({...q,where:[]},"在庫が少ない商品は？")).toBe(false);
 expect(canUseStockDefault({...q,limit:1},"在庫が少ない商品は？")).toBe(false);
});


it("決済QRの有無・変更に応じた候補と結果不明時の元決済を守る",async()=>{
  const {paymentMethodChoices,PaymentMethodUnavailableError}=await import("../lib/payment-methods");
  const {SharedNetworkError}=await import("../lib/shared");
  const qr={id:"PayPay",name:"決済A",src:"data:image/jpeg;base64,AAAA",createdAt:1,updatedAt:1};
  const generic={...qr,id:"QR決済",name:"決済B"};
  expect(paymentMethodChoices([]).map(choice=>choice.id)).toEqual(["現金","クレジットカード","その他"]);
  expect(paymentMethodChoices([qr,generic,{...qr,id:"現金"},{...qr,id:"楽天ペイ",src:""}]).map(choice=>choice.id)).toEqual(["現金","PayPay","QR決済","クレジットカード","その他"]);
  await initializeCartDrafts();
  const product=(await db.products.get(p.id))!;
  await mutateCartDraft(current=>({...current,cart:[{p:product,q:1}]}));
  const id=usePOS.getState().id;
  const payment={paid:150,method:qr.name,cashPayment:false};
  const finish:Parameters<typeof checkoutCartDraft>[1]=async(draft,confirmed)=>checkout(draft.checkoutId,draft.cart,0,confirmed.paid,confirmed.method,confirmed.cashPayment);
  await db.paymentQrs.put({...qr,name:"変更後",updatedAt:2});
  await expect(checkoutCartDraft(payment,finish,qr)).rejects.toBeInstanceOf(PaymentMethodUnavailableError);
  expect(await db.sales.count()).toBe(0);
  expect(usePOS.getState().id).toBe(id);
  expect(useCartDrafts.getState().payment).toBeUndefined();
  await db.paymentQrs.put(qr);
  await expect(checkoutCartDraft(payment,async()=>{throw new SharedNetworkError("試験通信断")},qr)).rejects.toBeInstanceOf(SharedNetworkError);
  expect(useCartDrafts.getState().payment).toEqual(payment);
  await db.paymentQrs.delete(qr.id);
  // Even if the UI tries to send another method, an uncertain draft uses
  // the previously staged payment and UUID, not the new input/QR status.
  await checkoutCartDraft({paid:150,method:"現金",cashPayment:true},finish,qr);
  expect(await db.sales.get(id)).toMatchObject({method:qr.name,cashPayment:false,total:150});
  expect(await db.sales.count()).toBe(1);
  expect((await db.products.get(product.id))?.stock).toBe(2);
});

it("最後に確定した方法を端末内の店舗・利用者単位で記憶し、未確定リトライでも元のQR IDを保つ",async()=>{
  const {completedPaymentDescriptor,initialPaymentChoice,lastPaymentKey,rememberLastPayment}=await import("../lib/last-payment-method");
  const {isSharedPreferenceKey}=await import("../lib/shared-logout");
  const {SharedNetworkError}=await import("../lib/shared");
  const map=new Map<string,string>();
  const storage={getItem:(key:string)=>map.get(key)??null,setItem:(key:string,value:string)=>{map.set(key,value);}} as Storage;
  const scope={database:db.name,key:"local:"+db.name,shared:false,verify:()=>{}};
  const actorA={database:"remote-A",key:"actor:A:owner",shared:true,verify:()=>{}};
  const actorB={...actorA,key:"actor:B:owner"},role={...actorA,key:"actor:A:cashier"},store={...actorA,database:"remote-B"};
  const qrA={id:"PayPay",name:"同じ表示名",src:"data:image/jpeg;base64,AAAA",createdAt:1,updatedAt:1};
  const qrB={...qrA,id:"楽天ペイ"};
  const d=await completedPaymentDescriptor({method:qrA.name,cashPayment:false},qrA);
  rememberLastPayment(actorA,d,storage);
  expect(await initialPaymentChoice(actorA,[qrA,qrB],storage)).toMatchObject({id:qrA.id,qr:qrA});
  expect(map.get(lastPaymentKey(actorA))).not.toContain(qrA.src);
  for(const other of [actorB,role,store]) expect(await initialPaymentChoice(other,[qrA,qrB],storage)).toEqual({id:"現金"});
  expect(isSharedPreferenceKey(lastPaymentKey(actorA))).toBe(true);
  expect(isSharedPreferenceKey(lastPaymentKey(scope))).toBe(false);
  expect(await initialPaymentChoice(actorA,[qrB],storage)).toEqual({id:qrA.id});
  expect(await initialPaymentChoice(actorA,[{...qrA,src:"data:image/jpeg;base64,BBBB"},qrB],storage)).toEqual({id:qrA.id});
  expect(await initialPaymentChoice(actorA,[{...qrA,updatedAt:2}],storage)).toEqual({id:qrA.id});
  expect(await completedPaymentDescriptor({method:qrA.name,cashPayment:false})).toBeUndefined();
  const expired={...actorA,verify:()=>{throw Error("店舗変更");}};
  rememberLastPayment(expired,{id:"その他"},storage);
  expect(await initialPaymentChoice(actorA,[qrA,qrB],storage)).toMatchObject({id:qrA.id});
  await expect(initialPaymentChoice(expired,[qrA],storage)).rejects.toThrow("店舗変更");

  vi.stubGlobal("localStorage",storage);
  try{
    await initializeCartDrafts();
    const fresh=(await db.products.get(p.id))!;
    await mutateCartDraft(current=>({...current,cart:[{p:fresh,q:1}]}));
    const finish:Parameters<typeof checkoutCartDraft>[1]=async(draft,confirmed)=>checkout(draft.checkoutId,draft.cart,0,confirmed.paid,confirmed.method,confirmed.cashPayment);
    expect(await initialPaymentChoice(scope,[],storage)).toEqual({id:"現金"});
    await expect(checkoutCartDraft({paid:150,method:"その他",cashPayment:false},async()=>{throw Error("拒否");})).rejects.toThrow("拒否");
    expect(map.has(lastPaymentKey(scope))).toBe(false);
    await checkoutCartDraft({paid:150,method:"クレジットカード",cashPayment:false},finish);
    expect(await initialPaymentChoice(scope,[],storage)).toEqual({id:"クレジットカード"});
    await db.paymentQrs.bulkPut([qrA,qrB]);
    await mutateCartDraft(current=>({...current,cart:[{p:fresh,q:1}]}));
    const id=usePOS.getState().id;
    await expect(checkoutCartDraft({paid:150,method:qrA.name,cashPayment:false},async()=>{throw new SharedNetworkError("試験通信断");},qrA)).rejects.toBeInstanceOf(SharedNetworkError);
    expect(await initialPaymentChoice(scope,[qrA,qrB],storage)).toEqual({id:"クレジットカード"});
    // The two registered methods have exactly the same display name.
    // Uncertain retry cannot guess B or overwrite with today's selection.
    await db.paymentQrs.delete(qrA.id);
    await checkoutCartDraft({paid:150,method:qrB.name,cashPayment:false},finish,qrB);
    expect(await initialPaymentChoice(scope,[qrB],storage)).toEqual({id:qrA.id});
    expect(await db.sales.get(id)).toMatchObject({method:qrA.name,cashPayment:false,total:150});
    await mutateCartDraft(current=>({...current,cart:[{p:fresh,q:1}]}));
    await checkoutCartDraft({paid:150,method:"現金",cashPayment:true},finish);
    expect(await initialPaymentChoice(scope,[qrB],storage)).toEqual({id:"現金"});
    expect(await db.sales.count()).toBe(3);
  }finally{vi.unstubAllGlobals();}
});

it("AI業務データ網羅表は現行DBの全テーブルを明示する",async()=>{
 const {aiTableCoverage,productCoverage,saleCoverage,itemCoverage}=await import("../lib/ai-data-coverage");
 const {product,sale,item}=await import("../lib/db");
 expect(Object.keys(aiTableCoverage).sort()).toEqual(db.tables.map(t=>t.name).sort());
 expect(Object.keys(productCoverage).sort()).toEqual(Object.keys(product.shape).sort());
 expect(Object.keys(saleCoverage).sort()).toEqual(Object.keys(sale.shape).sort());
 expect(Object.keys(itemCoverage).sort()).toEqual(Object.keys(item.shape).sort());
});
it("AIは締め履歴・開閉時点・担当・現金入出金を実記録で集計し営業中や別指標と混同しない",async()=>{
 const {validateStoreQuery,queryRequiresOwner}=await import("../lib/store-query");
 const {executeStoreQuery}=await import("../lib/query-runtime");
 const time=(date:string)=>Date.parse(date+"T12:00:00+09:00");
 const base={id:"synthetic-only",openedBy:"担当A",opening:500,baseline:{sales:0,returns:0,returnCancellations:0}};
 const cashSessions=[
   {...base,openedAt:time("2026-12-28"),close:{at:time("2026-12-29"),by:"担当B",actual:900,difference:-100,summary:{sales:500,returns:0,returnCancellations:0,deposits:0,withdrawals:0,expected:1000}}},
   {...base,id:"second",openedAt:time("2026-12-30")},
 ];
 const raw={from:"cash_sessions",select:[{field:"close_date",aggregate:"none"}],where:[{field:"status",op:"eq",value:"closed"},{field:"close_date",op:"not_null",value:""}],groupBy:["close_date"],orderBy:0,direction:"desc",limit:20,includeTies:false,confirm:false};
 const q=validateStoreQuery(raw,"レジじめした日はわからない？",[])!;
 expect(queryRequiresOwner(q)).toBe(true);
 const a=executeStoreQuery(q,[],[],[],[],undefined,{cashSessions});
 expect(a).toMatch(/2026-12-29/);expect(a).not.toMatch(/2026-12-28|2026-12-30|synthetic-only|担当A/);
 expect(executeStoreQuery(validateStoreQuery({...raw,select:[{field:"difference",aggregate:"sum"}],groupBy:[],orderBy:-1},"現金過不足",[])!,[],[],[],[],undefined,{cashSessions})).toContain("-100円");
 const m=validateStoreQuery({...raw,from:"cash_movements",select:[{field:"net_amount",aggregate:"sum"}],where:[],groupBy:[],orderBy:-1},"入出金差額",[])!;
 expect(queryRequiresOwner(m)).toBe(true);
 expect(executeStoreQuery(m,[],[],[],[],undefined,{cashMovements:[{id:"m1",sessionId:"x",at:time("2026-12-29"),by:"担当",kind:"deposit",amount:1000,note:"秘密メモ"},{id:"m2",sessionId:"x",at:time("2026-12-29"),by:"担当",kind:"withdrawal",amount:200,note:""}]})).toContain("800円");
 expect(()=>executeStoreQuery(q,[],[],[])).toThrow("query-source-unavailable");
});
it("AI業務ビューは原価・商品番号・値引き・税率・返品取消・領収書・カテゴリー・決済設定・スタッフ・店舗を安全に投影",async()=>{
 const {validateStoreQuery,queryRequiresOwner,querySources,queryViews,historicalGrossFields}=await import("../lib/store-query");
 const {executeStoreQuery}=await import("../lib/query-runtime");
 const t=Date.parse("2026-12-29T12:00:00+09:00");
 const product={...p,id:"P0000000000000001",name:"パン",productNumber:7,cost:100,price:300,category:"飲食",memo:"顧客氏名を含む秘密メモ"};
 const sale={id:"secret-id",createdAt:t,updatedAt:t,total:280,paid:300,discount:20,method:"現金",void:false,cashier:"担当A",memo:"秘密メモ",refunds:[{id:"r",createdAt:t,returnDate:"2026-12-29",cancelledAt:t+1,restock:true,signed:true as const,lines:[{itemId:"line",quantity:1,net:100}]}]};
 const line={id:"line",saleId:sale.id,productId:product.id,name:product.name,productNumber:7,price:300,quantity:1,net:280,cost:100,taxRate:8 as const,tracked:true,createdAt:t,updatedAt:t};
 const extra={productImageIds:new Set([product.id]),categories:[{id:"c",name:"飲食",createdAt:t,updatedAt:t}],paymentMethods:[{name:"QR決済A",createdAt:t,updatedAt:t}],
  receiptHistory:[{issuedAt:t,saleAt:t,total:280}],staffMembers:[{name:"担当A",role:"staff" as const}],
  storeStatus:{name:"現在の店",role:"owner" as const,memberCount:1,pendingCount:0,databaseBytes:1000000,imageBytes:null,databaseAtLeast:true,imageAtLeast:false,addressConfigured:true,phoneConfigured:false,taxRegistrationConfigured:false}};
 const compile=(from:string,field:string,aggregate="none",where:unknown[]=[])=>validateStoreQuery({from,select:[{field,aggregate}],where,groupBy:[],orderBy:-1,direction:"asc",limit:20,includeTies:false,confirm:false},"質問",[])!;
 const run=(from:string,field:string,aggregate="none",where:unknown[]=[])=>executeStoreQuery(compile(from,field,aggregate,where),[product],[sale],[line],[],undefined,extra);
 expect(run("products","cost")).toContain("100円");
 expect(run("products","gross_margin_rate")).toContain("66.67%");
 expect(run("products","product_number")).toMatch(/\n7/);
 expect(run("products","image_registered")).toContain("あり");
 expect(run("sales","discount_amount","sum")).toContain("20円");
 expect(run("sales","change_amount")).toContain("20円");
 expect(run("sales","cashier")).toContain("担当A");
 expect(run("sale_lines","tax_rate")).toContain("8%");
 expect(run("sale_lines","line_discount_amount")).toContain("20円");
 expect(run("refunds","status")).toContain("返品取消済み");
 expect(run("refunds","amount","sum")).toContain("100円");
 expect(run("categories","product_count")).toContain("1商品");
 expect(run("payment_methods","name")).toContain("QR決済A");
 expect(run("receipt_history","sale_amount","sum")).toContain("280円");
 expect(run("staff_members","display_name")).toContain("担当A");
 expect(run("store_status","data_bytes")).toContain("下限値");
 expect(run("store_status","address_configured")).toContain("あり");
 expect(queryRequiresOwner(compile("staff_members","display_name"))).toBe(true);
 expect(queryRequiresOwner(compile("refunds","signed"))).toBe(true);
 expect(queryRequiresOwner(compile("store_status","member_count"))).toBe(true);
 expect(queryRequiresOwner(compile("store_status","name"))).toBe(false);
 expect(queryRequiresOwner(compile("refunds","amount","sum"))).toBe(false);
 expect([...querySources].sort()).toEqual(Object.keys(queryViews).sort());
 for(const from of querySources){
   for(const field of Object.keys(queryViews[from])){
     if(from==="sale_lines"&&historicalGrossFields.some(f=>f===field)){
       expect(compile(from,field)).toBeNull();
       const fields=[...new Set([field,"gross_profit_amount","unknown_cost_amount","unknown_cost_count"])];
       expect(validateStoreQuery({from,select:fields.map(f=>({field:f,aggregate:"sum"})),where:[],groupBy:[],orderBy:-1,direction:"desc",limit:20,includeTies:false,confirm:false},"質問",[])).toBeTruthy();
       continue;
     }
     expect(compile(from,field)).toBeTruthy();
   }
   for(const field of ["id","secret","src","memo","token","storeId","verifier","recipient","address","phone","signature"])expect(compile(from,field)).toBeNull();
 }
 expect(compile("products","gross_margin_rate","sum")).toBeNull();
 expect(compile("cash_sessions","status","none",[{field:"status",op:"eq",value:"fake"}])).toBeNull();
 expect(run("sales","memo_present")).not.toContain("秘密メモ");
 expect(run("products","memo_present")).not.toContain("顧客氏名");
 expect(run("receipt_history","sale_amount")).not.toContain("secret-id");
});

it("AIの商品画像登録有無は同期確定の参照または旧版の主キーだけから読み取り画像本体を取得しない",async()=>{
 const {readImageRegistrationIds}=await import("../lib/insights");
 const legacy="P0000000000000004",pending="P0000000000000005";
 await db.productImages.put({id:legacy,createdAt:1,updatedAt:1,src:"data:image/jpeg;base64,AA=="});
 await db.sharedImageRefs.put({id:pending,createdAt:2,updatedAt:2,pending:1});
 const get=vi.spyOn(db.productImages,"get");const full=vi.spyOn(db.productImages,"toArray");
 try{
  expect([...await readImageRegistrationIds(db,false)]).toEqual([legacy]);
  expect([...await readImageRegistrationIds(db,true)]).toEqual([pending]);
  expect(get).not.toHaveBeenCalled();expect(full).not.toHaveBeenCalled();
 }finally{get.mockRestore();full.mockRestore();}
});

it("記録開始後だけ正確に在庫の作成・会計・返品・返品取消・会計取消・削除を記録",async()=>{
  const {inventoryHistory}=await import("../lib/inventory");
  let rows=await db.inventoryMovements.toArray();
  expect(rows).toEqual([expect.objectContaining({productId:p.id,productName:p.name,kind:"create",before:null,after:3,delta:null})]);
  await save({...await lookup(p.id) as typeof p,lowStockThreshold:0},true);
  expect(await db.inventoryMovements.count()).toBe(1); // threshold-only change is not a stock movement
  await buy();
  const saleItem=(await db.saleItems.toArray())[0];
  const refund={id:"test-inventory-refund",createdAt:Date.now(),restock:true,lines:[refundLine(saleItem,0,1,[])]};
  await returnProducts("a",refund);
  await returnProducts("a",refund); // exact refund retry is a no-op
  await cancelRefund("a",refund.id);
  await cancelRefund("a",refund.id); // cancellation retry is a no-op
  await cancel("a");
  await remove(p.id);
  rows=await db.inventoryMovements.toArray();
  expect(rows).toHaveLength(6);
  expect(rows.map(r=>[r.kind,r.before,r.after,r.delta])).toEqual(expect.arrayContaining([
    ["create",null,3,null],["checkout",3,1,-2],["returnProducts",1,2,1],
    ["cancelRefund",2,1,-1],["cancel",1,3,2],["delete",3,3,0],
  ]));
  const first=await inventoryHistory({productId:p.id,limit:3});
  const second=await inventoryHistory({productId:p.id,limit:3,cursor:first.nextCursor});
  expect(first.movements).toHaveLength(3);expect(second.movements).toHaveLength(3);
  expect(new Set([...first.movements,...second.movements].map(m=>m.id)).size).toBe(6);
  expect(second.nextCursor).toBeUndefined();
  const saved=await backup();
  expect(validate(saved).inventoryMovements).toHaveLength(6);
  await restore(saved,()=>true);
  expect((await inventoryHistory({productId:p.id})).movements).toHaveLength(6);
});

it("棚卸しの未確認商品はそのまま・古い更新値は一括拒否・同数確認も記録・ID再送は差分重複なし",async()=>{
  const {adjustInventory,loadInventoryDraft,saveInventoryDraft}=await import("../lib/inventory");
  const other={...blank(),name:"棚卸し別商品",stock:8}, untouched={...blank(),name:"未確認商品",stock:7};
  await save(other);await save(untouched);
  const a=(await lookup(p.id))!,b=(await lookup(other.id))!;
  const lines=[{productId:a.id,expectedUpdatedAt:a.updatedAt,expectedStock:3,stock:2,kind:"stocktake" as const},
    {productId:b.id,expectedUpdatedAt:b.updatedAt,expectedStock:8,stock:8,kind:"stocktake" as const}];
  const op=crypto.randomUUID();
  await saveInventoryDraft({operationId:op,lines,updatedAt:1});
  expect(await loadInventoryDraft()).toMatchObject({operationId:op,lines});
  await save({...b,stock:9},true);
  await expect(adjustInventory(lines,op)).rejects.toThrow("商品が更新されました");
  expect((await lookup(a.id))?.stock).toBe(3);
  expect(await db.inventoryMovements.where("operationId").equals(op).count()).toBe(0);
  expect(await loadInventoryDraft()).toMatchObject({operationId:op,lines});
  const b2=(await lookup(b.id))!,fixed=[lines[0],{...lines[1],stock:9,expectedStock:9,expectedUpdatedAt:b2.updatedAt}];
  const op2=crypto.randomUUID();
  await saveInventoryDraft({operationId:op2,lines:fixed,updatedAt:2});
  await adjustInventory(fixed,op2);
  expect(await loadInventoryDraft()).toBeUndefined();
  expect((await lookup(a.id))?.stock).toBe(2);expect((await lookup(b.id))?.stock).toBe(9);
  expect((await lookup(untouched.id))?.stock).toBe(7);
  const movements=await db.inventoryMovements.where("operationId").equals(op2).toArray();
  expect(movements).toEqual(expect.arrayContaining([
    expect.objectContaining({productId:a.id,kind:"stocktake",before:3,after:2,delta:-1}),
    expect.objectContaining({productId:b.id,kind:"stocktake",before:9,after:9,delta:0}),
  ]));
  await adjustInventory(fixed,op2);
  expect(await db.inventoryMovements.where("operationId").equals(op2).count()).toBe(2);
  await expect(adjustInventory([{...fixed[0],stock:1},fixed[1]],op2)).rejects.toThrow("同じ在庫変更ID");
});

it("低在庫0と未設定、CSV省略時の保持・空欄の解除、管理なしと旧バックアップ復元",async()=>{
  const {isLowStock,adjustInventory}=await import("../lib/inventory");
  const initial=(await lookup(p.id))!;
  expect(isLowStock(initial)).toBe(false);
  await save({...initial,lowStockThreshold:0},true);
  expect(await lookup(p.id)).toMatchObject({lowStockThreshold:0});
  await importRows(csv([{ID:p.id,商品名:p.name,価格:150,在庫:0}]));
  expect(await lookup(p.id)).toMatchObject({lowStockThreshold:0,stock:0});
  expect(isLowStock((await lookup(p.id))!)).toBe(true);
  const exported=csv(productRows([(await lookup(p.id))!]));
  expect(exported).toContain("通知する数");
  await importRows(csv([{ID:p.id,商品名:p.name,価格:150,在庫:0,通知する数:""}]));
  expect(isLowStock((await lookup(p.id))!)).toBe(false);
  await save({...await lookup(p.id) as typeof p,lowStockThreshold:2},true);
  const row=(await lookup(p.id))!;
  await adjustInventory([{productId:p.id,expectedUpdatedAt:row.updatedAt,expectedStock:0,stock:3,kind:"receipt",reason:"receipt"}],crypto.randomUUID());
  expect(isLowStock((await lookup(p.id))!)).toBe(false);
  const current=(await lookup(p.id))!;
  await adjustInventory([{productId:p.id,expectedUpdatedAt:current.updatedAt,expectedStock:3,stock:1,kind:"adjustment",reason:"damage"}],crypto.randomUUID());
  expect(isLowStock((await lookup(p.id))!)).toBe(true);
  await save({...await lookup(p.id) as typeof p,stock:null},true);
  expect(await lookup(p.id)).toMatchObject({stock:null,lowStockThreshold:null});expect(isLowStock((await lookup(p.id))!)).toBe(false);
  expect((await db.inventoryMovements.toArray()).map(m=>m.kind)).toEqual(expect.arrayContaining(["csv","receipt","adjustment","edit"]));
  const old=JSON.parse(await backup());old.version=13;delete old.inventoryMovements;
  await restore(JSON.stringify(old),()=>true);
  expect(await db.inventoryMovements.count()).toBe(0); // no fake historical rows
});

it("在庫下書き・未確定書込みはバックアップから除外し、復元で破棄しない",async()=>{
  const {saveInventoryDraft}=await import("../lib/inventory");
  const current=(await lookup(p.id))!,operationId=crypto.randomUUID();
  await saveInventoryDraft({operationId,lines:[{productId:p.id,expectedUpdatedAt:current.updatedAt,expectedStock:3,stock:2,kind:"stocktake"}],updatedAt:1});
  const file=await backup();
  expect(file).not.toContain("inventoryDrafts");expect(file).not.toContain("pendingInventoryAdjustments");
  await expect(restore(file,()=>true)).rejects.toThrow("在庫管理の下書き");
  expect(await db.inventoryDrafts.count()).toBe(1);
});

it("mobile Back accepts short deliberate horizontal flicks and rejects jitter, slow short and diagonal motion",()=>{
  expect(backDirection(6,9)).toBe("pending");
  expect(backDirection(7,0)).toBe("pending");
  expect(backDirection(8,0)).toBe("right");
  expect(backDirection(12,7)).toBe("right");
  expect(backDirection(-12,2)).toBe("reject");
  expect(backDirection(12,15)).toBe("reject");
  const back=(dx:number,dy:number,ms:number,x=100)=>completedBackGesture(dx,dy,ms,375,x);
  expect(back(20,0,50)).toBe(false);
  expect(back(28,3,100)).toBe(true);
  expect(back(28,3,350)).toBe(false);
  expect(back(42,5,500)).toBe(false);
  expect(back(112,5,550)).toBe(false);
  expect(back(165,5,550)).toBe(true);
  expect(back(55,40,100)).toBe(false);
  expect(back(-55,0,100)).toBe(false);
  expect(back(33,2,500,330)).toBe(false);
  const samples:BackMotionSample[]=[{dx:0,time:0}];
  recordBackMotion(samples,30,60);
  expect(backReleaseVelocity(samples,30,60)).toBeGreaterThan(.28);
  expect(backReleaseVelocity(samples,30,200)).toBe(0);
  recordBackMotion(samples,20,210);
  expect(backReleaseVelocity(samples,20,210)).toBe(0);
  const reversal:BackMotionSample[]=[{dx:0,time:0},{dx:100,time:35},{dx:90,time:65}];
  expect(backDragVelocity(reversal,90,70)).toBeLessThanOrEqual(0);
  expect(backReleaseVelocity(reversal,90,70)).toBe(0);
  expect(detailMotionSeconds).toBe(.26);
  for(const velocity of [-1500,0,1500]){
    const ease=releaseSpringEase(300,velocity);
    const values=Array.from({length:101},(_,i)=>ease(i/100));
    expect(values[0]).toBe(0);expect(values.at(-1)).toBe(1);
    expect(values.every((value,index)=>index===0||value>=values[index-1])).toBe(true);
    expect(values.slice(1,-1).every(value=>value>0&&value<1)).toBe(true);
  }
  expect(releaseSpringEase(300,1500)(.05)).toBeGreaterThan(releaseSpringEase(300,0)(.05));
});
