import type { Sale, Item, Product } from "./db";
import { activeRefunds, returnDay } from "./refunds";
export type DetailTarget = {label:string} & (
  | {kind:"product"; productId:string}
  | {kind:"sale"; saleId:string; refundId?:string}
);
export type Lookup = {
  kind: "latest" | "refund" | "sales" | "popular" | "payments" | "stock" | "daily-sales" | "peak-day" | "low-day";
  period: string;
  from: number;
  to: number;
  name?: string;
  details?: boolean;
  range?: [string,string];
};
const pad = (n:number) => String(n).padStart(2,"0");
const yen = (n:number) => n.toLocaleString("ja-JP")+"円";
export function lookupRange(q:Lookup,now=Date.now()){
  const midnight=Date.parse(returnDay(now)+"T00:00:00+09:00");
  const offset=(n:number)=>returnDay(midnight+n*86400000);
  const monday=-(new Date(midnight+32400000).getUTCDay()+6)%7;
  const month=offset(0).slice(0,7);
  const last=returnDay(Date.parse(month+"-01T00:00:00+09:00")-1).slice(0,7);
  const ranges:Record<string,string[]>={
    今日:[offset(0),offset(0)],昨日:[offset(-1),offset(-1)],一昨日:[offset(-2),offset(-2)],
    今週:[offset(monday),offset(0)],先週:[offset(monday-7),offset(monday-1)],
    今月:[month+"-01",offset(0)],先月:[last+"-01",returnDay(Date.parse(month+"-01T00:00:00+09:00")-1)]
  };
  const rolling = /^直近(\d{1,3})日間$/.exec(q.period);
  const days = rolling ? Number(rolling[1]) : 0;
  return q.range ?? (rolling && days >= 1 && days <= 366
    ? [offset(1-days),offset(0)]
    : ranges[q.period]);
}
export function lookup(q: Lookup,sales:Sale[],items:Item[],products:Product[],now=Date.now(),targets:DetailTarget[]=[]){
  if(q.kind==="latest"){
    const sale=sales.reduce<Sale|undefined>((last,row)=>!last || row.createdAt>last.createdAt?row:last,undefined);
    if(!sale)return "会計履歴はありません。";
    const label=new Date(sale.createdAt).toLocaleString("ja-JP",{timeZone:"Asia/Tokyo"})+"　"+yen(sale.total)+(sale.void?"（取消済み）":"");
    targets.push({kind:"sale",saleId:sale.id,label});
    return "直近の会計は "+label+" です。";
  }
  if(q.kind==="stock"){
    const match=products.filter(p=>!p.deleted && p.name.normalize("NFKC").replace(/\s/g,"")===q.name);
    if(match.length!==1)return "商品を特定できませんでした。登録した商品名で確認してください。";
    const p=match[0];
    targets.push({kind:"product",productId:p.id,label:p.name});
    return p.stock===null ? p.name+"は在庫管理の対象外です。" : p.name+"の在庫は現在"+p.stock+"個です。";
  }
  const range=lookupRange(q,now);
  if (!range) return "集計期間を指定してください。";
  const [start,end]=range;
  const timed=q.from!==0||q.to!==24;
  const label=q.period+(timed?" "+q.from+"時〜"+q.to+"時未満":"")+"（"+start.replaceAll("-","/")+(start===end?"":"〜"+end.replaceAll("-","/"))+"、日本時間）";
  const clock=(t:number)=>new Date(t+32400000);
  const matches=(time:number,date=returnDay(time))=>date>=start&&date<=end&&clock(time).getUTCHours()>=q.from&&clock(time).getUTCHours()<q.to;
  const bySale=new Map<string,Item[]>();
  for(const i of items){
    const list=bySale.get(i.saleId)??[];
    list.push(i); bySale.set(i.saleId,list);
  }
  const names=new Map<string,string>();
  const recent:Sale[]=[];
  const returns:{time:number;target:DetailTarget}[]=[];
  const units=new Map<string,number>(),methods=new Map<string,number>();
  const rows:{time:number;text:string}[]=[];
  const dailyTotals = new Map<string,{total:number;count:number}>();
  let total=0,count=0,refunds=0,unknown=0;
  for(const sale of sales){
    const lines=bySale.get(sale.id)??[];
    function record(value:number,date:string,checkout=false){
      total+=value;
      const day = dailyTotals.get(date) ?? {total:0,count:0};
      day.total+=value;
      if(checkout)day.count++;
      dailyTotals.set(date,day);
      methods.set(sale.method,(methods.get(sale.method)??0)+value);
    }
    function add(line:Item,n:number){
      names.set(line.productId,line.name);
      units.set(line.productId,(units.get(line.productId)??0)+n);
    }
    if(q.kind!=="refund"){
      for(const sign of [1,-1]){
        if(sign===-1&&!sale.void)continue;
        if(!matches(sign===1?sale.createdAt:sale.updatedAt))continue;
        if(sign===1){count++;if(q.kind==="sales" && q.details)recent.push(sale);}
        record(sign*sale.total,returnDay(sign===1?sale.createdAt:sale.updatedAt),sign===1);
        for(const line of lines)add(line,sign*line.quantity);
      }
    }
    for(const r of activeRefunds(sale)){
      const date=r.returnDate??returnDay(r.createdAt);
      if(date<start||date>end)continue;
      const changed=date!==returnDay(r.createdAt);
      if(timed&&changed){unknown++;continue}
      if(!matches(r.createdAt,date))continue;
      refunds++;
      const t=clock(r.createdAt);
      const stamp=date.slice(5).replace("-","/")+(changed?" 時刻不明":" "+pad(t.getUTCHours())+":"+pad(t.getUTCMinutes()));
      if(q.kind==="refund"){
        const name=lines.find(i=>i.id===r.lines[0]?.itemId)?.name??"商品名不明";
        returns.push({time:r.createdAt,target:{kind:"sale",saleId:sale.id,refundId:r.id,
          label:stamp+"　"+name+(r.lines.length>1?" ほか":"")+"　"+yen(r.lines.reduce((n,l)=>n+l.net,0))}});
      }
      for(const l of r.lines){
        const item=lines.find(i=>i.id===l.itemId);
        const name=item?.name??"商品名不明";
        if(q.kind==="refund")rows.push({time:r.createdAt,text:stamp+"　"+name+" ×"+l.quantity+"（"+yen(l.net)+"）"});
        if(item)add(item,-l.quantity);
        record(-l.net,date);
      }
    }
  }
  for(const row of returns.sort((a,b)=>b.time-a.time).slice(0,5))targets.push(row.target);
  for(const sale of recent.sort((a,b)=>b.createdAt-a.createdAt).slice(0,5)){
    targets.push({kind:"sale",saleId:sale.id,label:new Date(sale.createdAt).toLocaleString("ja-JP",{timeZone:"Asia/Tokyo"})+"　"+yen(sale.total)});
  }
  const note=unknown?"\n返品日と登録日が異なる"+unknown+"件は時刻不明のため除外しました。":"";
  const show=(list:string[])=>list.slice(0,5).join("\n")+(list.length>5?"\nほか"+(list.length-5)+"件":"");
  if(q.kind==="refund")return label+(refunds?"の返品は"+refunds+"件、計"+yen(-total)+"です。\n"+show(rows.sort((a,b)=>b.time-a.time).map(r=>r.text)):"に該当する返品は見つかりませんでした。")+note;
  if(q.kind==="sales")return label+"の純売上 "+yen(total)+"（会計"+count+"件）"+note;
  if(q.kind==="peak-day"||q.kind==="low-day"||q.kind==="daily-sales"){
    const periodLabel=q.period+"（"+start.replaceAll("-","/")+"〜"+end.replaceAll("-","/")+"、日本時間）";
    if(!dailyTotals.size)return periodLabel+"に会計・返品の記録はありません。";
    const entries=[...dailyTotals].sort(([a],[b])=>a.localeCompare(b));
    const format=([date,row]:[string,{total:number;count:number}])=>date.replaceAll("-","/")+"："+yen(row.total)+"（会計"+row.count+"件）";
    if(q.kind==="daily-sales")return periodLabel+"の日別純売上（取引のある日）\n"+show(entries.map(format))+note;
    const highest=q.kind==="peak-day";
    const extreme=entries.reduce((n,[,row])=>highest?Math.max(n,row.total):Math.min(n,row.total),highest?-Infinity:Infinity);
    const matches=entries.filter(([,row])=>row.total===extreme);
    return periodLabel+"で純売上が最も"+(highest?"高かった":"低かった")+"日は"+(matches.length===1?"、"+format(matches[0])+"です。":"同額で"+matches.length+"日あります。\n"+show(matches.map(format)))+note;
  }
  const entries=q.kind==="payments"?[...methods]:[...units].filter(([,n])=>n>0).sort((a,b)=>b[1]-a[1]);
  if(q.kind==="popular"){
    const active=new Set(products.filter(p=>!p.deleted).map(p=>p.id));
    for(const [id] of entries.slice(0,5))if(active.has(id))targets.push({kind:"product",productId:id,label:names.get(id)!});
  }
  return label+(q.kind==="payments"?"の決済別純売上":"の売れ筋（純販売数）")+"\n"+(show(entries.map(([name,n])=>(q.kind==="payments"?name:names.get(name))+" "+(q.kind==="payments"?yen(n):n+"個")))||"該当なし")+note;
}
