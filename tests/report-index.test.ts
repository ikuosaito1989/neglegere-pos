import "fake-indexeddb/auto";
import {it,expect,beforeEach} from "vitest";
import {db,type Sale,type Item} from "../lib/db";
import {ensureReportIndex,readPeriodRows,updateReportIndex,affectedReportSaleIds,historicalProductIds,invalidateReportIndex} from "../lib/report-index";
import {readOverview,readReportHistory,readReportSummary} from "../lib/report-read";
import {cashTotals} from "../lib/cash-model";
import {summarize} from "../lib/sales";
import {returnDay} from "../lib/refunds";
import {recentSalesDays} from "../lib/sales-overview";
const now=Date.parse("2026-12-29T12:00:00+09:00"),old=now-30*86400000;
const sale=(id:string,at:number,extra:Partial<Sale>={}):Sale=>({id,createdAt:at,updatedAt:at,total:100,paid:100,discount:0,method:"現金",void:false,...extra});
const line=(id:string,saleId:string,rate:0|8|10=0):Item=>({id,saleId,productId:"P"+id,name:"商品"+id,createdAt:now,updatedAt:now,taxRate:rate,price:100,quantity:1,net:100,tracked:false});
beforeEach(async()=>{await db.delete();await db.open()});
it("prior-sale refunds, void dates, cancelled returns, tax, cash, exact overview and true history pages",async()=>{
  const sales=[sale("old",old,{refunds:[{id:"r",createdAt:now,returnDate:"2026-12-29",restock:true,lines:[{itemId:"old",quantity:1,net:100}]}]}),
    sale("void",old,{void:true,updatedAt:now}),sale("cancelled",old,{refunds:[{id:"cancelled",createdAt:now,cancelledAt:now,restock:true,lines:[{itemId:"cancelled",quantity:1,net:100}]}]}),
    ...Array.from({length:23},(_,i)=>sale("recent"+String(i).padStart(2,"0"),now-i))];
  const items=sales.map(row=>line(row.id,row.id,8));
  await db.sales.bulkPut(sales);await db.saleItems.bulkPut(items);
  const cold=await readOverview("2026-12-29");
  expect(cold.sales).toHaveLength(5);expect(cold.count).toBe(sales.length);expect(cold.days).toBeUndefined();expect(cold.tax).toBeUndefined();
  expect((await readReportHistory(1)).sales).toHaveLength(6);
  expect(await db.reportTotals.get("global")).toBeUndefined();
  await ensureReportIndex(db);
  const period=await readPeriodRows(db,"2026-12-29","2026-12-29");
  expect(period.sales.map(s=>s.id)).toEqual(sales.filter(s=>s.id!=="cancelled").map(s=>s.id).sort());
  const totals=await db.reportTotals.get("global");
  expect(totals?.saleCount).toBe(sales.length);
  expect(totals?.cash).toEqual(cashTotals(sales));
  expect(totals?.tax[8]).toBe(2400);
  expect(await historicalProductIds(db,"商品old")).toEqual(["Pold"]);
  const overview=await readOverview("2026-12-29");
  expect(overview.days).toEqual(recentSalesDays(sales,items,"2026-12-29"));
  expect(overview.sales.length).toBe(5);
  const first=await readReportHistory(0),next=await readReportHistory(1);
  expect(first.sales).toHaveLength(20);expect(first.items).toHaveLength(20);
  expect(next.sales).toHaveLength(6);expect(next.items).toHaveLength(6);
  const ordered=await db.sales.orderBy("createdAt").reverse().toArray();
  for(const mode of ["日別","月別","商品別","支払い別","税率別"]){
    expect((await readReportSummary(mode)).rows).toEqual(summarize(ordered,await db.saleItems.toArray(),mode,returnDay));
  }
  await db.transaction("rw",db.sales,db.saleItems,db.reportLedger,db.reportTotals,async()=>{
    const affected=await affectedReportSaleIds(db,{sales:[],saleItems:[]},{sales:["old"],saleItems:["old"]});
    await db.sales.delete("old");await db.saleItems.delete("old");await updateReportIndex(db,affected);
  });
  expect(await historicalProductIds(db,"商品old")).toEqual([]);
  expect((await db.reportTotals.get("global"))?.cash).toEqual(cashTotals(sales.filter(s=>s.id!=="old")));
  await db.transaction("rw",db.reportLedger,db.reportTotals,()=>invalidateReportIndex(db));
  await ensureReportIndex(db);
  expect((await db.reportTotals.get("global"))?.saleCount).toBe(25);
});
it("interleaved writes while 500-row lazy rebuild is incomplete are counted exactly once",async()=>{
  const sales=Array.from({length:600},(_,i)=>sale(String(i).padStart(5,"0"),old));
  await db.sales.bulkPut(sales);
  // Interrupt after a committed first chunk, simulating an app closing.
  let guards=0;
  await expect(ensureReportIndex(db,()=>{if(++guards===7)throw Error("paused")})).rejects.toThrow("paused");
  const partial=await db.reportTotals.get("global");
  expect(partial?.ready).toBe(false);expect(partial?.saleCount).toBe(500);
  await db.transaction("rw",db.sales,db.saleItems,db.reportLedger,db.reportTotals,async()=>{
    await db.sales.delete("00000");await db.sales.put(sale("00001",now,{total:500}));await db.sales.put(sale("00599",now,{total:300}));await db.sales.put(sale("00000-extra",now));
    await updateReportIndex(db,["00000","00001","00599","00000-extra"]);
  });
  await ensureReportIndex(db);
  const result=await db.reportTotals.get("global");
  expect(result?.ready).toBe(true);expect(result?.saleCount).toBe(600);expect(result?.cash).toEqual(cashTotals(await db.sales.toArray()));
});

