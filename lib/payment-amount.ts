// Accept yen as a whole integer. Do not silently strip signs or decimal
// separators (which could turn a mistyped payment amount into a valid sale).
export function parseAdjustedAmount(value: string, subtotal: number) {
  const normalized = value.trim().normalize("NFKC");
  if (!/^(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)$/.test(normalized)) return undefined;
  const amount = Number(normalized.replaceAll(",", ""));
  return Number.isSafeInteger(amount) && amount >= 0 && Number.isSafeInteger(subtotal) &&
    subtotal >= 0 && amount <= subtotal ? amount : undefined;
}
