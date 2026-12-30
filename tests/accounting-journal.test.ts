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

import Papa from "papaparse";
import {genericDefaults,genericCsvRows,genericFields,genericFormatError,parseGenericFormat,moveGenericColumn} from "../lib/generic-accounting-csv";
describe("汎用CSV #335",()=>{
  const example=()=>journalEntries(journalEvents([{...sale,memo:'顧客の注文 "合成"\n持ち帰り',discountReason:'試験値引き'}],[line,other],full),journalDefaults("generic"));
  it("16列・複合仕訳・返品取消・税込実額・JST・安定した伝票番号・摘要の引用符と改行",async()=>{
    const entries=example(),s=journalDefaults("generic"),f=genericDefaults();
    const bytes=new Uint8Array(await accountingCsv(entries,s,f).arrayBuffer());
    expect([...bytes.slice(0,3)]).toEqual([0xef,0xbb,0xbf]);
    const parsed=Papa.parse<string[]>(new TextDecoder().decode(bytes),{skipEmptyLines:true});
    expect(parsed.errors).toEqual([]);expect(parsed.data).toHaveLength(5);
    const header=parsed.data[0],rows=parsed.data.slice(1),at=(name:string)=>header.indexOf(name);
    expect(header).toHaveLength(16);
    expect(rows[0][at("伝票番号")]).toBe(rows[1][at("伝票番号")]);
    expect(rows.every(row=>row[at("取引ID")]==="S-sale-a")).toBe(true);
    expect(rows[0][at("取引日")]).toBe("2026/12/31");
    expect(rows[2][at("取引日")]).toBe("2027/01/02");
    expect(rows[2][at("借方勘定科目")]).toBe("売上高");
    expect(rows[3][at("貸方勘定科目")]).toBe("売上高");
    expect(rows[0][at("摘要")]).toContain('注文 "合成"\n持ち帰り\n値引き理由：試験値引き');
    expect(rows[0][at("借方税率")]).toBe("");expect(rows[0][at("貸方税率")]).toBe("8");
    expect(rows.every(r=>r[at("借方金額（税込）")]===r[at("貸方金額（税込）")])).toBe(true);
    expect(genericCsvRows(entries.slice(1),f)[1][at("伝票番号")]).toBe(rows[2][at("伝票番号")]);
    expect(new Set(rows.map(r=>r[at("伝票番号")])).size).toBe(3);
    expect(new TextDecoder().decode(bytes)).toContain(',108,');
  });
  it("任意の列順・ヘッダー・日付形式・CP932とUTF8 BOMなし・複数税率・日別・ゼロ円",async()=>{
    const s=journalDefaults("generic"),f=genericDefaults(),entries=example();
    const columns=f.columns.filter(c=>genericFields.find(([field])=>field===c.field)?.[3]||c.field==="description");
    columns[0]={...columns[0],name:"日付（指定）"};
    const custom={...f,columns:moveGenericColumn(columns,0,1),date:"compact" as const,header:false,encoding:"utf8" as const};
    const bytes=new Uint8Array(await accountingCsv(entries,s,custom).arrayBuffer());
    expect([...bytes.slice(0,3)]).not.toEqual([0xef,0xbb,0xbf]);
    const parsed=Papa.parse<string[]>(new TextDecoder().decode(bytes),{skipEmptyLines:true}).data;
    expect(parsed[0].slice(0,2)).toEqual(["POS-S-sale-a","20261231"]);
    expect(parsed).toHaveLength(4);expect(parsed[0]).toHaveLength(7);
    const sjis={...custom,header:true,date:"iso" as const,encoding:"sjis" as const};
    const decoded=new TextDecoder("shift_jis").decode(await accountingCsv(entries,s,sjis).arrayBuffer());
    expect(decoded).toContain("日付（指定）");expect(decoded).toContain("2026-12-31");expect(decoded).toContain("売掛金");
    const events=journalEvents([sale],[line,other],full),daily=journalEntries(events,{...s,granularity:"daily"});
    expect(daily.every(e=>e.rows.length===1&&e.note===undefined)).toBe(true);
    expect(journalSummary(events).net).toBe(216);
    const empty=journalEvents([{...sale,id:"zero",total:0,paid:0,refunds:[]}],[{...line,saleId:"zero",price:0,net:0}],full);
    expect(journalEntries(empty,s)).toEqual([]);expect(genericCsvRows([],f)).toHaveLength(1);
  });
  it("列を必須・重複・空欄・長さ・数式検証し、CP932非対応を欠損せず拒否する",()=>{
    const s=journalDefaults("generic"),f=genericDefaults();
    expect(parseGenericFormat({...f,columns:f.columns.filter(c=>c.field!=="voucher")})).toBeUndefined();
    expect(parseGenericFormat({...f,columns:[...f.columns,f.columns[0]]})).toBeUndefined();
    for(const name of [""," ","日付\r\n","=SUM(1,2)","＝1+1","\u200b@SUM(1)","x".repeat(61)]){
      expect(genericFormatError({...f,columns:f.columns.map((c,i)=>i===0?{...c,name}:c)})).toBeTruthy();
    }
    expect(genericFormatError({...f,columns:f.columns.map((c,i)=>i===1?{...c,name:f.columns[0].name}:c)})).toBeTruthy();
    const columns=f.columns.map((c,i)=>i===0?{...c,name:"絵文字😀"}:c);
    expect(()=>accountingCsv(example(),s,{...f,columns,encoding:"sjis"})).toThrow(/Shift-JISで保存できない/);
    const bad=example();bad[0].rows[0].credit.gross=1;expect(()=>genericCsvRows(bad,f)).toThrow(/貸借金額/);
    const unsafe=example();unsafe[0].rows[0].debit.account="＝SUM(1)";expect(()=>genericCsvRows(unsafe,f)).toThrow(/数式/);
    expect(parseGenericFormat(f)).toEqual(f);expect(parseGenericFormat({})).toBeUndefined();
    const zero=journalEvents([{...sale,refunds:[],total:108,paid:108}],[{...line,taxRate:0}],full);
    expect(journalEntries(zero,s)[0].rows[0].credit.taxCode).toBe("税設定なし（未分類）");
    expect(()=>journalEntries(zero,journalDefaults("mf"))).toThrow();
  });
});