it.runIf(process.env.POS_REPORT_BENCH==="1")("synthetic 100/10k/100k indexed reporting benchmark",async()=>{
  for(const n of [100,10_000,100_000]){
    await db.delete();await db.open();
    for(let offset=0;offset<n;offset+=500){
      const sales=Array.from({length:Math.min(500,n-offset)},(_,i)=>{
        const id=String(offset+i).padStart(8,"0");
        return sale(id,offset+i<n-25?old-86400000*(offset+i)%300:now-(n-offset-i)*1000);
      });
      await db.transaction("rw",db.sales,db.saleItems,async()=>{
        await db.sales.bulkPut(sales);await db.saleItems.bulkPut(sales.map(row=>line(row.id,row.id,8)));
      });
    }
    const begin=performance.now();await ensureReportIndex(db);const build=performance.now()-begin;
    const timed=async<T>(read:()=>Promise<T>)=>{const start=performance.now();const result=await read();return {result,ms:Math.round(performance.now()-start)}};
    const overview=await timed(()=>readOverview("2026-12-29"));
    const page=await timed(()=>readReportHistory(1));
    const period=await timed(()=>readPeriodRows(db,"2026-12-29","2026-12-29"));
    const last=await timed(()=>db.transaction("rw",db.sales,db.saleItems,db.reportLedger,db.reportTotals,async()=>{
      const id=String(n-1).padStart(8,"0");const before=(await db.sales.get(id))!;
      await db.sales.put({...before,total:before.total+100});await updateReportIndex(db,[id]);
    }));
    expect(overview.result.count).toBe(n);expect(page.result.sales).toHaveLength(20);expect(period.result.sales).toHaveLength(25);
    expect((await db.reportTotals.get("global"))?.cash.sales).toBe(n*100+100);
    console.log(JSON.stringify({n,buildMs:Math.round(build),overviewMs:overview.ms,pageMs:page.ms,periodMs:period.ms,updateMs:last.ms,periodRows:period.result.sales.length,historyRows:page.result.sales.length}));
  }
},300_000);

