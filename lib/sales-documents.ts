import { day } from "./sales";
import type { Item, Sale } from "./db";
import Papa from "papaparse";

export const reportNames = [
  "売上報告書",
  "商品別売上表",
  "売上明細表",
] as const;
export type ReportName = (typeof reportNames)[number];
type Cell = string | number;
export type ReportTable = { headings: string[]; rows: Cell[][] };
export type Period = { start: string; end: string };

export function salesDocuments(sales: Sale[], items: Item[], period: Period) {
  const includes = (time: number) => {
    const date = day(time);
    return date >= period.start && date <= period.end;
  };
  const movements = sales
    .flatMap((sale) => {
      const result = [];
      if (includes(sale.createdAt))
        result.push({ sale, time: sale.createdAt, sign: 1 });
      if (sale.void && includes(sale.updatedAt))
        result.push({ sale, time: sale.updatedAt, sign: -1 });
      return result;
    })
    .sort((a, b) => a.time - b.time);
  const bySale = new Map<string, Item[]>();
  for (const item of items) {
    const list = bySale.get(item.saleId) ?? [];
    list.push(item);
    bySale.set(item.saleId, list);
  }
  const methods = new Map<string, number>();
  const products = new Map<
    string,
    [string, string, number, number, number, number]
  >();
  const details: Cell[][] = [];
  let total = 0,
    count = 0,
    quantity = 0,
    discount = 0,
    refunds = 0;
  for (const { sale, time, sign } of movements) {
    const value = sign * sale.total;
    total += value;
    discount += sign * sale.discount;
    if (sign > 0) count++;
    else refunds += sale.total;
    methods.set(sale.method, (methods.get(sale.method) ?? 0) + value);
    for (const line of bySale.get(sale.id) ?? []) {
      const units = sign * line.quantity;
      if (sign > 0) quantity += units;
      const reduction = sign * (line.price * line.quantity - line.net);
      const net = sign * line.net;
      const key = JSON.stringify([line.productId, line.name, line.price]);
      const row = products.get(key) ?? [
        line.productId,
        line.name,
        line.price,
        0,
        0,
        0,
      ];
      row[3] += units;
      row[4] += reduction;
      row[5] += net;
      products.set(key, row);
      details.push([
        sale.id,
        new Date(time).toLocaleString("ja-JP"),
        ...row.slice(0, 3),
        units,
        reduction,
        net,
        sale.method,
        sign > 0 ? "販売" : "返品",
      ]);
    }
  }
  const productHeadings = [
    "商品コード",
    "商品名",
    "販売単価",
    "販売数量",
    "値引き金額",
    "売上金額",
  ];
  return {
    売上報告書: {
      headings: ["項目", "集計値"],
      rows: [
        ["集計期間", period.start + " ～ " + period.end],
        ["売上合計", total],
        ["会計件数", count],
        ["販売点数", quantity],
        ["値引き金額", discount],
        ["返品金額", refunds],
        ...Array.from(methods, ([method, value]) => [
          "決済方法別売上（" + method + "）",
          value,
        ]),
      ],
    },
    商品別売上表: { headings: productHeadings, rows: [...products.values()] },
    売上明細表: {
      headings: [
        "取引番号",
        "会計日時",
        ...productHeadings,
        "決済方法",
        "区分",
      ],
      rows: details,
    },
  } satisfies Record<ReportName, ReportTable>;
}

export function reportCsv(table: ReportTable) {
  return new Blob(
    [
      "\ufeff",
      Papa.unparse(
        { fields: table.headings, data: table.rows },
        { escapeFormulae: true },
      ),
    ],
    { type: "text/csv;charset=utf-8" },
  );
}
