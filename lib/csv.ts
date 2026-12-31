import {stockMovement,type InventoryMovement} from "./inventory-model";
import { csvDownloadBlob } from "./csv-download";
import { csvFormulaPrefix } from "./csv-safety";
import { nextProductNumber } from "./product-number";
import Papa from "papaparse";
import { parseProductCost } from "./product-details";
import {changedProductInfoTime} from "./product-updated-at";
import { db, blank, stamp, product, productNameKey, type Product,captureLocalProductScope } from "./db";
import { download } from "./store";
import { assertTaxRateAvailable } from "./tax-rate";
import { remoteId, useShared, canExportSharedProducts, withSharedOperation, previewSharedCsv, importSharedCsv, type CsvImportCounts, type SharedCsvPreview } from "./shared";
import { sessionHash } from "./shared-offline";
import {withCartWriteLock} from "./cart-drafts";
export const csv = (rows: object[]) =>
  Papa.unparse(rows, { escapeFormulae: csvFormulaPrefix });
export async function exportRows(rows: object[], name: string,assertCurrent=()=>{}) {
  const blob=await csvDownloadBlob(Object.keys(rows[0]??{}),rows);
  assertCurrent();
  download(blob,name+".csv");
}
export const productRows = (products: Product[],includeThreshold=true) =>
  products.map((p) => ({
    商品番号: p.productNumber ?? "",
    商品名: p.name,
    価格: p.price,
    在庫: p.stock ?? "",
    カテゴリー: p.category,
    ID: p.id,
    読取コード: p.scanCode ?? "",
    税率: p.taxRate ?? 0,
    原価: p.cost ?? "",
    メモ: p.memo ?? "",
    ...(includeThreshold?{通知する数:p.lowStockThreshold??""}:{}),
  }));

// Export a single completed local snapshot, never the filtered/paginated UI
// rows or provisional stock after a checkout. No extra API call is needed.
export async function exportSharedProductCsv() {
  const selectedDb = db;
  const store = remoteId;
  const token = localStorage.getItem("pos.session");
  const role = useShared.getState().active?.role;
  const roleWitness=localStorage.getItem("pos.sharedConfirmedRole:"+store);
  const blockWitness=localStorage.getItem("pos.sharedScopeBlocked:"+store);
  const selectedStore = () => localStorage.getItem("pos.remote") ?? sessionStorage.getItem("pos.remote");
  function assertCurrent() {
    const state = useShared.getState();
    if (!store || !token || db !== selectedDb || remoteId !== store ||
        selectedStore() !== store || localStorage.getItem("pos.session") !== token ||
        blockWitness!==null || localStorage.getItem("pos.sharedScopeBlocked:"+store)!==blockWitness ||
        localStorage.getItem("pos.sharedConfirmedRole:"+store)!==roleWitness || state.active?.role !== role || !canExportSharedProducts(state))
      throw Error("店舗または権限を確認し、開き直してください");
    if (!navigator.onLine || state.pendingCount || state.syncError)
      throw Error("共有店舗を同期してからCSVを保存してください");
  }
  assertCurrent();
  const tokenHash = await sessionHash(token!);
  await withSharedOperation(async () => {
    assertCurrent();
    const products = await selectedDb.transaction("r", selectedDb.sharedSync, selectedDb.products, selectedDb.pendingSales, async () => {
      const snapshot = await selectedDb.sharedSync.get("snapshot");
      if (!snapshot || snapshot.shop.id !== store || snapshot.shop.role !== role ||
          snapshot.tokenHash !== tokenHash || snapshot.dirtyProductIds?.length ||
          await selectedDb.pendingSales.count())
        throw Error("共有店舗を同期してからCSVを保存してください");
      return selectedDb.products.orderBy("updatedAt").reverse().filter(item => !item.deleted).toArray();
    });
    assertCurrent();
    if (!products.length) throw Error("保存する商品がありません");
    await exportRows(productRows(products,useShared.getState().account?.inventoryManagement===true), "商品",assertCurrent);
  });
}

