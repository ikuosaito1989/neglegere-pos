/** Respect the API's atLeast contract; clamp the gauge, not the actual label. */
export function usagePercent(value: number | null, limit: number, atLeast = false) {
  if (value === null || !Number.isSafeInteger(value) || value < 0 ||
      !Number.isSafeInteger(limit) || limit <= 0) {
    return { label: "—", ratio: undefined, ariaValue: undefined };
  }
  const numerator = BigInt(value), denominator = BigInt(limit);
  const tenths = numerator * 1000n / denominator;
  function decimal(units: bigint, scale: bigint, digits: number) {
    const integer = (units / scale).toLocaleString("ja-JP");
    const fraction = (units % scale).toString().padStart(digits, "0").replace(/0+$/, "");
    return integer + (fraction ? "." + fraction : "");
  }
  let label: string;
  if (value > 0 && tenths === 0n) {
    // A lower bound of 1 byte can be less than 0.1%; the actual amount
    // may be much higher, so never label a lower bound "less than 0.1%".
    if (atLeast) {
      const millionths = numerator * 100000000n / denominator;
      label = millionths > 0n ? decimal(millionths, 1000000n, 6) + "%以上" : "0%超";
    } else label = "0.1%未満";
  } else {
    label = decimal(tenths, 10n, 1) + "%" + (atLeast ? "以上" : "");
  }
  const ratio = Math.min(1, value / limit);
  return { label, ratio, ariaValue: Math.min(100, Number(tenths) / 10 || ratio * 100) };
}
