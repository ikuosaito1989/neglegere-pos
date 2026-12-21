import type { Item, Refund, Sale } from "./db";

export const returnDay = (time: number) =>
  new Date(time).toLocaleDateString("sv-SE", { timeZone: "Asia/Tokyo" });

export function returnedQuantity(sale: Sale, itemId: string) {
  return (sale.refunds ?? []).reduce(
    (total, refund) =>
      total +
      (refund.lines.find((line) => line.itemId === itemId)?.quantity ?? 0),
    0,
  );
}

export function refundLine(item: Item, returned: number, quantity: number) {
  if (
    !Number.isSafeInteger(quantity) ||
    quantity < 1 ||
    returned + quantity > item.quantity
  )
    throw Error("返品できる残りの数量を確認してください");
  const cumulative = (count: number) =>
    (BigInt(item.net) * BigInt(count)) / BigInt(item.quantity);
  return {
    itemId: item.id,
    quantity,
    net: Number(cumulative(returned + quantity) - cumulative(returned)),
  };
}

export const refundTotal = (refund: Pick<Refund, "lines">) =>
  refund.lines.reduce((total, line) => total + line.net, 0);

export function refundMovements(sales: Sale[], items: Item[]) {
  const byId = new Map(items.map((item) => [item.id, item]));
  return sales.flatMap((sale) =>
    (sale.refunds ?? []).map((refund) => ({
      sale,
      time: refund.createdAt,
      returnDate: refund.returnDate,
      items: refund.lines.flatMap((line) => {
        const item = byId.get(line.itemId);
        return item
          ? [{ ...item, quantity: line.quantity, net: line.net }]
          : [];
      }),
      total: refundTotal(refund),
    })),
  );
}
