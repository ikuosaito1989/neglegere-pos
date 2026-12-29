import type { Item, Product, Sale } from "./db";
import { activeRefunds, returnDay } from "./refunds";

export const QUICK_PRODUCT_LIMIT = 3;
const productId = /^P[0-9A-F]{16}$/;

export function quickProductPins(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((id): id is string => typeof id === "string" && productId.test(id)))].slice(0, QUICK_PRODUCT_LIMIT);
}

export function quickProductWindow(now: number) {
  // Calendar days in Japan, not rolling 72 hours or the device's local zone.
  const today = returnDay(now);
  const midnight = Date.parse(today + "T00:00:00+09:00");
  const start = midnight - 2 * 86_400_000;
  const end = midnight + 86_400_000;
  return { start, end, firstDay: returnDay(start), lastDay: today };
}

function registrationOrder(a: Product, b: Product) {
  return a.createdAt - b.createdAt ||
    (a.productNumber ?? Number.MAX_SAFE_INTEGER) - (b.productNumber ?? Number.MAX_SAFE_INTEGER) ||
    a.id.localeCompare(b.id);
}

export function rankQuickProducts(products: Product[], pins: string[], sales: Sale[], items: Item[], now: number) {
  const eligible = products.filter(p => !p.deleted && (p.stock === null || p.stock > 0)).sort(registrationOrder);
  const catalog = new Map(eligible.map(p => [p.id, p]));
  const range = quickProductWindow(now);
  const active = new Map(sales.filter(sale => !sale.void).map(sale => [sale.id, sale]));
  const lines = new Map(items.filter(item => !item.adHoc && catalog.has(item.productId)).map(item => [item.id, item]));
  const counts = new Map<string, number>();
  const move = (id: string, quantity: number) => counts.set(id, (counts.get(id) ?? 0) + quantity);
  for (const item of lines.values()) {
    const sale = active.get(item.saleId);
    if (sale && sale.createdAt >= range.start && sale.createdAt < range.end) move(item.productId, item.quantity);
  }
  // Refund movements count on their own accounting date, even for a sale that
  // predates the window; cancelled refunds are excluded just as in reports.
  for (const sale of active.values()) {
    for (const refund of activeRefunds(sale)) {
      const date = refund.returnDate ?? returnDay(refund.createdAt);
      if (date < range.firstDay || date > range.lastDay) continue;
      for (const line of refund.lines) {
        const item = lines.get(line.itemId);
        if (item?.saleId === sale.id) move(item.productId, -line.quantity);
      }
    }
  }
  const pinned = quickProductPins(pins).filter(id => catalog.has(id));
  const top = eligible.filter(p => !pinned.includes(p.id) && (counts.get(p.id) ?? 0) > 0)
    .sort((a,b) => (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0) || registrationOrder(a,b))
    .map(p => p.id);
  const ids = [...new Set([...pinned, ...top, ...eligible.map(p => p.id)])].slice(0, QUICK_PRODUCT_LIMIT);
  return { ids, ranked: top.some(id => ids.includes(id)) };
}
