import { db, stamp, type Item, type Sale } from "./db";
import { verifiedCartPreferenceScope, type CartPreferenceScope } from "./cart-drafts";
import { useShared } from "./shared";
import { quickProductPins, quickProductWindow, rankQuickProducts, QUICK_PRODUCT_LIMIT } from "./quick-product-ranking";

function key(scope: CartPreferenceScope) {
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
}> {
  const scope = await verifiedCartPreferenceScope();
  const readSales = salesAllowed(scope);
  const now = Date.now();
  const window = quickProductWindow(now);
  const tables = readSales ? [db.products, db.settings, db.sales, db.saleItems] : [db.products, db.settings];
  const result = await db.transaction("r", tables, async () => {
    scope.verify();
    const products = await db.products.filter(p => !p.deleted).toArray();
    const catalog = new Set(products.map(p => p.id));
    const pins = parsePins((await db.settings.get(key(scope)))?.name).filter(id => catalog.has(id));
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
    return { pins, ...rankQuickProducts(products,pins,sales,items,now) };
  });
  scope.verify();
  return { scope, ...result };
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
    const id = key(scope);
    const old = await db.settings.get(id);
    const row = { ...(old ?? stamp(id)), updatedAt: Date.now(), name: JSON.stringify(pins) };
    if(!quickPinsEditable(scope)) throw Error("店舗と通信状況を確認してください");
    await db.settings.put(row);
    scope.verify();
  });
}
