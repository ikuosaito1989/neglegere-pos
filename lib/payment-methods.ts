import { paymentQr, type PaymentQr } from "./db";

// These are independent manual payment records and require no QR image.
const builtinMethods = ["現金","クレジットカード","その他"] as const;
export function isBuiltinPaymentMethod(id:string) {
  return builtinMethods.some(method=>method===id);
}
type MethodChoice={id:string;label:string;qr?:PaymentQr};
export function paymentMethodChoices(rows:readonly PaymentQr[]):MethodChoice[]{
  const available:MethodChoice[]=[];
  const seen=new Set<string>(builtinMethods);
  for(const row of rows){
    // Only an actual saved, valid image can introduce a QR payment method.
    // Never synthesize the generic QR option or shadow a cash/manual record.
    const valid=paymentQr.safeParse(row);
    if(!valid.success||seen.has(valid.data.id))continue;
    seen.add(valid.data.id);
    available.push({id:valid.data.id,label:valid.data.name,qr:valid.data});
  }
  return [{id:"現金",label:"現金"},...available,{id:"クレジットカード",label:"クレジットカード"},{id:"その他",label:"その他"}];
}
export function samePaymentMethod(current:PaymentQr|undefined,selected:PaymentQr){
  return Boolean(current&&paymentQr.safeParse(current).success&&current.id===selected.id&&current.name===selected.name&&current.src===selected.src);
}
export class PaymentMethodUnavailableError extends Error{
  constructor(){super("決済QRの設定が変わりました。お支払い方法を選び直してください。");this.name="PaymentMethodUnavailableError";}
}
