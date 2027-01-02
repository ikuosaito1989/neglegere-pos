// Device-local preference, never an accounting setting or a change to saved products.
import {db,captureLocalProductScope,type Product} from "./db";
import {remoteId,useShared} from "./shared";
import {captureSharedProductPreferenceScope} from "./pending-product-save";
import {isRateOneActive} from "./tax-rate";
export type LastProductTaxScope={database:string;key:string;verify:()=>void};
export const lastProductTaxKey=(scope:Pick<LastProductTaxScope,"database"|"key">)=>
  "pos.lastProductTax:"+JSON.stringify([scope.database,scope.key]);
export async function captureLastProductTaxScope():Promise<LastProductTaxScope|undefined>{
  try{
    if(remoteId)return await captureSharedProductPreferenceScope();
    const database=db.name,localGuard=captureLocalProductScope();
    return {database,key:"local",verify:()=>{
      localGuard();if(db.name!==database||useShared.getState().archived)throw Error("店舗を確認してください");
    }};
  }catch{return undefined;}
}
function available(value:unknown,time=Date.now(),rateOneSupported=!remoteId||useShared.getState().account?.taxRateOne===true):value is Product["taxRate"]{
 return value===0||value===8||value===10||value===1&&rateOneSupported&&isRateOneActive(time);
}
export function readLastProductTax(scope:LastProductTaxScope|undefined,fallback:Product["taxRate"]=10,storage?:Storage,time=Date.now(),rateOneSupported=!remoteId||useShared.getState().account?.taxRateOne===true):Product["taxRate"]{
 try{
   scope?.verify();if(!scope)return fallback;
   const rate:unknown=JSON.parse((storage??localStorage).getItem(lastProductTaxKey(scope))??"null");
   return available(rate,time,rateOneSupported)?rate:fallback;
 }catch{return fallback;}
}
export function rememberLastProductTax(scope:LastProductTaxScope|undefined,rate:Product["taxRate"],storage?:Storage){
 // Optional UI memory cannot cause a successful database write to appear failed.
 try{if(!scope||!available(rate))return;scope.verify();(storage??localStorage).setItem(lastProductTaxKey(scope),JSON.stringify(rate));}catch{}
}
