import { z } from "zod";

export const productCost = z.number().int().nonnegative().max(99999999).nullable().optional();
export const maxProductMemoLength = 300;
export const productMemo = z.string()
  .refine(value => [...value].length <= maxProductMemoLength, "メモは300文字以内にしてください")
  .refine(value => [...value].every(character => {
    const code = character.charCodeAt(0);
    return code >= 32 && code !== 127 || code === 9 || code === 10 || code === 13;
  }), "メモに使用できない文字が含まれています")
  .optional();

export function parseProductCost(value: string) {
  if (value === "") return null;
  if (!/^[0-9]{1,8}$/.test(value)) throw Error("原価は0〜99,999,999円の整数で入力してください");
  return Number(value);
}

export function productMargins(price: number, cost: number | null | undefined) {
  if (cost == null || !Number.isSafeInteger(price) || price < 0) return undefined;
  return {
    gross: price - cost,
    costRate: price > 0 ? cost / price * 100 : null,
    grossRate: price > 0 ? (price - cost) / price * 100 : null,
  };
}
