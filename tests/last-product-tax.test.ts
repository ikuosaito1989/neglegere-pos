import {test,expect} from "vitest";
import {lastProductTaxKey,readLastProductTax,rememberLastProductTax,type LastProductTaxScope} from "../lib/last-product-tax";
import {rateOneStart,rateOneEnd} from "../lib/tax-rate";
function storage():Storage{const map=new Map<string,string>();return {get length(){return map.size;},clear:()=>map.clear(),getItem:k=>map.get(k)??null,setItem:(k,v)=>{map.set(k,v);},key:i=>Array.from(map.keys())[i]??null,removeItem:k=>{map.delete(k);}};}
test("new-product tax preference isolates database and actor, rejects stale guard and malformed storage",()=>{
 const data=storage(),a={database:"A",key:"local",verify:()=>{}},b={database:"B",key:"local",verify:()=>{}},other={database:"A",key:"other-actor",verify:()=>{}};
 expect(readLastProductTax(a,10,data)).toBe(10);
 rememberLastProductTax(a,8,data);expect(readLastProductTax(a,10,data)).toBe(8);
 expect(readLastProductTax(b,10,data)).toBe(10);expect(readLastProductTax(other,10,data)).toBe(10);
 const stale:LastProductTaxScope={...a,verify:()=>{throw Error("stale");}};
 rememberLastProductTax(stale,0,data);expect(readLastProductTax(a,10,data)).toBe(8);
 expect(readLastProductTax(stale,10,data)).toBe(10);
 data.setItem(lastProductTaxKey(a),'"8"');expect(readLastProductTax(a,10,data)).toBe(10);
 rememberLastProductTax(a,0,data);expect(readLastProductTax(a,10,data)).toBe(0);
});
test("stored 1% is usable only during the actual supported JST period",()=>{
 const data=storage(),scope={database:"A",key:"owner",verify:()=>{}};
 data.setItem(lastProductTaxKey(scope),"1");
 expect(readLastProductTax(scope,10,data,rateOneStart-1,true)).toBe(10);
 expect(readLastProductTax(scope,10,data,rateOneStart,true)).toBe(1);
 expect(readLastProductTax(scope,10,data,rateOneStart,false)).toBe(10);
 expect(readLastProductTax(scope,10,data,rateOneEnd,true)).toBe(10);
});
