import { z } from "zod";
import { api } from "./shared";
import { hasJapaneseName, isProductGtin, lookupProductMaster, normalizeJapanJan, type ProductMasterCandidate } from "./jan-product-master";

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
  return normalizeJapanJan(code) === code;
}

export function isJanBarcode({ code, format }: ScannedCode) {
  return ((format === "EAN13" && code.length === 13) ||
    (format === "EAN8" && code.length === 8) ||
    (format === "UPCA" && code.length === 12)) && isProductGtin(code);
}

// Product registration is restricted to Japanese JAN. Preserve the broader
// GTIN helper for existing product master consumers and stored checkout codes.
export const japanJanNotice = "日本のJANコード（8桁・13桁）のみ登録できます";
export function isJapanJanBarcode({ code, format }: ScannedCode) {
  return ((format === "EAN13" && code.length === 13) ||
    (format === "EAN8" && code.length === 8)) && isJapanJan(code);
}

// Public masters are read concurrently at product registration, never at
// checkout. Only the selected candidate may trigger one authenticated, no-web
// translation request. The original is usable if that request fails.
export async function findProductName(code: string): Promise<ProductMasterCandidate | null> {
  if (!isProductGtin(code) || !navigator.onLine) return null;
  const candidate = await lookupProductMaster(code);
  if (!candidate) return null;
  const raw = { ...candidate, name: candidate.name.slice(0, 100) };
  if (!localStorage.getItem("pos.session") || hasJapaneseName(candidate.name)) return raw;
  const translated = await api<{ productName: string; source?: string; code?: string }>(
    "productName", { code, source: candidate.source }, undefined, 12000,
  ).catch(() => null);
  const name = translated?.source === candidate.source && translated.code === code && typeof translated.productName === "string"
    ? translated.productName.trim() : "";
  return name ? { ...raw, name: name.slice(0, 100) } : raw;
}
