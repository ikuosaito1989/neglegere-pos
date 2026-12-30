import type { Item, Product, Sale } from "./db";
import { activeRefunds, returnDay } from "./refunds";
import type { DetailTarget } from "./store-questions";
import type { ToolAnalysisPlan } from "./tool-analysis-plan";

const DAY=86400000, JST=9*3600000;
const yen=(value:number)=>Math.round(value).toLocaleString("ja-JP")+"円";
const count=(value:number,unit:string)=>value.toLocaleString("ja-JP")+unit;
const nameKey=(value:string)=>value.normalize("NFKC").replace(/\s/g,"");
export type DateRange={start:string;end:string};
const dateAt=(date:string)=>Date.parse(date+"T00:00:00+09:00");
const offset=(date:string,days:number)=>returnDay(dateAt(date)+days*DAY);
const age=(start:string,end:string)=>Math.round((dateAt(end)-dateAt(start))/DAY)+1;
function monthStart(today:string,offsetMonth:number){
  const [year,month]=today.split("-").map(Number);
  return new Date(Date.UTC(year,month-1+offsetMonth,1)).toISOString().slice(0,10);
}
export function toolRange(plan:ToolAnalysisPlan,now=Date.now()):DateRange|null{
  const today=returnDay(now);
  const monday=offset(today,-(new Date(dateAt(today)+JST).getUTCDay()+6)%7);
  let start:string,end:string;
  switch(plan.period){
    case "today":start=end=today;break;
    case "yesterday":start=end=offset(today,-1);break;
    case "day-before-yesterday":start=end=offset(today,-2);break;
    case "this-week":start=monday;end=today;break;
    case "last-week":start=offset(monday,-7);end=offset(monday,-1);break;
    case "this-month":start=monthStart(today,0);end=today;break;
    case "last-month":start=monthStart(today,-1);end=offset(monthStart(today,0),-1);break;
    case "rolling":start=offset(today,1-plan.days);end=today;break;
    case "range":start=plan.start;end=plan.end;break;
    default:return null;
  }
  return Number.isFinite(age(start,end))&&age(start,end)>=1&&age(start,end)<=366&&end<=today?{start,end}:null;
}
const metricLabels:Record<ToolAnalysisPlan["metric"],string>={
  none:"", "net-sales":"純売上（返品・取消反映）", "sales-before-returns":"会計時売上（返品・取消前）",
  checkouts:"会計件数（取消前）","net-units":"純販売数量（返品・取消反映）","refund-amount":"返品・取消金額",
  "refund-count":"返品・取消件数","average-checkout":"1会計平均額（返品・取消前）",stock:"現在庫"
};
const groupLabels:Record<ToolAnalysisPlan["group"],string>={none:"",total:"合計",day:"日別",weekday:"曜日別",hour:"時間帯別",product:"商品別",payment:"決済方法別"};
function showRange(range:DateRange,plan:ToolAnalysisPlan){
 return range.start.replaceAll("-","/")+(range.end===range.start?"":"〜"+range.end.replaceAll("-","/"))+(plan.from===0&&plan.to===24?"":" "+plan.from+"時〜"+plan.to+"時未満")+"（日本時間）";
}
export function describeTool(plan:ToolAnalysisPlan,now=Date.now()){
 const range=toolRange(plan,now);
 if(plan.action==="clarify")return "";
 const scope=range?showRange(range,plan)+"の":"";
 if(plan.action==="latest")return "直近の会計明細";
 if(plan.action==="cash")return "現在のレジ現金理論残高";
 if(plan.action==="reorder")return "発注候補";
 if(plan.action==="product-info")return "商品「"+plan.product+"」の登録情報";
 if(plan.action==="refund-details")return scope+"返品明細";
 return scope+(plan.product?plan.product+"の":"")+(plan.payment!=="all"?plan.payment+"の":"")+metricLabels[plan.metric]+groupLabels[plan.group]+(plan.order==="highest"?" 上位"+plan.limit+"件":plan.order==="lowest"?" 下位"+plan.limit+"件":"")+(plan.comparison==="previous-period"?"（直前同日数と比較）":"");
}
type Bucket={key:string;label:string;amount:number;events:number};
function collect(plan:ToolAnalysisPlan,range:DateRange,sales:Sale[],items:Item[],products:Product[],productId:string|undefined){
  const groups=new Map<string,Bucket>();
  const fullTime=plan.from===0&&plan.to===24;
  const clock=(time:number)=>new Date(time+JST).getUTCHours();
  const bySale=new Map<string,Item[]>();
  for(const item of items){const rows=bySale.get(item.saleId)??[];rows.push(item);bySale.set(item.saleId,rows)}
  const names=new Map(products.map(p=>[p.id,p.name]));
  let unknown=0;
  function bucket(key:string,label:string){
    const row=groups.get(key)??{key,label,amount:0,events:0};groups.set(key,row);return row;
  }
  if(plan.group==="total")bucket("total","合計");
  if(plan.includeEmpty){
    if(plan.group==="day"){for(let d=range.start;d<=range.end;d=offset(d,1))bucket(d,d.replaceAll("-","/"));}
    if(plan.group==="weekday")for(let d=0;d<7;d++)bucket(String(d),"日月火水木金土"[d]+"曜日");
    if(plan.group==="hour")for(let h=plan.from;h<plan.to;h++)bucket(String(h).padStart(2,"0"),h+"時台");
    if(plan.group==="product")for(const p of products)if(!p.deleted&&(!productId||p.id===productId))bucket(p.id,p.name);
  }
  for(const sale of sales){
    if(plan.payment!=="all"&&plan.payment!==sale.method)continue;
    const saleItems=bySale.get(sale.id)??[];
    type Line={id:string;name:string;amount:number;units:number};
    const lines:Line[]=saleItems.map(i=>({id:i.productId,name:i.name,amount:i.net,units:i.quantity}));
    const movements:{time:number;date:string;kind:"sale"|"refund";amount:number;lines:Line[];unknownTime:boolean}[]=[
      {time:sale.createdAt,date:returnDay(sale.createdAt),kind:"sale",amount:sale.total,lines,unknownTime:false}
    ];
    if(sale.void)movements.push({time:sale.updatedAt,date:returnDay(sale.updatedAt),kind:"refund",amount:sale.total,lines,unknownTime:false});
    for(const r of activeRefunds(sale)){
      const date=r.returnDate??returnDay(r.createdAt);
      movements.push({time:r.createdAt,date,kind:"refund",amount:r.lines.reduce((n,l)=>n+l.net,0),unknownTime:date!==returnDay(r.createdAt),lines:r.lines.flatMap(l=>{
        const item=saleItems.find(i=>i.id===l.itemId);
        return item?[{id:item.productId,name:item.name,amount:l.net,units:l.quantity}]:[];
      })});
    }
    for(const m of movements){
      if(m.date<range.start||m.date>range.end)continue;
      if(m.unknownTime&&(!fullTime||plan.group==="hour")){unknown++;continue;}
      if(clock(m.time)<plan.from||clock(m.time)>=plan.to)continue;
      const selected=productId?m.lines.filter(l=>l.id===productId):m.lines;
      if(productId&&!selected.length)continue;
      function record(row:Bucket,amount:number,units:number){
        const isSale=m.kind==="sale";
        switch(plan.metric){
          case "net-sales":row.amount+=(isSale?1:-1)*amount;break;
          case "sales-before-returns":if(isSale)row.amount+=amount;break;
          case "checkouts":if(isSale)row.amount++;break;
          case "net-units":row.amount+=(isSale?1:-1)*units;break;
          case "refund-amount":if(!isSale)row.amount+=amount;break;
          case "refund-count":if(!isSale)row.amount++;break;
          case "average-checkout":if(isSale){row.amount+=amount;row.events++;}break;
        }
      }
      if(plan.group==="product"){
        for(const l of selected)record(bucket(l.id,names.get(l.id)??l.name),l.amount,l.units);
      }else {
        const weekday=new Date(m.date+"T00:00:00Z").getUTCDay();
        const key=plan.group==="day"?m.date:plan.group==="weekday"?String(weekday):plan.group==="hour"?String(clock(m.time)).padStart(2,"0"):plan.group==="payment"?sale.method:"total";
        const label=plan.group==="day"?m.date.replaceAll("-","/"):plan.group==="weekday"?"日月火水木金土"[weekday]+"曜日":plan.group==="hour"?clock(m.time)+"時台":plan.group==="payment"?sale.method:"合計";
        record(bucket(key,label),productId?selected.reduce((n,l)=>n+l.amount,0):m.amount,selected.reduce((n,l)=>n+l.units,0));
      }
    }
  }
  return {rows:[...groups.values()],unknown};
}
const valueOf=(row:Bucket,plan:ToolAnalysisPlan)=>plan.metric==="average-checkout"?(row.events?row.amount/row.events:null):row.amount;
function formatValue(value:number|null,plan:ToolAnalysisPlan){
 if(value===null)return "該当する会計なし";
 if(["checkouts","refund-count"].includes(plan.metric))return count(value,"件");
 if(["net-units","stock"].includes(plan.metric))return count(value,"個");
 return yen(value);
}
function rowsText(rows:Bucket[],plan:ToolAnalysisPlan,heading:string){
 if(!rows.length)return heading+"\n該当なし。";
 const natural=(a:Bucket,b:Bucket)=>["day","weekday","hour"].includes(plan.group)?a.key.localeCompare(b.key):a.label.localeCompare(b.label,"ja",{numeric:true});
 rows.sort((a,b)=>plan.order==="highest"?(valueOf(b,plan)??-Infinity)-(valueOf(a,plan)??-Infinity)||natural(a,b):plan.order==="lowest"?(valueOf(a,plan)??Infinity)-(valueOf(b,plan)??Infinity)||natural(a,b):natural(a,b));
 let limit=plan.limit;
 if(plan.order!=="natural"&&rows.length>limit&&valueOf(rows[limit-1],plan)!==null){
  const boundary=valueOf(rows[limit-1],plan);
  while(limit<rows.length&&valueOf(rows[limit],plan)===boundary)limit++;
 }
 const ties=plan.limit===1&&limit>1?"（同率"+limit+"件）":"";
 let answer=heading+ties;
 let shown=0;
 for(const row of rows.slice(0,limit)){
   const line="\n"+row.label+"："+formatValue(valueOf(row,plan),plan);
   if([...answer+line].length>284)break;
   answer+=line;shown++;
 }
 const omitted=Math.min(limit,rows.length)-shown;
 if(omitted>0)answer+="\n同条件ほか"+omitted+"件";
 if(plan.order==="natural"&&rows.length>limit)answer+="\nほか"+(rows.length-limit)+"件";
 return answer;
}
export function aggregateTool(plan:ToolAnalysisPlan,sales:Sale[],items:Item[],products:Product[],now=Date.now(),targets:DetailTarget[]=[],historicalMatches?:readonly string[]){
 if(plan.action==="product-info"){
   const matched=products.filter(p=>!p.deleted&&nameKey(p.name)===nameKey(plan.product));
   if(matched.length!==1)return "商品を特定できませんでした。登録した商品名で確認してください。";
   const p=matched[0];
   targets.push({kind:"product",productId:p.id,label:p.name});
   return p.name+"：価格 "+yen(p.price)+"、税率 "+(p.taxRate??0)+"%、"+(p.stock===null?"在庫管理対象外":"現在庫 "+count(p.stock,"個"))+(p.category?"、カテゴリー "+p.category:"");
 }
 if(plan.action==="inventory"){
   const catalog=products.filter(p=>!p.deleted);
   const matched=plan.product?catalog.filter(p=>nameKey(p.name)===nameKey(plan.product)):catalog;
   if(plan.product&&matched.length!==1)return "商品を特定できませんでした。登録した商品名で確認してください。";
   if(plan.product&&matched[0].stock===null)return matched[0].name+"は在庫管理の対象外です。";
   const rows=matched.filter(p=>p.stock!==null&&(plan.stockLimit<0||p.stock!<=plan.stockLimit));
   if(plan.group==="total")return describeTool(plan,now)+"（在庫管理対象のみ）："+count(rows.reduce((n,p)=>n+p.stock!,0),"個")+"（"+rows.length+"商品）";
   const buckets=rows.map(p=>({key:p.id,label:p.name,amount:p.stock!,events:0}));
   const result=rowsText(buckets,plan,"現在庫（在庫管理対象のみ"+(plan.stockLimit>=0?"、"+plan.stockLimit+"個以下":"")+"）");
   for(const row of buckets.slice(0,Math.min(5,plan.limit)))targets.push({kind:"product",productId:row.key,label:row.label});
   return result;
 }
 const range=toolRange(plan,now);
 if(!range)return "期間の指定を正確に確認できないため、回答できません。";
 const matching=new Set<string>();
 if(plan.product){
  for(const p of products)if(nameKey(p.name)===nameKey(plan.product))matching.add(p.id);
  if(historicalMatches){for(const id of historicalMatches)matching.add(id);}
  else for(const i of items)if(nameKey(i.name)===nameKey(plan.product))matching.add(i.productId);
  if(matching.size!==1)return "商品を特定できませんでした。登録した商品名で確認してください。";
 }
 const productId=matching.values().next().value as string|undefined;
 const {rows,unknown}=collect(plan,range,sales,items,products,productId);
 const dimension:Partial<Record<ToolAnalysisPlan["group"],string>>={day:"日",weekday:"曜日",hour:"時間帯",product:"商品",payment:"決済方法"};
 const heading=plan.limit===1&&plan.order!=="natural"&&dimension[plan.group]
  ? showRange(range,plan)+"で"+(plan.product?plan.product+"の":"")+(plan.payment!=="all"?plan.payment+"の":"")+metricLabels[plan.metric]+"が最も"+(plan.order==="highest"?"高かった":"低かった")+dimension[plan.group]+"は"+(plan.group==="day"&&!plan.includeEmpty?"（取引のある日）":"")
  : describeTool(plan,now)+(plan.group==="day"&&!plan.includeEmpty?"（取引のある日）":"");
 const unknownNote=unknown?"\n返品日と登録日が異なる"+unknown+"件は時刻不明のため除外。":"";
 if(plan.group==="total"){
   const current=valueOf(rows[0],plan);
   if(plan.comparison==="previous-period"){
    const previousRange={start:offset(range.start,-age(range.start,range.end)),end:offset(range.start,-1)};
    const prev=collect(plan,previousRange,sales,items,products,productId);
    const old=valueOf(prev.rows[0],plan);
    return heading+"："+formatValue(current,plan)+"\n比較："+showRange(previousRange,plan)+" "+formatValue(old,plan)+(current!==null&&old!==null?"\n差："+formatValue(current-old,plan):"")+unknownNote+(prev.unknown?"\n比較期間の時刻不明返品"+prev.unknown+"件除外。":"");
   }
   return heading+"："+formatValue(current,plan)+unknownNote;
 }
 return rowsText(rows,plan,heading)+unknownNote;
}
