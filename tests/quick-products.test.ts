import {describe,it,expect} from "vitest";
import type {Product,Sale,Item} from "../lib/db";
import {rankQuickProducts,quickProductWindow,quickProductPins} from "../lib/quick-product-ranking";
const now=Date.parse("2026-12-29T12:00:00+09:00");
const id=(n:number)=>"P"+String(n).padStart(16,"0");
const product=(n:number,stock:number|null=null,deleted=false):Product=>({id:id(n),name:"商品"+n,createdAt:n,updatedAt:n,category:"",price:n*100,taxRate:0,stock,deleted});
const sale=(id:string,date:number,voided=false,refunds?:Sale["refunds"]):Sale=>({id,createdAt:date,updatedAt:now,total:100,paid:100,discount:0,method:"現金",void:voided,refunds});
const item=(key:string,tx:string,p:number,q:number,net=100,adHoc?:true):Item=>({id:key,saleId:tx,productId:id(p),name:"商品"+p,createdAt:now,updatedAt:now,taxRate:0,price:100,quantity:q,net,tracked:false,adHoc});
describe("売れ筋クイック商品",()=>{
 it("当日を含む日本時間3日間を集計し、金額でなく実販売個数・返品で順位付け",()=>{
  const {start,end}=quickProductWindow(now);
  expect(new Date(start).toISOString()).toBe("2026-12-26T15:00:00.000Z");
  expect(new Date(end).toISOString()).toBe("2026-12-29T15:00:00.000Z");
  const products=[1,2,3,4,5,6].map(n=>product(n,n===5?0:null,n===6));
  const sales=[sale("recent",start),sale("old",start-1,false,[{id:"r",createdAt:now,returnDate:"2026-12-29",restock:true,lines:[{itemId:"old2",quantity:3,net:300}]},{id:"cancel",createdAt:now,cancelledAt:now,restock:true,lines:[{itemId:"old3",quantity:4,net:400}]}]),sale("void",now,true),sale("future",end)];
  const items=[item("a","recent",1,2,99999),item("b","recent",2,8),item("c","recent",3,6),item("d","recent",4,1),item("x","recent",5,99),item("y","recent",6,99),item("adhoc","recent",4,99,100,true),item("old2","old",2,5),item("old3","old",3,4),item("v","void",4,999),item("f","future",4,100)];
  expect(rankQuickProducts(products,[],sales,items,now)).toEqual({ids:[id(3),id(2),id(1)],ranked:true});
  expect(rankQuickProducts(products,[id(4),id(1)],sales,items,now)).toEqual({ids:[id(4),id(1),id(3)],ranked:true});
 });
 it("実績なしは登録順、固定順を優先し、削除・在庫なしの固定は飛ばす",()=>{
  const products=[product(4),product(3,0),product(1),product(2),product(5,null,true)];
  expect(rankQuickProducts(products,[id(5),id(3),id(4)],[],[],now)).toEqual({ids:[id(4),id(1),id(2)],ranked:false});
  expect(quickProductPins([id(1),id(1),"bad",id(3),id(4),id(5)])).toEqual([id(1),id(3),id(4)]);
 });
});
