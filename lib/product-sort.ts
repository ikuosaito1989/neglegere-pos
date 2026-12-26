import type { Product } from "./db";

export const productSortOptions = [
  ["updated-new", "更新日（新）"],
  ["updated-old", "更新日（旧）"],
  ["created-new", "登録日（新）"],
  ["created-old", "登録日（旧）"],
  ["name-asc", "名前順"],
  ["name-desc", "名前逆順"],
  ["price-asc", "安い順"],
  ["price-desc", "高い順"],
] as const;

export type ProductSort = (typeof productSortOptions)[number][0];

const names = new Intl.Collator("ja", { numeric: true, sensitivity: "base" });

export function sortProducts(products: Product[], order: ProductSort) {
  return [...products].sort((a, b) => {
    let comparison: number;
    switch (order) {
      case "updated-new": comparison = b.updatedAt - a.updatedAt; break;
      case "updated-old": comparison = a.updatedAt - b.updatedAt; break;
      case "created-new": comparison = b.createdAt - a.createdAt; break;
      case "created-old": comparison = a.createdAt - b.createdAt; break;
      case "name-asc": comparison = names.compare(a.name, b.name); break;
      case "name-desc": comparison = names.compare(b.name, a.name); break;
      // price is the exact amount displayed on the product row (already
      // including tax when configured). Do not add the tax rate again.
      case "price-asc": comparison = a.price - b.price; break;
      case "price-desc": comparison = b.price - a.price; break;
    }
    return comparison || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  });
}