it("real local checkout, refund, refund cancellation and cash close maintain the derived exact baseline",async()=>{
  const {blank,save}=await import("../lib/db");
  const {checkout,returnProducts,cancelRefund,cancel}=await import("../lib/sales");
  const {changeCash,readCashPage}=await import("../lib/cash");
  const {refundLine}=await import("../lib/refunds");
  const product={...blank(),name:"靴下",price:100,taxRate:8 as const,stock:5};
  await save(product);await ensureReportIndex(db);
  await checkout("before",[{p:product,q:1}],0,100,"現金");
  await changeCash({kind:"open",id:"session",opening:500},"店員");
  await checkout("during",[{p:product,q:1}],0,100,"現金");
  const item=(await db.saleItems.where("saleId").equals("before").first())!;
  const refund={id:"refund",createdAt:Date.now(),restock:true,lines:[refundLine(item,0,1)]};
  await returnProducts("before",refund);
  expect((await readCashPage()).summary?.expected).toBe(500);
  await cancelRefund("before","refund");
  expect((await readCashPage()).summary?.expected).toBe(600);
  await cancel("during");
  await changeCash({kind:"movement",id:"move",sessionId:"session",direction:"deposit",amount:10,note:""},"店員");
  const summary=(await readCashPage()).summary!;
  expect(summary.expected).toBe(510);
  await changeCash({kind:"close",sessionId:"session",actual:510,expected:summary},"店員");
  expect((await readCashPage()).sessions[0].close?.summary).toEqual(summary);
  expect((await db.reportTotals.get("global"))?.cash).toEqual(cashTotals(await db.sales.toArray()));
  expect((await db.reportTotals.get("global"))?.tax[8]).toBe(100);
});

it("period-limited local analytics stays identical to full input, including historic name ambiguity outside period",async()=>{
  const {aggregateTool}=await import("../lib/tool-aggregate");
  const {clarificationPlan}=await import("../lib/tool-analysis-plan");
  const {executeStoreQuery}=await import("../lib/query-runtime");
  const {validateStoreQuery}=await import("../lib/store-query");
  const sales=[sale("old-refund",old,{refunds:[{id:"r",createdAt:now,returnDate:"2026-12-29",restock:false,lines:[{itemId:"refund-line",quantity:1,net:100}]}]}),
    sale("today",now),sale("ambiguous",old-86400000),sale("other",old-86400000)];
  const items=[{...line("refund-line","old-refund"),name:"靴下",productId:"P1"},
    {...line("recent-line","today"),name:"靴下",productId:"P1"},
    {...line("old-line","ambiguous"),name:"靴下",productId:"P2"},
    {...line("other","other"),name:"別商品",productId:"P3"}];
  await db.sales.bulkPut(sales);await db.saleItems.bulkPut(items);await ensureReportIndex(db);
  const period=await readPeriodRows(db,"2026-12-29","2026-12-29");
  expect(period.sales.map(row=>row.id)).toEqual(["old-refund","today"]);
  const plan={...clarificationPlan,action:"aggregate" as const,metric:"net-sales" as const,group:"product" as const,period:"today" as const};
  expect(aggregateTool(plan,period.sales,period.items,[],now)).toEqual(aggregateTool(plan,await db.sales.toArray(),await db.saleItems.toArray(),[],now));
  const named={...plan,product:"靴下"};
  expect(aggregateTool(named,period.sales,period.items,[],now,[],await historicalProductIds(db,"靴下"))).toEqual(aggregateTool(named,sales,items,[],now));
  const query=validateStoreQuery({from:"sale_lines",select:[{field:"name",aggregate:"none"},{field:"net_amount",aggregate:"sum"}],where:[{field:"date",op:"eq",value:"2026-12-29"}],groupBy:["name"],orderBy:1,direction:"desc",limit:10,includeTies:false,confirm:false},"質問",[])!;
  expect(executeStoreQuery(query,[],period.sales,period.items)).toEqual(executeStoreQuery(query,[],sales,items));
});

it("same-authorization full snapshot keeps valid report index and updates only changed old/new sale parents atomically",async()=>{
  const {reconcileFullRows}=await import("../lib/shared-assets");
  const sales=[sale("a",now),sale("deleted",old),sale("b",now)];
  const items=[line("moved","a",8),line("removed","deleted",10),line("kept","b",0)];
  await db.sales.bulkPut(sales);await db.saleItems.bulkPut(items);await ensureReportIndex(db);
  const before=await db.reportTotals.get("global");
  const full=async(s:Sale[],i:Item[])=>db.transaction("rw",db.sales,db.saleItems,db.reportTotals,db.reportLedger,async()=>{
    const keys=new Set<string>();
    const changed=(key:"id"|"saleId")=>(old:unknown,next:unknown)=>{
      for(const row of [old,next])if(row&&typeof row==="object"&&key in row)keys.add((row as Record<string,string>)[key]);
    };
    await reconcileFullRows(db.sales,s,undefined,undefined,true,changed("id"));
    await reconcileFullRows(db.saleItems,i,undefined,undefined,true,changed("saleId"));
    await updateReportIndex(db,[...keys]);
    return [...keys].sort();
  });
  expect(await full(sales,items)).toEqual([]);
  expect(await db.reportTotals.get("global")).toEqual(before);
  const nextSales=[sales[0],{...sales[2],total:200}];
  const nextItems=[{...items[0],saleId:"b"},items[2]];
  expect(await full(nextSales,nextItems)).toEqual(["a","b","deleted"]);
  const totals=await db.reportTotals.get("global");
  expect(totals?.ready).toBe(true);expect(totals?.saleCount).toBe(2);
  expect(totals?.tax).toEqual({0:100,1:0,8:100,10:0});
  expect(totals?.cash).toEqual(cashTotals(nextSales));
  expect(await db.reportLedger.get("deleted")).toBeUndefined();
  expect((await db.reportLedger.get("a"))?.tax[8]).toBe(0);
  expect((await db.reportLedger.get("b"))?.tax[8]).toBe(100);
});

