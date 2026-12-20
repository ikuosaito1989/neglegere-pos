import { currentShopId, sharedDestination } from "./shops";
import { remoteId, mutate } from "../lib/shared";
import {
  db,
  stamp,
  sale,
  item,
  hasProductName,
  type Sale,
  type Item,
} from "./db";
import type { Line } from "./store";
export function amount(cart: Line[], discount: number, paid: number) {
  const gross = cart.reduce((s, x) => s + x.p.price * x.q, 0),
    total = gross - discount;
  if (
    !cart.length ||
    cart.some((x) => !Number.isSafeInteger(x.q) || x.q < 1) ||
    ![gross, discount, total, paid].every(
      (v) => Number.isSafeInteger(v) && v >= 0,
    ) ||
    paid < total
  )
    throw Error("数量・値引き・お預かりを確認してください");
  return { gross, total, change: paid - total };
}
const atomic = (run: () => Promise<void>) =>
  db.transaction("rw", db.products, db.sales, db.saleItems, run);
export function checkout(
  id: string,
  cart: Line[],
  discount: number,
  paid: number,
  method: string,
) {
  if (remoteId)
    return mutate("checkout", {
      id,
      discount,
      paid,
      method,
      lines: cart.map(({ p, q }) => ({
        id: p.id,
        price: p.price,
        taxRate: p.taxRate,
        quantity: q,
      })),
    });
  return atomic(async () => {
    if (sharedDestination(currentShopId))
      throw Error("共有店舗で会計してください");
    const { total, gross } = amount(cart, discount, paid);
    await db.sales.add(
      sale.parse({ ...stamp(id), total, discount, paid, method, void: false }),
    );
    let remaining = total,
      base = gross;
    for (const { p, q } of cart) {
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
        await db.products.update(p.id, {
          stock: current.stock - q,
          updatedAt: Math.max(current.updatedAt + 1, Date.now()),
        });
      }
      base -= p.price * q;
      const net =
        remaining -
        (gross ? Number((BigInt(base) * BigInt(total)) / BigInt(gross)) : 0);
      remaining -= net;
      await db.saleItems.add(
        item.parse({
          ...stamp(crypto.randomUUID()),
          saleId: id,
          productId: p.id,
          name: p.name,
          price: p.price,
          taxRate: p.taxRate ?? 0,
          quantity: q,
          tracked: current.stock !== null,
          net,
        }),
      );
    }
  });
}
export function cancel(id: string) {
  if (remoteId) return mutate("cancel", id);
  return atomic(async () => {
    const s = await db.sales.get(id);
    if (!s || s.void) throw Error("取消済みです");
    for (const line of await db.saleItems
      .where("saleId")
      .equals(id)
      .toArray()) {
      if (!line.tracked) continue;
      const p = await db.products.get(line.productId);
      if (!p || p.stock === null)
        throw Error("在庫管理を再開してから取り消してください");
      await db.products.update(p.id, {
        deleted: !!p.deleted && !!(await hasProductName(p.name, p.id)),
        stock: p.stock + line.quantity,
        updatedAt: Math.max(p.updatedAt + 1, Date.now()),
      });
    }
    await db.sales.update(id, { void: true, updatedAt: Date.now() });
  });
}
export const day = (t: number) => new Date(t).toLocaleDateString("sv-SE");
export function summarize(sales: Sale[], items: Item[], mode: string) {
  const map = new Map<
    string,
    { label: string; count: number; value: number }
  >();
  const active = new Map(sales.filter((s) => !s.void).map((s) => [s.id, s]));
  for (const l of items) {
    const s = active.get(l.saleId);
    if (!s) continue;
    const key =
      mode === "税率別"
        ? String(l.taxRate ?? 0)
        : mode === "商品別"
          ? l.productId
          : mode === "支払い別"
            ? s.method
            : day(s.createdAt).slice(0, mode === "月別" ? 7 : 10);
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
    row.count += l.quantity;
    row.value += l.net;
    map.set(key, row);
  }
  return [...map.values()];
}

export function includedTax(amount: number, rate: number) {
  return Number((BigInt(amount) * BigInt(rate)) / BigInt(100 + rate));
}