export const maxSharedCsvBytes = 4 * 1024 * 1024;
const maxSharedCsvRows = 10000;
const sharedHeaders = new Set(["商品番号", "商品名", "価格", "在庫", "カテゴリー", "ID", "読取コード", "税率", "原価", "メモ", "通知する数"]);

type CsvRow = Record<string, string>;
function parseRows(data: string, limited = Boolean(remoteId)) {
  if (limited && new TextEncoder().encode(data).length > maxSharedCsvBytes)
    throw Error("CSVは4MB以内にしてください");
  const { data: rows, errors, meta } = Papa.parse<CsvRow>(data, {
    header: true,
    skipEmptyLines: "greedy",
    ...(limited ? { delimiter: "," } : {}),
  });
  if (errors.length || !rows.length || !meta.fields?.includes("商品名"))
    throw Error("CSVの見出しと列数を確認してください");
  if (limited) {
    if(meta.fields?.includes("通知する数")&&!useShared.getState().account?.inventoryManagement)throw Error("在庫通知CSVを利用するには店舗を同期して最新版に更新してください");
    if (!meta.fields?.includes("価格") || meta.fields.some((header) => !sharedHeaders.has(header)) ||
        (meta.renamedHeaders && Object.keys(meta.renamedHeaders).length))
      throw Error("CSVの見出しを確認してください（商品名と価格は必須）");
    if (rows.length > maxSharedCsvRows) throw Error("CSVは10,000件以内にしてください");
  }
  return rows;
}

function makeProduct(row: CsvRow, old?: Product) {
  if (!/^\d+$/.test(row.価格) || !/^\d*$/.test(row.在庫 ?? ""))
    throw Error("価格・在庫は半角整数を指定してください");
  const base = old ?? blank();
  if(row.通知する数!==undefined&&!/^\d{0,8}$/.test(row.通知する数))throw Error("通知する数は0〜99,999,999の整数で入力してください");
  const stock=row.在庫 === "" ? null : Number(row.在庫 ?? 1);
  return product.parse({
    ...base,
    ...(row.ID ? { id: row.ID } : {}),
    deleted: false,
    ...(row.読取コード !== undefined ? { scanCode: row.読取コード || null } : {}),
    name: row.商品名,
    price: Number(row.価格),
    ...(row.原価 !== undefined ? { cost: parseProductCost(row.原価) } : {}),
    ...(row.メモ !== undefined ? { memo: row.メモ } : {}),
    taxRate: row.税率 === undefined ? base.taxRate ?? 0 : Number(row.税率),
    stock,
    ...(row.通知する数!==undefined?{lowStockThreshold:row.通知する数===""?null:Number(row.通知する数)}:{}),
    ...(stock===null&&(base.lowStockThreshold!=null||row.通知する数)?{lowStockThreshold:null}:{}),
    category: row.カテゴリー ?? "",
  });
}

