// #318: immutable sold/returned amounts, never today's product master.
import type { Item, Sale } from "./db";
import {returnDay} from "./refunds";
export type JournalRate=0|1|8|10;
export type JournalKind="sale"|"void"|"refund"|"refund-cancel";
export type JournalPart={rate:JournalRate;gross:number;tax:number};
export type JournalEvent={id:string;date:string;method:string;cash:boolean;kind:JournalKind;parts:JournalPart[];note?:string;transactionId?:string};
export type JournalPeriod={start:string;end:string};
export type JournalFormat="mf"|"freee"|"yayoi"|"generic";
export type JournalMode="gross"|"net-included";
export type JournalGranularity="transaction"|"daily";
export type JournalAccount={account:string;sub:string};
export type JournalSettings={
  format:JournalFormat;mode:JournalMode;granularity:JournalGranularity;taxExempt:boolean;encoding:"utf8"|"sjis";
  revenue:JournalAccount;refund:JournalAccount;settlements:Record<string,JournalAccount>;
  tax:Record<JournalRate,{sale:string;refund:string}>;
};
const rates=[0,1,8,10] as const;
function safeMoney(n:number){if(!Number.isSafeInteger(n)||n<0)throw Error("金額を確認してください");return n;}
const add=(a:number,b:number)=>safeMoney(a+b);
const taxOf=(gross:number,rate:JournalRate)=>Number(BigInt(gross)*BigInt(rate)/BigInt(100+rate));
function inPeriod(date:string,p:JournalPeriod){return date>=p.start&&date<=p.end;}
export function journalDates(sale:Sale){
  return [returnDay(sale.createdAt),...(sale.void?[returnDay(sale.updatedAt)]:[]),
    ...(sale.refunds??[]).flatMap(row=>[row.returnDate??returnDay(row.createdAt),...(row.cancelledAt===undefined?[]:[returnDay(row.cancelledAt)])])];
}
export function journalEvents(sales:readonly Sale[],items:readonly Item[],period:JournalPeriod):JournalEvent[]{
  const bySale=new Map<string,Item[]>();
  for(const item of items){const rows=bySale.get(item.saleId);if(rows)rows.push(item);else bySale.set(item.saleId,[item]);}
  const output:JournalEvent[]=[];
  for(const sale of sales){
    const rows=bySale.get(sale.id)??[], byId=new Map(rows.map(row=>[row.id,row]));
    const cash=sale.cashPayment??sale.method==="現金",method=sale.method;
    function emit(kind:JournalKind,date:string,id:string,amounts:readonly {rate:JournalRate;gross:number}[],expected:number){
      if(!inPeriod(date,period))return;
      const grossByRate=new Map<JournalRate,number>();
      for(const {rate,gross} of amounts){
        if(!rates.includes(rate))throw Error("保存された税率を確認してください");
        grossByRate.set(rate,add(grossByRate.get(rate)??0,safeMoney(gross)));
      }
      const parts=[...grossByRate].sort(([a],[b])=>a-b).map(([rate,gross])=>({rate,gross,tax:taxOf(gross,rate)})).filter(p=>p.gross>0);
      if(parts.reduce((a,p)=>add(a,p.gross),0)!==expected)throw Error("売上明細と会計金額が一致しません。履歴を確認してください");
      const note=kind==="sale"?[sale.memo,sale.discountReason?"値引き理由："+sale.discountReason:undefined].filter(Boolean).join("\n"):undefined;
      output.push({id,date,kind,cash,method,parts,transactionId:"S-"+sale.id,...(note?{note}:{})});
    }
    const sold=rows.map(r=>({rate:r.taxRate,gross:r.net}));
    emit("sale",returnDay(sale.createdAt),"S-"+sale.id,sold,sale.total);
    if(sale.void){
      if(sale.refunds?.some(r=>r.cancelledAt===undefined))throw Error("返品と会計取消が重複しています");
      emit("void",returnDay(sale.updatedAt),"V-"+sale.id,sold,sale.total);
    }
    for(const r of sale.refunds??[]){
      const date=r.returnDate??returnDay(r.createdAt),cancel=r.cancelledAt===undefined?undefined:returnDay(r.cancelledAt);
      if(!inPeriod(date,period)&&!(cancel&&inPeriod(cancel,period)))continue;
      const parts=r.lines.map(line=>{
        const item=byId.get(line.itemId);if(!item)throw Error("返品明細と元の会計を確認してください");
        if(line.quantity>item.quantity||line.net>item.net)throw Error("返品明細の金額を確認してください");
        return {rate:item.taxRate,gross:line.net};
      });
      const total=r.lines.reduce((sum,line)=>add(sum,line.net),0);
      emit("refund",date,"R-"+r.id,parts,total);
      if(cancel)emit("refund-cancel",cancel,"C-"+r.id,parts,total);
    }
  }
  if(new Set(output.map(e=>e.id)).size!==output.length)throw Error("会計・返品番号が重複しています");
  return output.sort((a,b)=>a.date.localeCompare(b.date)||a.id.localeCompare(b.id));
}
export const methodKey=(e:Pick<JournalEvent,"cash"|"method">)=>JSON.stringify([e.cash,e.method]);
export const reversal=(kind:JournalKind)=>kind==="void"||kind==="refund";
// Refund cancellations reverse the original return tax code, not a new sale.
export const returnTax=(kind:JournalKind)=>kind!=="sale";
export function journalDefaults(format:JournalFormat,mode:JournalMode="gross"):JournalSettings{
  const sales=format==="mf"?["課売 (軽)8%","課売 10%"]:format==="freee"?["課税売上8%（軽）","課税売上10%"]:format==="generic"?["課税売上（軽減）8%","課税売上10%"]:[
    "課税売上"+(mode==="gross"?"込":"内")+"軽減8%","課税売上"+(mode==="gross"?"込":"内")+"10%"];
  const refunds=format==="mf"?["課売-返還 (軽)8%","課売-返還 10%"]:format==="freee"?["課税売返8%（軽）","課税売返10%"]:format==="generic"?["売上返品（軽減）8%","売上返品10%"]:[
    "課税売返"+(mode==="gross"?"込":"内")+"軽減8%","課税売返"+(mode==="gross"?"込":"内")+"10%"];
  return {format,mode,granularity:"transaction",taxExempt:false,encoding:format==="yayoi"?"sjis":"utf8",
    revenue:{account:"売上高",sub:""},refund:{account:"売上高",sub:""},settlements:{},
    // Unknown "tax unset" and future 1% provider code need explicit mapping.
    tax:{0:{sale:format==="generic"?"税設定なし（未分類）":"",refund:format==="generic"?"税設定なし（未分類）":""},1:{sale:format==="generic"?"課税売上1%":"",refund:format==="generic"?"売上返品1%":""},8:{sale:sales[0],refund:refunds[0]},10:{sale:sales[1],refund:refunds[1]}}};
}
export const defaultSettlement=(cash:boolean):JournalAccount=>({account:cash?"現金":"売掛金",sub:""});
export type JournalSide={account:string;sub:string;taxCode:string;gross:number;tax:number};
export type JournalEntry={id:string;date:string;kind:JournalKind;note?:string;transactionId?:string;rows:{debit:JournalSide;credit:JournalSide;rate:JournalRate}[]};
function field(raw:string,max:number,required=true){
  const value=raw.trim();
  // Reject spreadsheet formula values rather than corrupt master identities.
  if((required&&!value)||value.length>max||/^[=+\-@＝＋－＠]/u.test(value)||/[\u0000-\u001f\u007f]/u.test(value))throw Error("勘定科目・補助科目・税区分の入力を確認してください");
  return value;
}
function account(v:JournalAccount){return {account:field(v.account,30),sub:field(v.sub,30,false)};}
export function journalEntries(events:readonly JournalEvent[],settings:JournalSettings):JournalEntry[]{
  const groups=settings.granularity==="transaction"?events:[...events.reduce((map,e)=>{
    for(const part of e.parts){
      const key=JSON.stringify([e.date,e.kind,methodKey(e),part.rate]);
      const previous=map.get(key);
      if(previous){const p=previous.parts[0];p.gross=add(p.gross,part.gross);p.tax=add(p.tax,part.tax);}
      else map.set(key,{...e,id:"D-"+e.date+"-"+e.kind+"-"+methodKey(e)+"-"+part.rate,parts:[{...part}],note:undefined,transactionId:undefined});
    }return map;
  },new Map<string,JournalEvent>()).values()];
  return groups.flatMap(e=>{
    if(!e.parts.length)return [];
    const money=account(settings.settlements[methodKey(e)]??defaultSettlement(e.cash));
    const income=account(returnTax(e.kind)?settings.refund:settings.revenue);
    const rows=e.parts.map(p=>{
      const code=field(settings.tax[p.rate][returnTax(e.kind)?"refund":"sale"],40);
      const a={...money,taxCode:"対象外",gross:p.gross,tax:0};
      const b={...income,taxCode:code,gross:p.gross,tax:settings.taxExempt?0:p.tax};
      return reversal(e.kind)?{debit:b,credit:a,rate:p.rate}:{debit:a,credit:b,rate:p.rate};
    });
    return [{id:e.id,date:e.date,kind:e.kind,rows,...(settings.format==="generic"?{transactionId:e.transactionId??e.id,...(e.note?{note:e.note}:{})}:{})}];
  });
}
export function journalSummary(events:readonly JournalEvent[]){
  let sold=0,returned=0,tax=0,zero=0;
  for(const event of events){if(!event.parts.length)zero++;for(const p of event.parts){
    if(reversal(event.kind)){returned=add(returned,p.gross);tax-=p.tax;}else{sold=add(sold,p.gross);tax+=p.tax;}
  }}
  return {count:events.length,zero,sold,returned,net:sold-returned,tax};
}
