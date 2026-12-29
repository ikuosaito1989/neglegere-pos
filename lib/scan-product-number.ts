import { db, lookupProductNumber, type Product } from "./db";
import { formatProductNumber, parseProductNumber } from "./product-number";

type NumberResult = { kind: "match"; product: Product } | { kind: "missing" | "ambiguous" } | { kind: "too-long"; limit: number };

// Numbers are never reused, so a small catalogue can have large numbers.
// Read the highest *live* product via the unique product-number index. This
// runs entirely against the selected store's local database.
export async function scanProductNumberDigits(): Promise<number> {
  const highest = await db.products.orderBy("productNumber").reverse().filter(p =>
    !p.deleted && typeof p.productNumber === "number" &&
    Number.isSafeInteger(p.productNumber) && p.productNumber > 0).first();
  return Math.min(16, Math.max(3, formatProductNumber(highest?.productNumber).length));
}

// Check an exact match and longer live numbers in a single local snapshot.
// The unique numeric index limits this to prefix ranges; never load the whole
// product master. BigInt keeps the 16-digit safe-integer boundary exact.
export async function lookupScannedProductNumber(input: string, explicit = false): Promise<NumberResult> {
  const digits = input.normalize("NFKC");
  if (!/^[0-9０-９]+$/.test(input)) return { kind: "missing" };
  return db.transaction("r", db.products, async () => {
    // A sync may update the maximum after the input was displayed. Validate
    // against the same transaction snapshot as the exact and prefix lookups.
    const limit = await scanProductNumberDigits();
    if (digits.length > limit) return { kind: "too-long", limit };
    const number = parseProductNumber(digits);
    if (number === undefined) return { kind: "missing" };
    const product = await lookupProductNumber(digits);
    if (!product) return { kind: "missing" };
    if (!explicit) {
      if (digits.startsWith("0")) {
        // A printed, minimum-three-digit number such as 001 cannot be a
        // prefix of any longer printed number. An unfinished 01 is different.
        if (digits !== formatProductNumber(number)) return { kind: "ambiguous" };
      } else {
        const prefix = BigInt(number);
        const max = BigInt(Number.MAX_SAFE_INTEGER);
        const ranges: [number, number][] = [];
        for (let scale = 10n; prefix * scale <= max; scale *= 10n) {
          const end = (prefix + 1n) * scale - 1n;
          ranges.push([Number(prefix * scale), Number(end > max ? max : end)]);
        }
        if (ranges.length && await db.products.where("productNumber")
          .inAnyRange(ranges, { includeLowers: true, includeUppers: true })
          .filter(p => !p.deleted).first()) return { kind: "ambiguous" };
      }
    }
    return { kind: "match", product };
  });
}
