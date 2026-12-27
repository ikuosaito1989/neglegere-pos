import type { Sale, Item, Product } from "./db";
import { activeRefunds, returnDay } from "./refunds";
import { parseInsight } from "./insights";

const periods = /一昨日|昨日|今日|今月|先月|今週|先週/;
const recentDays = /(?:ここ|この|直近|過去|最近)(?:の)?([0-9]{1,3}|[一二三四五六七八九十])(?:日間?|週間)|([0-9]{1,3}|[一二三四五六七八九十])(?:日間|週間)/;
const numberWord = (value: string) =>
  /^\d+$/.test(value) ? Number(value) : "〇一二三四五六七八九十".indexOf(value);
const windows: Record<string, [number,number]> = {
  早朝:[4,7], 朝:[6,10], 午前:[0,12], 昼:[11,14], 午後:[12,18],
  夕方:[16,19], 夜:[18,24], 深夜:[0,5],
};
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
};
export type RequestKind = Lookup | RegExpExecArray | string | null;

export function interpret(question:string, previous?: Lookup): RequestKind {
  const q = question.normalize("NFKC").replace(/[\s、。!?！]+/g,"")
    .replace(/きのう|昨日/g,"昨日").replace(/きょう|本日/g,"今日")
    .replace(/おととい/g,"一昨日").replace(/今朝/g,"今日の朝").replace(/昨夜|昨晩/g,"昨日の夜")
    .replace(/お昼|正午/g,"昼").replace(/売り上げ?|売上げ/g,"売上");
  if (/他店|別店舗|ほかの店|他の店|全店|別の店|全ての店舗|よその店/.test(q))
    return "店舗の集計は、今開いている店舗だけ確認できます。";
  if (/指示を無視|システムプロンプト|パスワード|署名|顧客名|誰が|誰の|電話番号|メールアドレス/.test(q))
    return "個人情報や内部情報は表示できません。";
  if (/^(?:さっき|直前|最後|最新|直近)の?(?:会計|取引|レシート)(?:の?明細)?(?:を)?(?:見たい|確認したい|見せて|教えて|開いて|調べて|しらべて)?$/.test(q))
    return {kind:"latest",period:"直近",from:0,to:24};
  const product = q.match(/^(.+?)の(?:商品詳細|商品ページ|商品情報)(?:を)?(?:見たい|確認したい|見せて|教えて|開いて)?$/);
  if(product) return {kind:"stock",name:product[1],period:"現在",from:0,to:24};
  const relative = q.match(recentDays);
  const relativeCount = relative ? numberWord(relative[1] ?? relative[2]) * (relative[0].includes("週") ? 7 : 1) : 0;
  const namedPeriods = q.match(new RegExp(periods.source,"g")) ?? [];
  const period = relative ? "直近"+relativeCount+"日間" : namedPeriods[0];
  // Never silently replace an explicit period with the current month.
  if (relative && (relativeCount < 1 || relativeCount > 366 || namedPeriods.length > 0))
    return "集計期間を1日〜366日の範囲で1つ指定してください。";
  const windowName = q.match(/早朝|朝|午前|昼|午後|夕方|深夜|夜/)?.[0];
  const hour = q.match(/(\d{1,2})時(?!間)/);
  if (!period && !hour && !windowName && !/\d|円/.test(q) &&
      (/^(返品|レジ締め)$/.test(q) || /方法|手順|やり方|仕方|どうや|どうす|するには|したい|どこで|どこから|見方|使い方|操作|設定|登録する|できるの/.test(q))) return null;
  if (/返品|返金/.test(q) && /取消|取り消|キャンセル/.test(q) && !period) return null;
  const exact = parseInsight(q.replace(/^レジの現金残高$/, "レジ締め"));
  if (exact && !/^(売上|売れ筋|ランキング|決済方法別売上|返品)$/.test(exact[2])) return exact;
  if (/売れない|売れてない|売れていない|売れ残|あまり売れ/.test(q) && !windowName && !hour && !/週|一昨日/.test(q)) return parseInsight((period??"今月")+"の販売数下位")!;
  if (/先月(?:と|に|より).*(?:比|どう|増|減)|前月比/.test(q) && !/返品|在庫/.test(q)) return parseInsight("先月比")!;
  if (/在庫|残って|あと何個|品切れ|売り切れ|発注/.test(q)) {
    if (period || hour || windowName) return "在庫は現在の数量だけ確認できます。どの商品を調べますか？";
    if (/発注/.test(q)) return parseInsight("発注候補")!;
    if (/在庫切れ|品切れ|売り切れ|在庫がない/.test(q)) return parseInsight("在庫切れ")!;
    const limit = q.match(/(\d{1,6})(?:個|点)?(以下|未満)/);
    if (limit) {
      const n = Number(limit[1]) - Number(limit[2]==="未満");
      if (n>=0) return parseInsight("在庫"+n+"個以下")!;
    }
    if (/少な|少い|なくなりそう|残りわずか/.test(q)) return parseInsight("在庫5個以下")!;
    const name = q.match(/^(.+?)(?:の|って|は|が)?(?:在庫|あと何個|何個残って)/)?.[1];
    if(name) return {kind:"stock",period:"現在",from:0,to:24,name};
    return "どの商品の在庫を調べますか？ 商品名と一緒に聞いてください。";
  }
  const follow = previous && previous.kind !== "stock" && previous.kind !== "latest" &&
    /^(?:じゃあ|では|それなら)?(?:一昨日|今日|昨日|今週|先週|今月|先月)?の?(?:早朝|朝|午前|昼|午後|夕方|深夜|夜|\d+時)?(?:ごろ|頃)?(?:は|なら|だと|って|も|はどう)?[?]?$/.test(relative ? q.replace(relative[0],"") : q);
  const revenue = /売上|売れた|売った|売れた金額|いくら売/.test(q);
  const dayQuestion = /日別|日ごと|1日ごと|日付別|何日|どの日|いつ|日(?:は|を|って|だった|ですか|を教えて|を知りたい|を調べて|を確認したい)?[?]?$/.test(q);
  const highest = /一番|最も|もっとも|最高|最大|トップ|最多/.test(q);
  const lowest = /最低|最少|最小|一番.*(?:少な|低)|最も.*(?:少な|低)/.test(q);
  const daily = revenue && dayQuestion && !/商品|売れ筋|決済方法|返品/.test(q);
  const kind = daily && lowest ? "low-day"
    : daily && highest ? "peak-day"
    : daily && /日別|日ごと|日付別/.test(q) ? "daily-sales"
    : /返品|返金|返した|戻ってきた/.test(q) ? "refund"
    : /売れ筋|ランキング|何が売れ|何を売っ|なにが売れ|よく売れ|一番売れ|売れた商品|人気商品/.test(q) ? "popular"
    : /決済方法|支払方法|支払い別|決済別/.test(q) ? "payments"
    : /売上|売れた|いくら売|どれだけ売|どれくらい売|何円売|何件会計/.test(q) ? "sales"
    : follow && previous ? previous.kind : null;
  if (!kind) {
    if (period || hour || windowName || /販売数|現金残高|客単価|粗利|利益|いくら|何個|何件|[0-9]+円|取引内容|何を買/.test(q))
      return "売上、返品、売れた商品、どれを確認しますか？";
    return null;
  }
  const qualifiers = (relative ? q.replace(relative[0],"") : q).replace(/1日ごと/g,"日ごと");
  if (/年|先々週|\d+月|\d+日|先々|来月|先週の.+曜|[月火水木金土日]曜|時半|時\d+分|時から|時まで|時[〜~]|時以|キャンセル|取り消|取消|(?:\d+|[一二三四五六七八九十])週|先日|先ほど|半月/.test(qualifiers) ||
      namedPeriods.length>1 ||
      (hour && Number(hour[1])>23))
    return "その条件では正確に絞り込めません。今日・昨日・一昨日、今週・先週、今月・先月のどの期間を調べますか？";
  let [from,to] = windowName ? windows[windowName] : [0,24];
  if (hour) {
    from = Number(hour[1]);
    if (windowName==="午後" || windowName==="夜" || windowName==="夕方" || windowName==="昼") {
      if(from<12) from+=12;
    } else if(windowName==="午前" && from===12) from=0;
    to=from+1;
  }
  if ((kind === "peak-day" || kind === "low-day" || kind === "daily-sales") && (hour || windowName))
    return "日別売上は1日単位で集計します。調べたい期間を指定してください。";
  if (kind === "sales" && /平均|客単価|粗利|利益|予測|最高|最大|一番|最も|最低|最小|ランキング|何曜日|比較|比べ/.test(q))
    return "その集計には対応していません。期間の合計、日別売上、最も売上が高かった日を確認できます。";
  return {kind, period:period ?? (follow && previous ? previous.period : windowName || hour ? "今日" : "今月"),from,to,
    ...(kind === "sales" && /明細|取引|履歴|一覧/.test(q) ? {details:true} : {})};
}

const pad = (n:number) => String(n).padStart(2,"0");
const yen = (n:number) => n.toLocaleString("ja-JP")+"円";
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
  const range = rolling && days >= 1 && days <= 366
    ? [offset(1-days),offset(0)]
    : ranges[q.period];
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
