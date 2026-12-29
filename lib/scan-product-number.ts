import { db, lookupProductNumber, type Product } from "./db";
import { formatProductNumber, parseProductNumber } from "./product-number";

type NumberResult = { kind: "match"; product: Product } | { kind: "missing" | "ambiguous" };

// Check an exact match and longer live numbers in a single local snapshot.
// The unique numeric index limits this to prefix ranges; never load the whole
// product master. BigInt keeps the 16-digit safe-integer boundary exact.
export async function lookupScannedProductNumber(input: string, explicit = false): Promise<NumberResult> {
  const digits = input.normalize("NFKC");
  if (!/^[0-9０-９]{1,16}$/.test(input)) return { kind: "missing" };
  const number = parseProductNumber(digits);
  if (number === undefined) return { kind: "missing" };
  return db.transaction("r", db.products, async () => {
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
