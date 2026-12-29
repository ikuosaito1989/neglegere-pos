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

import {breakdownPage,calendarSummary,orderedSummary,summaryBar,summaryScale} from "../lib/sales-summary-chart";
test("集計グラフは連続したJST暦日/月を補完し、古い期間を選択できる",()=>{
  const rows=[{label:"2026-12-29",value:600,count:2},{label:"2026-12-27",value:-400,count:-1},{label:"2025-01-01",value:2400,count:4}];
  const actual=calendarSummary(rows,"日別","2026-12-29");
  expect(actual.values.map(row=>[row.label,row.value])).toEqual([
    ["2026-12-23",0],["2026-12-24",0],["2026-12-25",0],["2026-12-26",0],["2026-12-27",-400],["2026-12-28",0],["2026-12-29",600],
  ]);
  expect(actual.previous).toBe("2026-12-22");expect(actual.next).toBeUndefined();
  const older=calendarSummary(rows,"日別","2026-12-29","2025-01-01");
  expect(older.values.at(-1)).toEqual(rows[2]);expect(older.previous).toBeUndefined();
  expect(older.next).toBe("2025-01-08");
  const month=calendarSummary([{label:"2025-12",value:300,count:1},{label:"2026-01",value:-500,count:-1}],"月別","2026-03-01");
  expect(month.values.map(row=>row.label)).toEqual(["2025-09","2025-10","2025-11","2025-12","2026-01","2026-02","2026-03"]);
  expect(month.values[4].value).toBe(-500);
  expect(calendarSummary(rows,"日別","2026-12-29","2026-02-31").end).toBe("2026-12-29");
  expect(calendarSummary([],"日別","2026-12-29").values.every(row=>row.value===0)).toBe(true);
});

test("内訳10,001種を金額順・5件ずつ全範囲保持し、負・ゼロの棒を同じ尺度で表示",()=>{
  const rows=Array.from({length:10001},(_,i)=>({label:"商品"+i,count:1,value:i-5000}));
  const ordered=orderedSummary(rows);
  expect(rows[0].value).toBe(-5000);
  expect(ordered[0].value).toBe(5000);
  expect(ordered.at(-1)?.value).toBe(-5000);
  const first=breakdownPage(ordered,0),last=breakdownPage(ordered,99999);
  expect(first.values).toHaveLength(5);expect(first.pages).toBe(2001);
  expect(last.offset).toBe(10000);expect(last.values).toEqual([ordered.at(-1)]);
  const scale=summaryScale(ordered),zero=summaryBar(0,scale.low,scale.high);
  const positive=summaryBar(5000,scale.low,scale.high),negative=summaryBar(-5000,scale.low,scale.high);
  expect(zero.extent).toBe(0);expect(positive.top).toBeLessThan(zero.top);
  expect(negative.top).toBe(zero.top);expect(negative.left).toBeLessThan(zero.left);
  expect(positive.left).toBe(zero.left);
  expect(summaryScale([])).toMatchObject({low:0,high:1,zero:100});
  expect(summaryScale([{label:"x",count:-1,value:-100}]).high).toBe(0);
});
