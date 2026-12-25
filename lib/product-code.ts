import { z } from "zod";
import { api } from "./shared";
import { hasJapaneseName, isGtin, isProductGtin, lookupProductMaster, normalizeJapanJan, type ProductMasterCandidate } from "./jan-product-master";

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

// Register valid EAN/UPC regardless of country, but do not look up restricted codes.
export const registrationBarcodeNotice = "有効な商品バーコード（JAN・EAN・UPC）のみ登録できます";

// GS1 General Specifications: UPC-E is a zero-suppressed GTIN-12.
export function expandUpce(code: string) {
  if (!/^[01][0-9]{7}$/.test(code)) return null;
  const [ns, a, b, c, d, e, f, check] = code;
  const expanded = Number(f) <= 2 ? `${ns}${a}${b}${f}0000${c}${d}${e}${check}` :
    f === "3" ? `${ns}${a}${b}${c}00000${d}${e}${check}` :
    f === "4" ? `${ns}${a}${b}${c}${d}00000${e}${check}` :
    `${ns}${a}${b}${c}${d}${e}0000${f}${check}`;
  return isGtin(expanded) ? expanded : null;
}

function upceKey(code: string) {
  const compressed = expandUpce(code);
  if (compressed) return compressed;
  // ZXing emits zero-padded GTIN-13 text for UPC-E. Preserve that value
  // for compatibility with checkout, verifying zero-suppressibility.
  const upca = code.length === 13 && code.startsWith("0") ? code.slice(1) : code;
  const suppressible = /^[01](?:\d{2}[012]0{4}\d{4}|\d{3}0{5}\d{3}|\d{4}0{5}\d{2}|\d{5}0{4}[5-9]\d)$/.test(upca);
  return suppressible && isGtin(upca) ? code : null;
}

export function isRegistrationBarcode({ code, format }: ScannedCode) {
  if (format === "UPCE") return Boolean(upceKey(code));
  return ((format === "EAN13" && code.length === 13) ||
    (format === "EAN8" && code.length === 8) ||
    (format === "UPCA" && code.length === 12)) && isGtin(code);
}

export function isRegistrationCodeText(code: string) {
  return (code.length !== 14 && isGtin(code)) || Boolean(expandUpce(code));
}

// GS1 RCN-8 starts 0/2. RCN-13 uses 02/20–29; 04 and 0001–0007
// are company-internal ranges. Classify UPC-A/UPC-E with implied leading zero.
export function registrationMasterKey(value: ScannedCode): string | null {
  if (!isRegistrationBarcode(value)) return null;
  const code = value.format === "UPCE" ? upceKey(value.code)! : value.code;
  if (!isProductGtin(code)) return null;
  if (code.length === 8) return /^[02]/.test(code) ? null : code;
  const ean13 = code.length === 12 ? "0" + code : code;
  if (/^(?:02|04|2[0-9]|000[1-7])/.test(ean13)) return null;
  return code;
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
