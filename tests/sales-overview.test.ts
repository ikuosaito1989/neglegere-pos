import { expect, test } from "vitest";
import type { Sale, Item } from "../lib/db";
import { dailySalesRange, recentSalesDays } from "../lib/sales-overview";
import { returnDay } from "../lib/refunds";

const at = (date:string) => Date.parse(date);
const sale = (id:string, createdAt:number, total:number, extra:Partial<Sale>={}):Sale => ({
  id, createdAt, updatedAt:createdAt, total, paid:total, discount:0, method:"現金", void:false, ...extra,
});
const item = (s:Sale):Item => ({
  id:s.id+"-line", saleId:s.id, productId:"P0000000000000001", name:"試験商品", price:s.total/2,
  quantity:2, net:s.total, taxRate:0, tracked:false, createdAt:s.createdAt, updatedAt:s.updatedAt,
});
test("JSTの暦日ごとの販売数・返品日・取消・0円日・負の売上",()=>{
 const today = returnDay(at("2026-12-28T15:00:00Z"));
 expect(today).toBe("2026-12-29");
 const sales=[
   sale("today",at("2026-12-28T15:00:00Z"),600),
   sale("yesterday",at("2026-12-28T14:59:59Z"),400),
   sale("old",at("2026-12-01T12:00:00Z"),800,{refunds:[
     {id:"r",createdAt:at("2026-12-28T16:00:00Z"),returnDate:"2026-12-27",restock:false,lines:[{itemId:"old-line",quantity:1,net:400}]},
     {id:"r2",createdAt:at("2026-12-28T16:00:00Z"),cancelledAt:at("2026-12-28T17:00:00Z"),restock:false,lines:[{itemId:"old-line",quantity:1,net:400}]},
   ]}),
   sale("void",at("2026-12-28T15:00:20Z"),1000,{void:true}),
 ];
 const days=recentSalesDays(sales,sales.map(item),today);
 expect(days.map(d=>d.date)).toEqual(["2026-12-23","2026-12-24","2026-12-25","2026-12-26","2026-12-27","2026-12-28","2026-12-29"]);
 expect(days.slice(0,4).every(d=>d.count===0&&d.value===0)).toBe(true);
 expect(days.slice(-3).map(d=>[d.count,d.value,d.transactions])).toEqual([[-1,-400,0],[2,400,1],[2,600,1]]);
 const range=dailySalesRange(days); expect(range.low).toBeLessThanOrEqual(-400); expect(range.high).toBeGreaterThanOrEqual(600);
 expect(range.zero).toBeGreaterThan(0); expect(range.zero).toBeLessThan(100);
 expect(dailySalesRange(recentSalesDays([],[],today))).toEqual({low:0,high:1,zero:100});
});
