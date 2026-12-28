import { z } from "zod";
import type { Product } from "./db";
import type { Line } from "./store";
import { assertTaxRateAvailable } from "./tax-rate";

export const adHocId = /^U[0-9A-F]{16}$/;
// The prefix cannot collide with registered products or be scanned as a
// product master ID. Every entered line has a stable identity until payment.
export const adHocName = z.string().trim().min(1).max(100)
  .refine(value => !/[\u0000-\u001f\u007f]/.test(value), "商品名に制御文字は使用できません");
const money = z.number().int().nonnegative().max(99999999);
const quantity = z.number().int().positive().max(99999999);
const rate = z.union([z.literal(0), z.literal(1), z.literal(8), z.literal(10)]);
export const adHocInput = z.object({ name: adHocName, price: money, quantity, taxRate: rate });

export function newAdHocLine(name: string, price: number, q: number, taxRate: number): Line {
  const v = adHocInput.parse({ name: name.trim() || "未登録商品", price, quantity: q, taxRate });
  assertTaxRateAvailable(v.taxRate);
  const now = Date.now();
  const p: Product = {
    id: "U" + crypto.randomUUID().replaceAll("-", "").slice(-16).toUpperCase(),
    createdAt: now, updatedAt: now, name: v.name, price: v.price,
    taxRate: v.taxRate, stock: null, category: "",
  };
  return { p, q: v.quantity, adHoc: true };
}
export function validateAdHocLine(line: Line) {
  const {p, q} = line;
  if (line.adHoc !== true || !adHocId.test(p.id) || p.stock !== null ||
      p.deleted || p.productNumber !== undefined || p.scanCode != null ||
      p.cost != null || p.memo != null || p.category !== "")
    throw Error("未登録商品の入力内容を確認してください");
  const v = adHocInput.safeParse({ name: p.name, price: p.price, quantity: q, taxRate: p.taxRate });
  if (!v.success || v.data.name !== p.name) throw Error("未登録商品の入力内容を確認してください");
}
