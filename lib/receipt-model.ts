import {validShopName,shopNameStorageLimit} from "./shop-name";
import { z } from "zod";
import type { Item, Sale } from "./db";
import { activeRefunds } from "./refunds";
const textField=(max:number)=>z.string().trim().max(max).refine(v=>!/[\u0000-\u001f\u007f]/.test(v),"改行や制御文字は使用できません");
export const receiptFields=z.object({
  kind:z.enum(["receipt","itemized"]),recipient:textField(100),purpose:textField(100),
  issuer:textField(shopNameStorageLimit).refine(v=>!!v&&(v.length<=100||validShopName(v)),"発行者名を入力してください"),address:textField(180),phone:textField(40),
  registration:textField(14).refine(v=>!v||/^T[0-9]{13}$/.test(v),"登録番号はTと13桁の数字です")
});
export type ReceiptFields=z.infer<typeof receiptFields>;
export const defaultReceiptFields=(issuer:string):ReceiptFields=>({kind:"receipt",recipient:"",purpose:"商品代として",issuer,address:"",phone:"",registration:""});
export const receiptRecord=z.object({saleId:z.string().min(1).max(100),firstIssueId:z.uuid(),issuedAt:z.int().nonnegative(),fields:receiptFields,scope:z.string().max(100)});
export type ReceiptRecord=z.infer<typeof receiptRecord>;
export type ReceiptSnapshot={sale:Sale;items:Item[];storeName:string;issuedAt?:number;fields?:ReceiptFields;reissued?:boolean};
export function checkReceiptSale(sale:Sale|undefined,items:Item[]){
 if(!sale||sale.void||activeRefunds(sale).length)throw Error("取消・返品済みの取引は領収書を発行できません");
 if(!items.length||items.some(l=>l.saleId!==sale.id||![l.quantity,l.net,l.price].every(Number.isSafeInteger)||l.quantity<1||l.net<0||l.price<0||l.net>l.price*l.quantity||![0,1,8,10].includes(l.taxRate??0))||
 ![sale.total,sale.paid,sale.discount].every(Number.isSafeInteger)||sale.total<0||sale.discount<0||sale.paid<sale.total||
 items.reduce((n,l)=>n+l.net,0)!==sale.total||items.reduce((n,l)=>n+l.price*l.quantity,0)-sale.discount!==sale.total)throw Error("確定済み会計の明細を確認できません");
 return sale;
}
export function receiptBreakdown(items:Pick<Item,"taxRate"|"net">[]){
 const amounts=new Map<number,number>();
 for(const l of items)amounts.set(l.taxRate??0,(amounts.get(l.taxRate??0)??0)+l.net);
 return [...amounts].sort(([a],[b])=>b-a).map(([rate,value])=>({rate,value,tax:Number(BigInt(value)*BigInt(rate)/BigInt(100+rate))}));
}
export const receiptDate=(at:number)=>new Date(at).toLocaleDateString("ja-JP",{dateStyle:"long",timeZone:"Asia/Tokyo"});
export function receiptContent(fields:ReceiptFields){
 const v=receiptFields.parse(fields);
 return JSON.stringify([v.kind,v.recipient,v.purpose,v.issuer,v.address,v.phone,v.registration]);
}
export async function receiptContentHash(saleId:string,fields:ReceiptFields){
 const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(["pos-receipt-v1",saleId,receiptContent(fields)])));
 return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("");
}
