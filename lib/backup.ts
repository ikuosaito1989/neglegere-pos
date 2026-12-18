import { z } from "zod";
import { db, product, sale, item, named, photo } from "./db";
const schema = z.object({
  format: z.literal("neglegere-pos"),
  version: z.literal(1),
  products: product.array(),
  sales: sale.array(),
  saleItems: item.array(),
  categories: named.array(),
  productImages: photo.array(),
  settings: named.array(),
});
export function backup() {
  return db.transaction("r", db.tables, async () =>
    JSON.stringify({
      format: "neglegere-pos",
      version: 1,
      ...Object.fromEntries(
        await Promise.all(
          db.tables.map(async (t) => [t.name, await t.toArray()]),
        ),
      ),
    }),
  );
}
export function validate(text: string) {
  const data = schema.parse(JSON.parse(text));
  const products = new Set(data.products.map((p) => p.id)),
    sales = new Set(data.sales.map((s) => s.id)),
    jan = data.products.map((p) => p.jan).filter(Boolean);
  const invalid = () => {
    throw Error("バックアップの整合性を確認できません");
  };
  if (
    new Set(jan).size !== jan.length ||
    data.productImages.some((x) => !products.has(x.id))
  )
    invalid();
  const sums = new Map<string, [number, number]>();
  for (const l of data.saleItems) {
    if (
      !sales.has(l.saleId) ||
      !products.has(l.productId) ||
      l.net > l.price * l.quantity
    )
      invalid();
    const [gross, net] = sums.get(l.saleId) ?? [0, 0];
    sums.set(l.saleId, [gross + l.price * l.quantity, net + l.net]);
  }
  for (const s of data.sales) {
    const pair = sums.get(s.id);
    if (
      !pair ||
      pair[0] - s.discount !== s.total ||
      pair[1] !== s.total ||
      s.paid < s.total
    )
      invalid();
  }
  return data;
}
export async function restore(text: string, confirmRestore: () => boolean) {
  const data = validate(text);
  if (!confirmRestore()) return false;
  await db.transaction("rw", db.tables, async () => {
    for (const t of db.tables) {
      await t.clear();
      await t.bulkAdd(
        data[t.name as keyof Omit<typeof data, "format" | "version">],
      );
    }
  });
  return true;
}
