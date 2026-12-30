import {csvDownloadBlob} from "./csv-download";
import { csvFormulaPrefix } from "./csv-safety";
import { refundMovements } from "./refunds";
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

export function salesDocuments(sales: Sale[], items: Item[], period: Period, weekdays?: number[]) {
  const includes = (date: string) => date >= period.start && date <= period.end;
  const originalMovements = sales.flatMap((sale) => {
    const result = [];
    if (includes(day(sale.createdAt)))
      result.push({ sale, time: sale.createdAt, sign: 1 });
    if (sale.void && includes(day(sale.updatedAt)))
      result.push({ sale, time: sale.updatedAt, sign: -1 });
    return result;
  });
  const bySale = new Map<string, Item[]>();
  for (const item of items) {
    const list = bySale.get(item.saleId) ?? [];
    list.push(item);
    bySale.set(item.saleId, list);
  }
  const movements = [
    ...originalMovements.map((entry) => ({
      ...entry,
      date: day(entry.time),
      displayDate: new Date(entry.time).toLocaleString("ja-JP"),
      items: bySale.get(entry.sale.id) ?? [],
      total: entry.sale.total,
      discount: entry.sale.discount,
    })),
    ...refundMovements(sales, items)
      .filter((entry) => includes(entry.returnDate ?? day(entry.time)))
      .map((entry) => ({
        ...entry,
        date: entry.returnDate ?? day(entry.time),
        displayDate:
          entry.returnDate?.replaceAll("-", "/") ??
          new Date(entry.time).toLocaleString("ja-JP"),
        sign: -1,
        discount: entry.items.reduce(
          (sum, line) => sum + line.price * line.quantity - line.net,
          0,
        ),
      })),
  ].sort((a, b) => a.date.localeCompare(b.date) || a.time - b.time);
  const methods = new Map<string, number>();
  const products = new Map<
    string,
    [string, string, number, number, number, number, number]
  >();
  const details: Cell[][] = [];
  let total = 0,
    count = 0,
    quantity = 0,
    discount = 0,
    refunds = 0;
  for (const {
    sale,
    date,
    displayDate,
    sign,
    items: lines,
    total: amount,
    discount: reduction,
  } of movements) {
    const value = sign * amount;
    total += value;
    if (weekdays) weekdays[new Date(date + "T12:00:00").getDay()] += value;
    discount += sign * reduction;
    if (sign > 0) count++;
    else refunds += amount;
    methods.set(sale.method, (methods.get(sale.method) ?? 0) + value);
    for (const line of lines) {
      const units = sign * line.quantity;
      if (sign > 0) quantity += units;
      const reduction = sign * (line.price * line.quantity - line.net);
      const net = sign * line.net;
      const rate = line.taxRate ?? 0;
      const key = JSON.stringify([line.productId, line.name, line.price, rate]);
      const row = products.get(key) ?? [
        line.productId,
        line.name,
        line.price,
        0,
        0,
        0,
        rate,
      ];
      row[3] += units;
      row[4] += reduction;
      row[5] += net;
      products.set(key, row);
      details.push([
        sale.id,
        displayDate,
        ...row.slice(0, 3),
        units,
        reduction,
        net,
        rate,
        sale.method,
        sign > 0 ? "販売" : "返品",
        line.cost ?? "",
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
    "税率（％）",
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
        "会計日時・返品日",
        ...productHeadings,
        "決済方法",
        "区分",
        "販売時原価（単価）",
      ],
      rows: details,
    },
  } satisfies Record<ReportName, ReportTable>;
}

// Only the internal sales-detail CSV gets these columns. The existing PDF
// and customer receipt paths deliberately keep their original content.
export function salesDetailCsvTable(table: ReportTable, sales: Sale[]): ReportTable {
  const byId = new Map(sales.map(sale => [sale.id, sale]));
  return {
    headings: [...table.headings, "会計メモ", "値引き理由", "担当者"],
    rows: table.rows.map(row => {
      const sale = byId.get(String(row[0]));
      return [...row, sale?.memo ?? "", sale?.discountReason ?? "", sale?.cashier ?? ""];
    }),
  };
}

export function reportCsv(table: ReportTable) {
  return new Blob(
    [
      "\ufeff",
      Papa.unparse(
        { fields: table.headings, data: table.rows },
        { escapeFormulae: csvFormulaPrefix },
      ),
    ],
    { type: "text/csv;charset=utf-8" },
  );
}

export function reportCsvAsync(table:ReportTable){return csvDownloadBlob(table.headings,table.rows);}
