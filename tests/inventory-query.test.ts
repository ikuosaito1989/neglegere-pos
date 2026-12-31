import {describe,expect,it} from "vitest";
import {readInventoryQueryHistory,inventoryQueryBounds} from "../lib/inventory-query";
import {executeStoreQuery} from "../lib/query-runtime";
import {validateStoreQuery,type StoreQuery} from "../lib/store-query";
import type {InventoryMovement} from "../lib/inventory-model";
const stamp=Date.parse("2026-12-31T12:00:00+09:00");
const movement=(id:string,createdAt=stamp):InventoryMovement=>({
 id,productId:"P0000000000000001",productName:"合成商品",productNumber:4,kind:"adjustment",reason:"damage",
 before:5,after:2,delta:-3,createdAt,actor:"担当A",operationId:"内部識別子",
});
function query(select:StoreQuery["select"],where:StoreQuery["where"]=[]):StoreQuery{
 const q=validateStoreQuery({from:"inventory_movements",select,where,groupBy:[],orderBy:-1,direction:"asc",limit:20,includeTies:false,confirm:false},"在庫変更",[]);
 if(!q)throw Error("invalid fixture");
 return q;
}
describe("在庫履歴AI（現在の認可済み店舗、固定版）",()=>{
 it("JSTの日付境界と終端のあるkeysetページを全件照合する",async()=>{
  const q=query([{field:"delta",aggregate:"sum"}],[{field:"date",op:"eq",value:"2026-12-31"}]);
  expect(inventoryQueryBounds(q)).toEqual({fromCreatedAt:Date.parse("2026-12-31T00:00:00+09:00"),toCreatedAt:Date.parse("2027-01-01T00:00:00+09:00")});
  const records=[movement("z"),movement("a")];
  let reads=0,guards=0;
  const result=await readInventoryQueryHistory(q,42,async req=>{
   expect(req.expectedVersion).toBe(42);expect(req.fromCreatedAt).toBe(Date.parse("2026-12-31T00:00:00+09:00"));
   if(reads++===0){expect(req.cursor).toBeUndefined();return {version:42,movements:[records[0]],nextCursor:{createdAt:stamp,id:"z"}};}
   expect(req.cursor).toEqual({createdAt:stamp,id:"z"});return {version:42,movements:[records[1]]};
  },()=>{guards++});
  expect(result).toEqual(records);expect(guards).toBe(4);
  expect(executeStoreQuery(q,[],[],[],[],undefined,{inventoryMovements:result!})).toContain("-6個");
 });
 it("バージョン変化、重複/逆行、権限変更、上限超を集計済みとして扱わない",async()=>{
  const q=query([{field:"delta",aggregate:"sum"}]);
  await expect(readInventoryQueryHistory(q,42,async()=>({version:43,movements:[]}),()=>{})).rejects.toThrow("version-changed");
  await expect(readInventoryQueryHistory(q,42,async()=>({version:42,movements:[movement("a"),movement("a")]}),()=>{})).rejects.toThrow("invalid-page");
  let guardCount=0;
  await expect(readInventoryQueryHistory(q,42,async()=>({version:42,movements:[movement("a")]}),()=>{if(++guardCount===2)throw Error("scope-changed");})).rejects.toThrow("scope-changed");
  expect(await readInventoryQueryHistory(q,42,async()=>({version:42,movements:[movement("z")],nextCursor:{id:"z",createdAt:stamp}}),()=>{},1)).toBeNull();
 });
 it("在庫操作と理由は日本語表示、内部識別子は投影しない",()=>{
  const q=query([{field:"kind",aggregate:"none"},{field:"reason",aggregate:"none"},{field:"delta",aggregate:"none"}]);
  const result=executeStoreQuery(q,[],[],[],[],undefined,{inventoryMovements:[movement("secret")]});
  expect(result).toContain("在庫調整");expect(result).toMatch(/破損/);expect(result).not.toContain("secret");expect(result).not.toContain("内部識別子");
  expect(()=>executeStoreQuery(q,[],[],[])).toThrow("query-source-unavailable");
  expect(validateStoreQuery({...q,select:[{field:"productId",aggregate:"none"}]},"在庫変更",[])).toBeNull();
 });
});
it("通知数0と未設定・在庫管理なしを区別する",()=>{
 const q=validateStoreQuery({from:"products",select:[{field:"name",aggregate:"none"},{field:"low_stock_threshold",aggregate:"none"},{field:"low_stock",aggregate:"none"}],where:[{field:"low_stock",op:"eq",value:"yes"}],groupBy:[],orderBy:-1,direction:"asc",limit:20,includeTies:false,confirm:false},"通知対象",[])!;
 const p={id:"P0000000000000001",name:"在庫0対象",price:10,cost:null,stock:0,lowStockThreshold:0,taxRate:0 as const,category:"",createdAt:stamp,updatedAt:stamp};
 const result=executeStoreQuery(q,[p,{...p,id:"P0000000000000002",name:"未設定",lowStockThreshold:null},{...p,id:"P0000000000000003",name:"管理なし",stock:null},{...p,id:"P0000000000000004",name:"補充済み",stock:1}],[],[]);
 expect(result).toContain("在庫0対象");expect(result).not.toMatch(/未設定・該当なし|補充済み/);
});

it("破損・紛失は在庫減少のみ、その他調整は理由必須",async()=>{
 const {inventoryChangeInput}=await import("../lib/inventory-model");
 const base={productId:"P0000000000000001",expectedUpdatedAt:stamp,expectedStock:4,stock:5,kind:"adjustment"};
 expect(inventoryChangeInput.safeParse({...base,reason:"damage"}).success).toBe(false);
 expect(inventoryChangeInput.safeParse(base).success).toBe(false);
 expect(inventoryChangeInput.safeParse({...base,reason:"other"}).success).toBe(true);
 expect(inventoryChangeInput.safeParse({...base,stock:3,reason:"lost"}).success).toBe(true);
});
