// Keep the stored legacy names readable. Apply the limit only when a name is created or changed.
// A generous storage bound protects unbounded combining-mark sequences.
export const shopNameError="店舗名は1〜20文字で入力してください";
export const shopNameStorageLimit=512;
export function shopNameLength(name:string) {
  return [...new Intl.Segmenter("ja",{granularity:"grapheme"}).segment(name.trim())].length;
}
export function validShopName(value:string,previous?:string) {
  const name=value.trim();
  if(previous!==undefined&&name===previous)return true;
  return name.length<=shopNameStorageLimit&&shopNameLength(name)>=1&&shopNameLength(name)<=20&&!/[\u0000-\u001f\u007f]/.test(name);
}
export function assertShopName(value:string,previous?:string) {
  if(!validShopName(value,previous))throw Error(shopNameError);
  return value.trim();
}
