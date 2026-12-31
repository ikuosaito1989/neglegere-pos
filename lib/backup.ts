import {inventoryMovement} from "./inventory-model";
import { invalidateReportIndex } from "./report-index";
import { verifyDiscountSnapshot } from "./checkout-discounts";
import { assignProductNumbers } from "./product-number";
import { adHocId, adHocInput } from "./ad-hoc-item";
import { receiptRecord } from "./receipt-model";
import { assertNoCartDrafts, withCartWriteLock } from "./cart-drafts";
import { shop, localShops, currentShopId, publishShops } from "./shops";
import { refundLine, returnDay } from "./refunds";
import { refundSignatureRecord } from "./refund-signature";
import { z } from "zod";
import { cashSession, cashMovement, validateCashRecords } from "./cash-model";
import {
  db,
  openShopDatabase,
  product,
  sale,
  item,
  named,
  photo,
  paymentQr,
} from "./db";
const schema = z.object({
  format: z.literal("neglegere-pos"),
  version: z.union([z.literal(1), z.literal(3), z.literal(5), z.literal(7), z.literal(9), z.literal(11), z.literal(13), z.literal(17)]),
  products: product.array(),
  sales: sale.array(),
  saleItems: item.array(),
  categories: named.array(),
  productImages: photo.array(),
  settings: named.array(),
  paymentQrs: paymentQr.array().default([]),
  cashSessions: cashSession.array().default([]),
  cashMovements: cashMovement.array().default([]),
  refundSignatures: refundSignatureRecord.array().default([]),
  receiptRecords: receiptRecord.array().default([]),
  inventoryMovements: inventoryMovement.array().default([]),
});
// Only the public backup format's business tables are exported/restored.
// Newly added internal, account-bound or unresolved-write tables must not be
// serialized into guest backups or cleared during restore.
const backupTables = (database: typeof db) => database.tables.filter(
  table => table.name!=="format"&&table.name!=="version"&&Object.hasOwn(schema.shape,table.name),
);
export function backup(database = db) {
  const tables = backupTables(database);
  return database.transaction("r", tables, async () =>
    JSON.stringify({
      format: "neglegere-pos",
      version: 17,
      ...Object.fromEntries(
        await Promise.all(
          tables.map(async (t) => [t.name, await t.toArray()]),
        ),
      ),
    }),
  );
}
export function validate(text: string) {
  return validateStore(schema.parse(JSON.parse(text)));
}
function validateStore(data: z.infer<typeof schema>) {
  assignProductNumbers(data.products);
  const numbers = new Map(data.products.map(p => [p.id,p.productNumber]));
  for (const line of data.saleItems) {
    if (line.productNumber === undefined) line.productNumber = numbers.get(line.productId);
    else if (line.productNumber !== numbers.get(line.productId)) throw Error("バックアップの商品番号が一致しません");
  }
  const products = new Set(data.products.map((p) => p.id)),
    sales = new Set(data.sales.map((s) => s.id));
  const invalid = () => {
    throw Error("バックアップの整合性を確認できません");
  };
  const inventoryIds=new Set<string>();
  for(const row of data.inventoryMovements){
    if(inventoryIds.has(row.id)||!products.has(row.productId)||row.actor!==undefined||
      (row.productNumber!==undefined&&row.productNumber!==numbers.get(row.productId)))invalid();
    inventoryIds.add(row.id);
  }
  const codes = data.products.filter((p) => !p.deleted && p.scanCode).map((p) => p.scanCode);
  if (new Set(codes).size !== codes.length) invalid();
  if (data.productImages.some((x) => !products.has(x.id))) invalid();
  const sums = new Map<string, [number, number]>();
  for (const l of data.saleItems) {
    if (
      !sales.has(l.saleId) ||
      (l.adHoc ? (!adHocId.test(l.productId) || products.has(l.productId) || l.tracked ||
        l.productNumber !== undefined || l.cost != null ||
        !adHocInput.safeParse({name:l.name, price:l.price, quantity:l.quantity, taxRate:l.taxRate}).success) : !products.has(l.productId)) ||
      l.net > l.price * l.quantity
    )
      invalid();
    const [gross, net] = sums.get(l.saleId) ?? [0, 0];
    sums.set(l.saleId, [gross + l.price * l.quantity, net + l.net]);
  }
  const itemsById = new Map(data.saleItems.map((line) => [line.id, line]));
  const bySale=new Map<string,typeof data.saleItems>();
  for(const line of data.saleItems){const group=bySale.get(line.saleId)??[];group.push(line);bySale.set(line.saleId,group);}
  for (const s of data.sales) {
    const pair = sums.get(s.id);
    if (
      !pair ||
      pair[0] - s.discount !== s.total ||
      pair[1] !== s.total ||
      s.paid < s.total || !verifyDiscountSnapshot(s,bySale.get(s.id)??[])
    )
      invalid();
    const history: (typeof data.sales)[number]["refunds"] = [];
    const ids = new Set<string>();
    for (const refund of s.refunds ?? []) {
      if (
        (s.void && refund.cancelledAt === undefined) ||
        (refund.cancelledAt !== undefined &&
          refund.cancelledAt < refund.createdAt) ||
        ids.has(refund.id) ||
        refund.createdAt < s.createdAt
      )
        invalid();
      if (
        refund.returnDate &&
        (refund.returnDate < returnDay(s.createdAt) ||
          refund.returnDate > returnDay(refund.createdAt))
      )
        invalid();
      const previousEntries = history.filter(
        (entry) =>
          entry.cancelledAt === undefined ||
          entry.cancelledAt > refund.createdAt,
      );
      ids.add(refund.id);
      const seen = new Set<string>();
      for (const entry of refund.lines) {
        const line = itemsById.get(entry.itemId);
        const previous = previousEntries.reduce(
          (sum, prior) =>
            sum +
            (prior.lines.find((part) => part.itemId === entry.itemId)
              ?.quantity ?? 0),
          0,
        );
        if (
          !line ||
          line.saleId !== s.id ||
          seen.has(entry.itemId) ||
          entry.quantity > line.quantity - previous ||
          refundLine(line, previous, entry.quantity, previousEntries).net !==
            entry.net
        )
          invalid();
        seen.add(entry.itemId);
      }
      history.push(refund);
    }
  }
  const signed = new Set(data.sales.flatMap(s => (s.refunds ?? []).filter(r=>r.signed).map(r=>JSON.stringify([s.id,r.id]))));
  for(const row of data.refundSignatures) {
    if(!signed.delete(JSON.stringify([row.saleId,row.refundId]))) invalid();
  }
  if(signed.size) invalid();
  const receiptIds = new Set<string>();
  for (const record of data.receiptRecords) {
    const sale = data.sales.find(s=>s.id===record.saleId);
    if (!sale || record.scope!=="local" || receiptIds.has(record.saleId) || record.issuedAt<sale.createdAt) invalid();
    receiptIds.add(record.saleId);
  }
  validateCashRecords(data.cashSessions, data.cashMovements, data.sales);
  return data;
}
export async function restore(text: string, confirmRestore: () => boolean | Promise<boolean>) {
  const data = validate(text);
  if (!(await confirmRestore())) return false;
  await withCartWriteLock(db.name, () => writeStore(db, data));
  return true;
}

