// Numbers are independent of the internal ID/JAN and never reused on deletion.
export function parseProductNumber(value: string): number | undefined {
  const text = value.normalize("NFKC").trim();
  if (!/^[0-9]{1,16}$/.test(text)) return undefined;
  const n = Number(text);
  return Number.isSafeInteger(n) && n > 0 ? n : undefined;
}
export function formatProductNumber(n?: number) {
  return n === undefined ? "" : String(n).padStart(3, "0");
}
export function nextProductNumber(highest = 0) {
  if (!Number.isSafeInteger(highest) || highest < 0 || highest >= Number.MAX_SAFE_INTEGER)
    throw Error("商品番号の上限に達しました");
  return highest + 1;
}
export function assignProductNumbers<T extends { id: string; createdAt: number; productNumber?: number }>(products: T[]) {
  const seen = new Set<number>();
  let highest = 0;
  for (const product of products) {
    const n = product.productNumber;
    if (n === undefined) continue;
    if (!Number.isSafeInteger(n) || n <= 0 || seen.has(n)) throw Error("商品番号が重複または不正です");
    seen.add(n);
    highest = Math.max(highest, n);
  }
  for (const product of [...products].sort((a,b) => a.createdAt-b.createdAt || a.id.localeCompare(b.id))) {
    if (product.productNumber === undefined) product.productNumber = highest = nextProductNumber(highest);
  }
  return products;
}
