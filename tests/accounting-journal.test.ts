import {describe,it,expect} from "vitest";
import type {Sale,Item} from "../lib/db";
import {journalEvents,journalEntries,journalDefaults,journalSummary,methodKey} from "../lib/accounting-journal";
import {accountingCsv,journalCsvRows,encodeAccountingSjis} from "../lib/accounting-csv";
const time=(date:string)=>Date.parse(date+"T00:30:00+09:00");
const sale:Sale={id:"sale-a",createdAt:time("2026-12-31"),updatedAt:time("2027-01-04"),method:"QR決済",cashPayment:false,total:216,paid:216,discount:2,void:false,refunds:[{id:"refund-a",createdAt:time("2027-01-03"),returnDate:"2027-01-02",restock:true,lines:[{itemId:"item-a",quantity:1,net:54}],cancelledAt:time("2027-01-04")}]};
const line:Item={id:"item-a",saleId:sale.id,productId:"P1234567890ABCDEF",createdAt:sale.createdAt,updatedAt:sale.createdAt,name:"合成商品",price:55,quantity:2,net:108,tracked:true,taxRate:8};
const other:Item={...line,id:"item-b",taxRate:10,price:110,quantity:1,net:108};
const full={start:"2026-12-31",end:"2027-01-04"};
describe("accounting journal",()=>{
  it("JST境界、値引き済み混合税率、跨期返品・返品取消を元の金額で記録",()=>{
    const rows=journalEvents([sale],[line,other],full);
    expect(rows.map(x=>[x.date,x.kind,x.parts.reduce((s,p)=>s+p.gross,0)])).toEqual([["2026-12-31","sale",216],["2027-01-02","refund",54],["2027-01-04","refund-cancel",54]]);
    expect(journalSummary(rows)).toMatchObject({count:3,sold:270,returned:54,net:216,tax:17});
    expect(journalSummary(journalEvents([sale],[line,other],{start:"2027-01-01",end:"2027-01-03"})).net).toBe(-54);
    const settings=journalDefaults("mf");
    const entries=journalEntries(rows,settings);
    expect(entries[0].rows[0]).toMatchObject({debit:{account:"売掛金",gross:108},credit:{account:"売上高",gross:108,tax:8}});
    expect(entries[1].rows[0]).toMatchObject({debit:{account:"売上高",gross:54,taxCode:"課売-返還 (軽)8%"},credit:{account:"売掛金",gross:54}});
    expect(entries[2].rows[0].credit.taxCode).toBe(entries[1].rows[0].debit.taxCode);
  });
  it("会計取消とゼロ円は実額ベース、税設定なしを勝手に分類しない",()=>{
    const s={...sale,method:"現金",cashPayment:true,refunds:[],void:true,total:108,paid:108};
    const line0={...line,taxRate:0 as const};
    const events=journalEvents([s],[line0],full);
    expect(journalSummary(events).net).toBe(0);
    const defaults=journalDefaults("mf");
    expect(()=>journalEntries(events,defaults)).toThrow();
    defaults.tax[0]={sale:"対象外売",refund:"対象外売"};
    expect(journalEntries(events,defaults)[0].rows[0].debit.account).toBe("現金");
    const zero=journalEvents([{...s,void:false,total:0,paid:0}],[{...line,net:0}],full);
    expect(journalSummary(zero).zero).toBe(1);expect(journalEntries(zero,defaults)).toEqual([]);
  });
  it("各社列数・ヘッダー・貸借一致・文字コード・番号の重複防止",async()=>{
    const events=journalEvents([sale],[line,other],full);
    for(const format of ["mf","freee","yayoi"] as const){
      const settings=journalDefaults(format),entries=journalEntries(events,settings);
      const rows=journalCsvRows(entries,settings),offset=format==="yayoi"?0:1;
      expect(rows.every(r=>r.length===(format==="mf"?27:format==="freee"?16:25))).toBe(true);
      expect(rows.length-offset).toBe(4);
      const blob=accountingCsv(entries,settings);
      const text=new TextDecoder(format==="yayoi"?"shift_jis":"utf-8").decode(await blob.arrayBuffer());
      expect(text).toContain("売掛金");expect(text).toContain("売上高");
      expect(text).not.toContain("合成商品");
      if(format==="freee")expect(rows[0][0]).toBe("[表題行]");
      if(format==="yayoi")expect(rows.map(row=>row[0])).toEqual([2110,2101,2000,2000]);
      for(const row of entries.flatMap(e=>e.rows))expect(row.debit.gross).toBe(row.credit.gross);
    }
    expect(()=>encodeAccountingSjis("👩‍👩‍👦")).toThrow();
    const unsafe=journalDefaults("mf");unsafe.settlements[methodKey(events[0])]={account:"=SUM(1,2)",sub:""};
    expect(()=>journalEntries(events,unsafe)).toThrow();
  });
  it("10,000会計の税込額、日別集約、元会計番号の一意性",()=>{
    const sales=Array.from({length:10000},(_,i)=>({...sale,id:"s-"+i,refunds:[],total:108,paid:108}));
    const lines=sales.map(s=>({...line,id:s.id+"-line",saleId:s.id}));
    const events=journalEvents(sales,lines,full);
    expect(journalSummary(events).net).toBe(1_080_000);
    const settings=journalDefaults("mf");const entries=journalEntries(events,settings);
    const csv=journalCsvRows(entries,settings);
    expect(new Set(csv.slice(1).map(r=>r[0])).size).toBe(10000);
    expect(journalEntries(events,{...settings,granularity:"daily"})).toMatchObject([{rows:[{debit:{gross:1_080_000},credit:{gross:1_080_000,tax:80000}}]}]);
  });
});
