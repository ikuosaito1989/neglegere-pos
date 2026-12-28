import { expect, it } from "vitest";
import type { Sale, Product } from "../lib/db";
import { executeStoreQuery } from "../lib/query-runtime";
import { presentStoredQueryAnswer, presentQueryConfirmation, type QueryPresentation } from "../lib/query-presentation";
import type { StoreQuery } from "../lib/store-query";

const base: StoreQuery = {
  from: "sales",
  select: [{ field: "net_amount", aggregate: "sum" }],
  where: [{ field: "date", op: "gte", value: "2026-12-21" }, { field: "date", op: "lte", value: "2026-12-27" }],
  groupBy: [], orderBy: -1, direction: "asc", limit: 1, includeTies: false, confirm: false,
};
const at = (date: string) => Date.parse(date + "T12:00:00+09:00");
const sale = (id: string, date: string, total: number): Sale => ({
  id, createdAt: at(date), updatedAt: at(date), total, paid: total,
  discount: 0, method: "現金", void: false,
});
const data = [sale("a", "2026-12-21", 18000),
  { ...sale("b", "2026-12-22", 3200), refunds: [{ id: "r", createdAt: at("2026-12-23"), returnDate: "2026-12-22", restock: false, lines: [{ itemId: "x", quantity: 1, net: 1430 }] }] },
  sale("outside", "2026-12-28", 99999)];
function answer(q: StoreQuery, sales: Sale[] = data, products: Product[] = []) {
  let presentation: QueryPresentation | undefined;
  const raw = executeStoreQuery(q, products, sales, [], [], p => presentation = p);
  return { raw, presentation };
}

it("formats the local numeric result before details without changing canonical history", () => {
  const result = answer(base);
  expect(result.raw).toContain("会計・返品・取消：純売上合計");
  expect(result.raw).toContain("19,770円");
  expect(result.presentation?.lead).toBe("2026/12/21〜2026/12/27の純売上は、19,770円でした。");
  expect(result.presentation?.rows).toEqual([]);
  expect(result.presentation?.details).toContain("条件：日本時間の計上日2026-12-21以上");
  expect(presentStoredQueryAnswer(result.raw)).toEqual(result.presentation);
  expect(executeStoreQuery(base, [], data, [])).toBe(result.raw);
});
it("keeps distinct dates, same-rank results, truncation and unknown-time exclusions", () => {
  const ties = answer({
    ...base, select: [{ field: "date", aggregate: "none" }, ...base.select],
    groupBy: ["date"], orderBy: 1, direction: "desc", includeTies: true,
  }, [sale("a", "2026-12-21", 120), sale("b", "2026-12-22", 120)]);
  expect(ties.presentation?.rows).toEqual(["2026-12-21 ／ 120円", "2026-12-22 ／ 120円"]);
  expect(ties.presentation?.notes).toContain("同率2件");
  expect(ties.raw).toContain("同率2件");
  const filter = answer({ ...base, where: [...base.where, { field: "hour", op: "gte", value: "12" }] });
  expect(filter.presentation?.notes).toContain("時刻不明の返品は除外。");
  expect(filter.presentation?.lead).toContain("（指定条件）");
});
it("does not re-label arbitrary history, named products or unclear conditions", () => {
  expect(presentStoredQueryAnswer("返品の操作方法です。")).toBeUndefined();
  expect(presentStoredQueryAnswer("会計・返品・取消：純売上合計\n条件：取引種類＝sale\n19,770円")).toBeUndefined();
  const products: Product[] = [{ id: "P0000000000000001", name: "A ／ 100円\n条件：商品名", price: 800, stock: 8, taxRate: 10, category: "", createdAt: at("2026-12-21"), updatedAt: at("2026-12-21"), deleted: false }];
  const result = answer({ ...base, from: "products", select: [{ field: "name", aggregate: "none" }, { field: "price", aggregate: "none" }], where: [], orderBy: 1, direction: "desc" }, [], products);
  expect(result.presentation?.rows).toEqual(["A ／ 100円\n条件：商品名 ／ 800円"]);
  expect(result.presentation?.details).not.toContain("条件：商品名");
  expect(presentStoredQueryAnswer(result.raw)).toBeUndefined();
});
it("does not present an omitted overlong record as no results", () => {
  const products: Product[] = [{ id: "P0000000000000001", name: "あ".repeat(290), price: 800, stock: 8, category: "", taxRate: 10, deleted: false, createdAt: 1, updatedAt: 1 }];
  const result = answer({ ...base, from: "products", select: [{ field: "name", aggregate: "none" }], where: [] }, [], products);
  expect(result.raw).toContain("条件一致のほか1件");
  expect(result.presentation).toBeUndefined();
});


it("asks in ordinary Japanese without losing the confirmed query's conditions", () => {
  const best: StoreQuery = {...base,where:[],select:[{field:"date",aggregate:"none"},...base.select],groupBy:["date"],orderBy:1,direction:"desc",includeTies:true,confirm:true};
  expect(presentQueryConfirmation(best)).toBe("これまでで、1日の売上（返品・取消を差し引いた金額）が最も高かった日と、その金額を知りたいですか？ 同額の日も表示します。");
  expect(presentQueryConfirmation({...best,where:[...base.where,{field:"payment",op:"eq",value:"現金"}],direction:"asc"})).toContain("2026/12/21〜2026/12/27で（支払い方法が「現金」）、1日の売上（返品・取消を差し引いた金額）が最も低かった日");
  expect(presentQueryConfirmation({...base,from:"products",select:[{field:"name",aggregate:"none"},{field:"stock",aggregate:"none"}],where:[{field:"stock",op:"lte",value:"3"}],orderBy:1,limit:5})).toContain("在庫数が3個以下");
});


import { confirmationReply } from "../lib/query-confirmation";
it("only accepts a standalone reply, not a correction or another query", () => {
  for (const q of ["そう","はい。","ＯＫ！","そのとおり","お願いします"]) expect(confirmationReply(q)).toBe("yes");
  for (const q of ["違う","いいえ","キャンセル"]) expect(confirmationReply(q)).toBe("no");
  for (const q of ["そうじゃない","はい、昨日だけ","はい？","先月は？","商品も調べて"]) expect(confirmationReply(q)).toBeUndefined();
});
