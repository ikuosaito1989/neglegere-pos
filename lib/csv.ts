import Papa from "papaparse";
import { db, blank, save, type Product } from "./db";
import { download } from "./store";
export const csv = (rows: object[]) =>
  Papa.unparse(rows, { escapeFormulae: true });
export function exportRows(rows: object[], name: string) {
  download(
    new Blob(["\ufeff", csv(rows)], { type: "text/csv;charset=utf-8" }),
    name + ".csv",
  );
}
export const productRows = (products: Product[]) =>
  products.map((p) => ({
    商品名: p.name,
    価格: p.price,
    在庫: p.stock ?? "",
    カテゴリー: p.category,
    ID: p.id,
    読取コード: p.scanCode ?? "",
    税率: p.taxRate ?? 0,
  }));
export async function importRows(data: string) {
  const {
    data: rows,
    errors,
    meta,
  } = Papa.parse<Record<string, string>>(data, {
    header: true,
    skipEmptyLines: "greedy",
  });
  if (errors.length || !rows.length || !meta.fields?.includes("商品名"))
    throw Error("CSVの見出しと列数を確認してください");
  await db.transaction(
    "rw",
    db.products,
    db.productImages,
    db.categories,
    async () => {
      for (const r of rows) {
        if (!/^\d+$/.test(r.価格) || !/^\d*$/.test(r.在庫 ?? ""))
          throw Error("価格・在庫は半角整数を指定してください");
        const old = r.ID ? await db.products.get(r.ID) : undefined;
        const base = old ?? blank();
        await save(
          {
            ...base,
            ...(r.ID ? { id: r.ID } : {}),
            deleted: false,
            ...(r.読取コード !== undefined ? { scanCode: r.読取コード || null } : {}),
            name: r.商品名,
            price: Number(r.価格),
            taxRate: (r.税率 === undefined ? base.taxRate ?? 0 : Number(r.税率)) as 0 | 8 | 10,
            stock: r.在庫 === "" ? null : Number(r.在庫 ?? 1),
            category: r.カテゴリー ?? "",
          },
          !!old,
        );
      }
    },
  );
}
