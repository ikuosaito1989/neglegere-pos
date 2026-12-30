import { db, stamp, type Product, type Item, type Sale } from "./db";
import { verifiedCartPreferenceScope, type CartPreferenceScope } from "./cart-drafts";
import { useShared } from "./shared";
import { quickProductPins, quickProductWindow, rankQuickProducts, QUICK_PRODUCT_LIMIT } from "./quick-product-ranking";

export function quickPinsKey(scope: CartPreferenceScope) {
  // Each database already belongs to exactly one shop. Shared settings are
  // additionally scoped to the verified actor/session and role, without secrets.
  return "quick-product-pins-v1" + (scope.store ? ":" + scope.key : "");
}

function salesAllowed(scope: CartPreferenceScope) {
  if (!scope.store) return true;
  const state = useShared.getState();
  return Boolean(scope.role !== "cashier" && state.active?.id === scope.store &&
    state.active.role === scope.role && !state.offline && !state.error && navigator.onLine &&
    state.account?.stores.some(store => store.id === scope.store && store.role === scope.role));
}

export function quickPinsEditable(scope: CartPreferenceScope) {
  try { scope.verify(); } catch { return false; }
  if (!scope.store) return true;
  const state = useShared.getState();
  return Boolean(state.active?.id === scope.store && state.active.role === scope.role &&
    !state.offline && !state.error && !state.pendingCount && navigator.onLine);
}

function parsePins(text?: string) {
  try { return quickProductPins(JSON.parse(text ?? "[]")); } catch { return []; }
}

export type QuickSelection = Awaited<ReturnType<typeof readQuickSelection>>;

export async function readQuickSelection(): Promise<{
  scope: CartPreferenceScope;
  ids: string[];
  pins: string[];
  ranked: boolean;
  // Keep the 3 image payloads in the prepared snapshot (no extra image read on mount).
  images: Record<string, string>;
  products:Product[];
  day: string;
  catalogVersion: number;
  salesReadable: boolean;
  firstStatus?:{sales:number;products:number;holds:number;pending:number;key:string};
}> {
  const scope = await verifiedCartPreferenceScope();
  const readSales = salesAllowed(scope);
  const catalogVersion = useShared.getState().catalogVersion;
  const now = Date.now();
  const window = quickProductWindow(now);
  const tables = readSales ? [db.products, db.settings, db.sales, db.saleItems, db.productImages,db.cartDrafts,db.pendingSales] : [db.products, db.settings, db.productImages];
  const result = await db.transaction("r", tables, async () => {
    scope.verify();
    const savedPins=parsePins((await db.settings.get(quickPinsKey(scope)))?.name);
    const pinned=(await db.products.bulkGet(savedPins)).filter((p):p is Product=>Boolean(p&&!p.deleted));
    const pins=savedPins.filter(id=>pinned.some(p=>p.id===id));
    let sales: Sale[] = [];
    let items: Item[] = [];
    if (readSales && salesAllowed(scope)) {
      // Restrict reads to recent sales or sales touched by a recent refund.
      // No history rows are read for cashier or disconnected shared scopes.
      const [recent, updated] = await Promise.all([
        db.sales.where("createdAt").between(window.start,window.end,true,false).toArray(),
        db.sales.where("updatedAt").aboveOrEqual(window.start).toArray(),
      ]);
      sales = [...new Map([...recent,...updated].map(s => [s.id,s])).values()];
      scope.verify();
      if (!salesAllowed(scope)) throw Error("店舗の閲覧権限が変更されました");
      if (sales.length) items = await db.saleItems.where("saleId").anyOf(sales.map(s => s.id)).toArray();
    }
    scope.verify();
    if (readSales && !salesAllowed(scope)) throw Error("店舗の閲覧権限が変更されました");
    // A rank can only select sold/returned candidates, pinned products, and
    // the first eligible registration fallback. No duplicate catalog read.
    const eligible=(p:Product)=>!p.deleted&&(p.stock===null||p.stock>0);
    let fallback:Product[];
    const [count,numbered]=await Promise.all([db.products.count(),db.products.orderBy("[createdAt+productNumber]").count()]);
    if(count===numbered){
      fallback=await db.products.orderBy("[createdAt+productNumber]").filter(eligible).limit(QUICK_PRODUCT_LIMIT).toArray();
    }else{
      // Old unnumbered rows are still ordered by createdAt, number, ID as
      // before. Include the boundary timestamp to resolve ties correctly.
      fallback=await db.products.orderBy("createdAt").filter(eligible).limit(QUICK_PRODUCT_LIMIT).toArray();
      if(fallback.length===QUICK_PRODUCT_LIMIT){
        const tied=await db.products.where("createdAt").equals(fallback[fallback.length-1].createdAt).filter(eligible).toArray();
        for(const row of tied)fallback.push(row);
      }
    }
    const candidates=new Map([...pinned,...fallback].map(p=>[p.id,p]));
    const ids=[...new Set(items.filter(row=>!row.adHoc).map(row=>row.productId))].filter(id=>!candidates.has(id));
    for(let start=0;start<ids.length;start+=500){
      const rows=await db.products.bulkGet(ids.slice(start,start+500));
      for(const row of rows)if(row)candidates.set(row.id,row);
    }
    const ranking = rankQuickProducts([...candidates.values()],pins,sales,items,now);
    const photos = await db.productImages.bulkGet(ranking.ids);
    // Know the first-use state before mounting register content. The same
    // authorized read also reserves illustration geometry on the first paint.
    const firstStatus=readSales?await (async()=>{
      const sales=await db.sales.count();if(sales)return {sales,products:0,holds:0,pending:0,key:scope.key};
      const [products,holds,pending]=await Promise.all([db.products.filter(p=>!p.deleted).limit(1).count(),db.cartDrafts.where("scope").equals(scope.key).filter(row=>row.status==="held"||Boolean(row.payment)).count(),db.pendingSales.count()]);
      return {sales,products,holds,pending,key:scope.key};
    })():undefined;
    return { pins, ...ranking,firstStatus, products:ranking.ids.map(id=>candidates.get(id)).filter((p):p is Product=>Boolean(p)), images: Object.fromEntries(photos.filter(photo => photo !== undefined).map(photo => [photo.id, photo.src])) };
  });
  scope.verify();
  if (readSales !== salesAllowed(scope) || window.lastDay !== quickProductWindow(Date.now()).lastDay) throw Error("店舗データを読み直してください");
  return { scope, ...result, day: window.lastDay, catalogVersion, salesReadable: readSales };
}

