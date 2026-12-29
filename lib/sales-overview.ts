import type { Sale, Item } from "./db";
import { refundMovements, returnDay } from "./refunds";

export type DailySales = { date: string; count: number; value: number; transactions: number };

// Calendar arithmetic on a date-only JST key, independent of browser timezone/DST.
export function recentSalesDays(sales: Sale[], items: Item[], today: string): DailySales[] {
  const midnight = Date.parse(today + "T00:00:00+09:00");
  const days = Array.from({length: 7}, (_, i) => ({
    date: returnDay(midnight - (6 - i) * 86400000), count: 0, value: 0, transactions: 0,
  }));
  const index = new Map(days.map(row => [row.date, row]));
  const active = new Map(sales.filter(s => !s.void).map(s => [s.id, s]));
  for (const sale of active.values()) {
    const row = index.get(returnDay(sale.createdAt));
    if (row) { row.transactions++; row.value += sale.total; }
  }
  for (const item of items) {
    const sale = active.get(item.saleId);
    const row = sale && index.get(returnDay(sale.createdAt));
    if (row) row.count += item.quantity;
  }
  for (const refund of refundMovements(sales, items)) {
    // Voided sales do not enter the overview (the app never voids an active refund).
    if (!active.has(refund.sale.id)) continue;
    const row = index.get(refund.returnDate ?? returnDay(refund.time));
    if (row) {
      row.count -= refund.items.reduce((sum, item) => sum + item.quantity, 0);
      row.value -= refund.total;
    }
  }
  return days;
}

// A signed range keeps refund-only negative days visible below the zero line.
export function dailySalesRange(days: DailySales[]) {
  const min = Math.min(0, ...days.map(row => row.value));
  const max = Math.max(0, ...days.map(row => row.value));
  const extent = Math.max(1, max - min);
  const scale = 10 ** Math.floor(Math.log10(extent));
  const step = Math.max(1, extent / scale <= 2 ? scale / 2 : extent / scale <= 5 ? scale : scale * 2);
  const low = Math.floor(min / step) * step;
  const high = Math.max(low + step, Math.ceil(max / step) * step);
  return { low, high, zero: high / (high - low) * 100 };
}