import {finishGross,foldGrossBatch,grossAccumulator,grossRate,grossLineAmounts} from "../lib/gross-profit";
import {readGrossPeriod,readGrossRows} from "../lib/gross-report-read";
import {executeStoreQuery} from "../lib/query-runtime";
import {validateStoreQuery} from "../lib/store-query";
import {salesDocuments} from "../lib/sales-documents";
it("period gross uses recorded cost and allocated net, reverses cross-date transactions, and separates unknown cost",async()=>{
  const date=returnDay(now),period={start:date,end:date};
  const sales=[
    sale("old-refund",old,{total:900,refunds:[{id:"r",createdAt:old,returnDate:date,restock:false,lines:[{itemId:"old-refund",quantity:1,net:333}]}]}),
    sale("old-void",old,{total:200,void:true,updatedAt:now}),
    sale("cancelled",old,{total:120,refunds:[{id:"rc",createdAt:now,cancelledAt:now+1,restock:true,lines:[{itemId:"cancelled",quantity:1,net:120}]}]}),
    sale("today",now,{total:1000,discount:200}),
    sale("no-cost",now,{total:350}),
    sale("zero-cost",now,{total:200}),
    sale("zero-sale",now,{total:0}),
  ];
  const lines:Item[]=[
    {...line("old-refund","old-refund",8),quantity:3,price:400,net:900,cost:100},
    {...line("old-void","old-void",10),price:200,net:200,cost:50},
    {...line("cancelled","cancelled"),price:120,net:120,cost:30},
    {...line("today","today",10),quantity:3,price:400,net:1000,cost:200},
    {...line("no-cost","no-cost"),price:350,net:350,cost:null},
    {...line("zero-cost","zero-cost"),price:200,net:200,cost:0},
    {...line("zero-sale","zero-sale"),price:0,net:0,cost:20},
  ];
  await db.sales.bulkPut(sales);await db.saleItems.bulkPut(lines);
  const actual=await readGrossPeriod(period);
  expect(actual.total).toEqual({sales:1017,knownSales:667,cogs:470,profit:197,knownCount:5,unknownSales:350,unknownCount:1});
  expect(grossRate(actual.total)).toBeCloseTo(197/667*100);
  expect(actual.products.find(r=>r.id==="Pno-cost")?.knownCount).toBe(0);
  expect(actual.products.find(r=>r.id==="Pzero-cost")?.profit).toBe(200);
  expect(actual.products.find(r=>r.id==="Pzero-sale")?.profit).toBe(-20);
  expect(grossRate(actual.products.find(r=>r.id==="Pzero-sale")!)).toBeNull();
  const acc=grossAccumulator();
  foldGrossBatch(acc,sales,lines,period);
  expect(finishGross(acc)).toEqual(actual);
  // Multi-event sales appear twice in the date index across a period but
  // must be folded exactly once, including their original sale and reversal.
  const both={start:returnDay(old),end:date};
  const indexKeys=await db.reportLedger.where("days").between(both.start,both.end,true,true).primaryKeys();
  expect(indexKeys.filter(id=>id==="old-refund")).toHaveLength(2);
  expect(indexKeys.filter(id=>id==="old-void")).toHaveLength(2);
  const allAcc=grossAccumulator();foldGrossBatch(allAcc,sales,lines,both);
  expect(await readGrossPeriod(both)).toEqual(finishGross(allAcc));
  // Do not consult current product prices/costs or mutate stored sales.
  expect(await db.sales.count()).toBe(7);
  expect(await db.saleItems.count()).toBe(7);
  expect(()=>grossLineAmounts(100,Number.MAX_SAFE_INTEGER,100,1)).toThrow("gross-integrity");
});
it("historical gross AI query refuses misleading filters, derives known-only rate and never ranks entirely unknown products",()=>{
  const d=returnDay(now),sales=[sale("a",now,{total:100}),sale("b",now,{total:150}),sale("c",now,{total:200})];
  const items=[
    {...line("i1","a"),productId:"PA",name:"旧名",net:100,cost:50,productNumber:1},
    {...line("i2","b"),productId:"PA",name:"新名",price:150,net:150,cost:50,productNumber:1},
    {...line("i3","c"),productId:"PB",name:"原価不明",price:200,net:200,productNumber:2},
  ];
  const sel=(field:string)=>({field,aggregate:"sum"});
  const base={from:"sale_lines",select:["gross_profit_amount","known_sales_amount","cogs_amount","unknown_cost_amount","unknown_cost_count"].map(sel),
    where:[{field:"date",op:"eq",value:d}],groupBy:[],orderBy:-1,direction:"desc",limit:1,includeTies:false,confirm:false};
  const q=validateStoreQuery(base,"今月の粗利率は？",[])!;
  expect(q).not.toBeNull();
  let presentation:import("../lib/query-presentation").QueryPresentation|undefined;
  const answer=executeStoreQuery(q,[],sales,items,[],v=>presentation=v);
  expect(answer).toContain("粗利 150円");expect(answer).toContain("粗利率 60％");
  expect(answer).toContain("原価不明 1件・純売上 200円");
  expect(presentation?.rows[0]).toContain("対象売上 250円");
  const mixed=validateStoreQuery({...base,select:["gross_profit_amount","unknown_cost_amount","unknown_cost_count","net_amount"].map(sel)},"粗利と純売上",[])!;
  expect(executeStoreQuery(mixed,[],sales,items)).toContain("純売上合計 450円");
  expect(validateStoreQuery({...base,select:[sel("gross_profit_amount")]},"粗利",[])).toBeNull();
  for(const field of ["event","cost","unknown_cost_count","gross_profit_amount"])expect(validateStoreQuery({...base,where:[...base.where,{field,op:"not_null",value:""}]},"粗利",[])).toBeNull();
  const qRank=validateStoreQuery({...base,select:[{field:"name",aggregate:"none"},{field:"product_number",aggregate:"none"},sel("gross_profit_amount"),sel("unknown_cost_amount"),sel("unknown_cost_count")],groupBy:["name","product_number"],orderBy:2,limit:20},"粗利が高い商品は？",[])!;
  expect(qRank).not.toBeNull();
  const rank=executeStoreQuery(qRank,[],sales,items,[],v=>presentation=v);
  expect(rank).toContain("粗利 150円");
  expect(rank).not.toContain("粗利 —");
  expect(presentation?.rows).toHaveLength(1);
  const onlyUnknown=executeStoreQuery(qRank,[],[sales[2]],[items[2]]);
  expect(onlyUnknown).toContain("未集計");expect(onlyUnknown).toContain("原価不明 1件");
});
it("gross indexed reads stream bounded sale batches and match the existing net sale document",async()=>{
  const date=returnDay(now),period={start:date,end:date},other=returnDay(old);
  const sales=Array.from({length:1203},(_,i)=>sale("gross"+i,i<1100?now:old,{total:100}));
  const lines=sales.map((s,i)=>({...line(s.id,s.id),productId:"P"+(i%10),cost:i%2?undefined:20}));
  await db.sales.bulkPut(sales);await db.saleItems.bulkPut(lines);await ensureReportIndex(db);
  const actual=await db.transaction("r",[db.sales,db.saleItems,db.reportLedger,db.reportTotals],()=>readGrossRows(db,period));
  expect(actual.total.sales).toBe(Number(salesDocuments(sales,lines,period).売上報告書.rows[1][1]));
  expect(actual.total.knownCount).toBe(550);expect(actual.total.unknownCount).toBe(550);
  expect(actual.total.profit).toBe(44000);
  expect((await readGrossPeriod({start:other,end:other})).total.sales).toBe(10300);
  expect(actual.products).toHaveLength(10);
});