// A prepared result may only be reused for a new visit if it still belongs to
// the current verified account/store/role, catalog and JST accounting day.
// A mounted register may keep the order for the ongoing checkout, but may
// never retain a privileged ranking after authentication or connectivity loss.
export function quickSelectionMayDisplay(selection: QuickSelection) {
  try {
    selection.scope.verify();
    return !selection.salesReadable || salesAllowed(selection.scope);
  } catch { return false; }
}

export function quickPreparationCurrent(selection: QuickSelection, day = quickProductWindow(Date.now()).lastDay) {
  return quickSelectionMayDisplay(selection) &&
    selection.salesReadable === salesAllowed(selection.scope) &&
    selection.day === day;
}

export async function saveQuickPins(scope: CartPreferenceScope, input: string[]) {
  const pins = quickProductPins(input);
  if(input.length > QUICK_PRODUCT_LIMIT || pins.length !== input.length)
    throw Error("固定できる商品は3件までです");
  if(!quickPinsEditable(scope)) throw Error("店舗と通信状況を確認してください");
  return db.transaction("rw", db.settings, db.products, async () => {
    if(!quickPinsEditable(scope)) throw Error("店舗と通信状況を確認してください");
    const products = await db.products.bulkGet(pins);
    if(products.some(p=>!p||p.deleted)) throw Error("商品一覧が変更されました");
    const id = quickPinsKey(scope);
    const old = await db.settings.get(id);
    const row = { ...(old ?? stamp(id)), updatedAt: Date.now(), name: JSON.stringify(pins) };
    if(!quickPinsEditable(scope)) throw Error("店舗と通信状況を確認してください");
    await db.settings.put(row);
    scope.verify();
  });
}
