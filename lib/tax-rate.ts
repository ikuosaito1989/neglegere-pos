// The reduced food tax option is selectable only during the JST tax period.
// Stored sale/item/product schemas accept historical values independently.
export const rateOneStart = Date.UTC(2027, 2, 31, 15);
export const rateOneEnd = Date.UTC(2029, 2, 31, 15);
export const rateOnePeriod = "2027年4月1日〜2029年3月31日（日本時間）";
export function isRateOneActive(time = Date.now()) {
  return time >= rateOneStart && time < rateOneEnd;
}
export function assertTaxRateAvailable(rate: number, time = Date.now(), supported = true) {
  if (rate !== 1) return;
  if (!supported) throw Error("1％の税率に対応している共有店舗で再接続してください");
  if (!isRateOneActive(time))
    throw Error(`1％の税率は${rateOnePeriod}のみ利用できます。商品の税率を確認してください`);
}
