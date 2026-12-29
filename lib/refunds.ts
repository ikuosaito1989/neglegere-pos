import type { Item, Refund, Sale } from "./db";

const jstDate = new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Tokyo"});
export const returnDay = (time: number) =>
  jstDate.format(time);

export function activeRefunds(sale: Sale) {
  return (sale.refunds ?? []).filter(
    (refund) => refund.cancelledAt === undefined,
  );
}

export function returnedQuantity(sale: Sale, itemId: string) {
  return activeRefunds(sale).reduce(
    (total, refund) =>
      total +
      (refund.lines.find((line) => line.itemId === itemId)?.quantity ?? 0),
    0,
  );
}

export function refundLine(
  item: Item,
  returned: number,
  quantity: number,
  previous?: Refund[],
) {
  if (
    !Number.isSafeInteger(quantity) ||
    quantity < 1 ||
    returned + quantity > item.quantity
  )
    throw Error("返品できる残りの数量を確認してください");
  const cumulative = (count: number) =>
    (BigInt(item.net) * BigInt(count)) / BigInt(item.quantity);
  // Earlier cancellations may leave a different rounding remainder.
  const refunded = previous?.reduce(
    (sum, entry) =>
      sum + (entry.lines.find((line) => line.itemId === item.id)?.net ?? 0),
    0,
  );
  const net =
    refunded !== undefined && refunded !== Number(cumulative(returned))
      ? Number(
          (BigInt(item.net - refunded) * BigInt(quantity)) /
            BigInt(item.quantity - returned),
        )
      : Number(cumulative(returned + quantity) - cumulative(returned));
  return {
    itemId: item.id,
    quantity,
    net,
  };
}

export const refundTotal = (refund: Pick<Refund, "lines">) =>
  refund.lines.reduce((total, line) => total + line.net, 0);

export function refundMovements(sales: Sale[], items: Item[]) {
  const byId = new Map(items.map((item) => [item.id, item]));
  return sales.flatMap((sale) =>
    activeRefunds(sale).map((refund) => ({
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
