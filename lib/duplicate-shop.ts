import { db, openShopDatabase } from "./db";
import { api, remoteId } from "./shared";
import { saveShop } from "./shops";

const tables = [
  "products",
  "categories",
  "productImages",
  "paymentQrs",
  "settings",
] as const;

export async function duplicateShop(name: string) {
  const catalog = remoteId
    ? await readSharedCatalog()
    : await db.transaction(
        "r",
        tables.map((name) => db.table(name)),
        async () => ({
          products: await db.products.toArray(),
          categories: await db.categories.toArray(),
          productImages: await db.productImages.toArray(),
          paymentQrs: await db.paymentQrs.toArray(),
          settings: await db.settings.toArray(),
        }),
      );
  const id = crypto.randomUUID();
  const target = openShopDatabase(id);
  try {
    const products = catalog.products.filter((item) => !item.deleted);
    const ids = new Set(products.map((item) => item.id));
    await target.transaction("rw", target.tables, async () => {
      await target.products.bulkAdd(products);
      await target.categories.bulkAdd(catalog.categories);
      await target.productImages.bulkAdd(
        catalog.productImages.filter((item) => ids.has(item.id)),
      );
      await target.paymentQrs.bulkAdd(catalog.paymentQrs);
      await target.settings.bulkAdd(catalog.settings ?? []);
    });
    return saveShop(name, id);
  } catch (error) {
    await target.delete();
    throw error;
  } finally {
    target.close();
  }
}

async function readSharedCatalog() {
  const { role, data } = await api<{
    role: string;
    data: {
      [K in (typeof tables)[number]]: Awaited<
        ReturnType<(typeof db)[K]["toArray"]>
      >;
    };
  }>("read");
  if (role !== "owner") throw Error("管理者のみ店舗を複製できます");
  return data;
}