function planImport(rows: CsvRow[], products: Product[], limited = Boolean(remoteId),journal=false) {
  const byId = new Map(products.map((p) => [p.id, p]));
  const names = new Map<string, Set<string>>();
  const codes = new Map<string, Set<string>>();
  function addIndex(index: Map<string, Set<string>>, key: string, id: string) {
    const ids = index.get(key) ?? new Set<string>();
    ids.add(id);
    index.set(key, ids);
  }
  function removeIndex(index: Map<string, Set<string>>, key: string, id: string) {
    const ids = index.get(key);
    ids?.delete(id);
    if (ids?.size === 0) index.delete(key);
  }
  for (const p of products) {
    if (p.deleted) continue;
    addIndex(names, productNameKey(p.name), p.id);
    if (p.scanCode) addIndex(codes, p.scanCode, p.id);
  }
  const changed = new Map<string, Product>();
  const seen = new Set<string>();
  const categories = new Set<string>();
  const counts: CsvImportCounts = { rows: rows.length, inserted: 0, updated: 0 };
  const movements:InventoryMovement[]=[];
  let highest = products.reduce((n,p) => Math.max(n,p.productNumber ?? 0),0);
  const now = Date.now();
  const supported = !limited || useShared.getState().account?.taxRateOne === true;
  // Preserve the existing sequential CSV semantics without one lookup and
  // one write per row. Validate every row before the bulk writes begin.
  for (const row of rows) {
    const old = row.ID ? byId.get(row.ID) : undefined;
    const p = makeProduct(row, old);
    if (!limited) p.productNumber = old?.productNumber ?? (highest = nextProductNumber(highest));
    assertTaxRateAvailable(p.taxRate, now, supported);
    if (limited && seen.has(p.id)) throw Error("同じIDがCSV内で重複しています");
    seen.add(p.id);
    if (limited && p.category.length > 100) throw Error("カテゴリーは100文字以下にしてください");
    if (!old && byId.has(p.id)) throw Error("同じIDの商品が登録済みです");
    if (old && !old.deleted) {
      removeIndex(names, productNameKey(old.name), old.id);
      if (old.scanCode) removeIndex(codes, old.scanCode, old.id);
    }
    if (p.scanCode && codes.has(p.scanCode)) throw Error("同じ商品コードが登録済みです");
    const key = productNameKey(p.name);
    if (names.has(key)) throw Error("同じ名前の商品が登録済みです");
    addIndex(names, key, p.id);
    if (p.scanCode) addIndex(codes, p.scanCode, p.id);
    if (p.category) categories.add(p.category);
    counts[old ? "updated" : "inserted"]++;
    p.updatedAt = Math.max(Date.now(), p.updatedAt + 1);
    p.productUpdatedAt=changedProductInfoTime(p,old);
    if(journal&&!limited){const movement=stockMovement(old,p,"csv",p.updatedAt);if(movement)movements.push(movement);}
    byId.set(p.id, p);
    changed.set(p.id, p);
  }
  return { products: [...changed.values()], categories, counts,movements };
}

export type CsvImportPreview = CsvImportCounts & { shared?: SharedCsvPreview; retry?: boolean };
export async function previewImport(data: string): Promise<CsvImportPreview> {
  const rows = parseRows(data);
  const shared = remoteId ? await previewSharedCsv(await sessionHash(data)) : undefined;
  // When a response was lost, the server may have created all the products.
  // Do not reject their names as duplicates before the server checks receipt.
  if (shared?.pending) return {
    rows: shared.pending.rows, inserted: shared.pending.inserted, updated: shared.pending.updated,
    shared, retry: true,
  };
  return { ...planImport(rows, await db.products.toArray()).counts, shared };
}

export async function importRows(data: string, preview?: CsvImportPreview) {
  if (remoteId) {
    if (!preview?.shared) throw Error("CSVを選び直して取込内容を確認してください");
    return importSharedCsv(data, preview.shared, {
      rows: preview.rows, inserted: preview.inserted, updated: preview.updated,
    });
  }
  const rows = parseRows(data, false),guard=captureLocalProductScope();
  return withCartWriteLock(db.name,()=>db.transaction("rw", db.products, db.categories,db.inventoryMovements, async () => {
    guard();
    const previous = await db.products.toArray();
    const plan = planImport(rows, previous,false,true);
    const existingCategories = new Set((await db.categories.toArray()).map((c) => c.name));
    await db.categories.bulkAdd([...plan.categories].filter((name) => !existingCategories.has(name))
      .map((name) => ({ ...stamp(crypto.randomUUID()), name })));
    await db.products.bulkPut(plan.products);
    await db.inventoryMovements.bulkAdd(plan.movements);
    guard();
    return { ...plan.counts, synced: true };
  }));
}