async function writeStore(database: typeof db, data: z.infer<typeof schema>) {
  const tables = backupTables(database);
  await database.transaction("rw", [...tables, database.cartDrafts,database.inventoryDrafts,database.pendingInventoryAdjustments, database.reportLedger, database.reportTotals], async () => {
    // A restore must not discard an uncompleted sale or silently strand a hold.
    await assertNoCartDrafts(database);
    await invalidateReportIndex(database);
    for (const table of tables) {
      await table.clear();
      await table.bulkAdd(
        data[table.name as keyof Omit<typeof data, "format" | "version">],
      );
    }
  });
}

const archive = z.object({
  format: z.literal("neglegere-pos"),
  version: z.union([z.literal(2), z.literal(4), z.literal(6), z.literal(8), z.literal(10), z.literal(12), z.literal(14), z.literal(16), z.literal(18)]),
  active: z.string(),
  stores: z.array(shop.extend({ data: schema })).min(1),
});
export async function backupDevice() {
  const stores = [];
  for (const store of localShops()) {
    const database = openShopDatabase(store.id);
    try {
      stores.push({ ...store, data: JSON.parse(await backup(database)) });
    } finally {
      database.close();
    }
  }
  return JSON.stringify({
    format: "neglegere-pos",
    version: 18,
    active: currentShopId,
    stores,
  });
}

export async function restoreDevice(
  text: string,
  confirmRestore: (all: boolean) => boolean | Promise<boolean>,
) {
  const input = JSON.parse(text);
  if (input?.version === 1 || input?.version === 3 || input?.version === 5 || input?.version === 7 || input?.version === 9 || input?.version === 11 || input?.version === 13 || input?.version === 17)
    return (await restore(text, () => confirmRestore(false))) ? "shop" : false;
  const { stores, active } = archive.parse(input);
  const ids = new Set(stores.map((store) => store.id));
  if (ids.size !== stores.length || !ids.has(active))
    throw Error("店舗情報を確認できません");
  for (const store of stores) validateStore(store.data);
  if (!(await confirmRestore(true))) return false;

  async function ensureNoDrafts() {
    for (const store of localShops()) {
      const database = openShopDatabase(store.id);
      try { await assertNoCartDrafts(database); } finally { database.close(); }
    }
  }
  const names = localShops().map(store => { const database = openShopDatabase(store.id); const name = database.name; database.close(); return name; }).sort();
  async function locked<T>(index: number, run: () => Promise<T>): Promise<T> {
    return index === names.length ? run() : withCartWriteLock(names[index], () => locked(index + 1, run));
  }
  return locked(0, async () => {
  await ensureNoDrafts();
  // Stage every store before exposing the restored set. The original stays
  // available if a write or the final registry update fails.
  const generation = crypto.randomUUID();
  const staged: (typeof db)[] = [];
  try {
    for (const store of stores) {
      const database = openShopDatabase(store.id, generation);
      staged.push(database);
      await writeStore(database, store.data);
      database.close();
    }
    await ensureNoDrafts();
    publishShops(
      generation,
      stores.map(({ id, name, profile }) => ({ id, name, ...(profile?{profile}:{}) })),
      active,
    );
  } catch (error) {
    await Promise.allSettled(staged.map((database) => database.delete()));
    throw error;
  }
  return "device" as const;
  });
}
