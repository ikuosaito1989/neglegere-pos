import { z } from "zod";
import { api } from "./shared";

export type ScannedCode = { code: string; format: string };

export const isInternalCode = (code: string) => /^P[0-9A-F]{16}$/.test(code);

export const scanCodeSchema = z.string().min(1).max(100).refine(
  (code) =>
    !!code.trim() &&
    !isInternalCode(code) &&
    [...code].every((char) => char.charCodeAt(0) >= 32 && char.charCodeAt(0) !== 127),
  "有効な商品コードを読み取ってください",
);

export function isJapanJan(code: string) {
  if (!/^(?:45|49)(?:[0-9]{6}|[0-9]{11})$/.test(code)) return false;
  const sum = [...code.slice(0, -1)].reverse().reduce(
    (value, digit, i) => value + Number(digit) * (i % 2 === 0 ? 3 : 1),
    0,
  );
  return (10 - sum % 10) % 10 === Number(code.at(-1));
}

export function isJanBarcode({ code, format }: ScannedCode) {
  return ["EAN13", "EAN8"].includes(format) && isJapanJan(code);
}

const masterRows = z.array(z.object({ code: z.string(), product_name: z.string() }));

// 無料・オフライン利用を維持。認証済みの利用者のみ非公開のAI変換を使用する。
export async function findProductName(code: string) {
  if (!isJapanJan(code) || !navigator.onLine) return "";
  if (localStorage.getItem("pos.session")) {
    const result = await api<{ productName: string }>("productName", { code });
    return typeof result.productName === "string" ? result.productName.trim().slice(0, 100) : "";
  }
  const response = await fetch(
    "https://opendata.neglegere.com/v1/open-facts-jan/by-key/" + encodeURIComponent(code),
    { credentials: "omit", signal: AbortSignal.timeout(5000) },
  );
  if (!response.ok) return "";
  const rows = masterRows.safeParse(await response.json());
  if (!rows.success || rows.data.some((row) => row.code !== code)) return "";
  return rows.data.find((row) => row.product_name.trim())?.product_name.trim().slice(0, 100) ?? "";
}
