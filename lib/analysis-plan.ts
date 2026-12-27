import { z } from "zod";
import { interpret, type Lookup, type RequestKind } from "./store-questions";
import { parseInsight } from "./insights";

const periods = ["none", "today", "yesterday", "day-before-yesterday", "this-week", "last-week", "this-month", "last-month", "rolling"] as const;
const schema = z.object({
  kind: z.enum(["clarify","sales","peak-day","low-day","daily-sales","refund","popular","payments","stock","latest","stock-low","stockout","reorder","cash","compare-month","weekdays","low-popular"]),
  period: z.enum(periods),
  days: z.number().int().min(0).max(366),
  from: z.number().int().min(0).max(23),
  to: z.number().int().min(1).max(24),
  name: z.string().max(100),
  limit: z.number().int().min(0).max(1000000),
  details: z.boolean()
}).strict();
const labels: Record<Exclude<(typeof periods)[number],"rolling"|"none">,string> = {
  today:"今日", yesterday:"昨日", "day-before-yesterday":"一昨日",
  "this-week":"今週","last-week":"先週","this-month":"今月","last-month":"先月"
};
const clarification="質問の条件を正確に特定できなかったため、回答できません。";
const periodConflict="期間の指定を正確に解釈できなかったため、回答できません。";
const kindConflict="集計する内容を正確に特定できなかったため、回答できません。";
const dated = new Set(["sales","peak-day","low-day","daily-sales","refund","popular","payments","weekdays","low-popular"]);
const explicitPeriod = /今日|きょう|本日|昨日|きのう|一昨日|おととい|今週|先週|今月|先月|今朝|昨夜|昨晩|ここ|この|直近|過去|最近|(?:\d+|[一二三四五六七八九十])(?:日間|週間)/;
const dayKinds = new Set(["peak-day","low-day","daily-sales"]);
const interpretationLabels:Partial<Record<Lookup["kind"],string>>={
  sales:"純売上の合計", "peak-day":"純売上が最も高かった日", "low-day":"純売上が最も低かった日",
  "daily-sales":"日別の純売上", refund:"返品", popular:"販売数ランキング", payments:"決済方法別の純売上",
  stock:"指定商品の現在庫", latest:"直近の会計明細"
};
function withSuggestion(message:string, hint:RequestKind, question:string){
  if(!hint || typeof hint==="string" || !("kind" in hint))return message;
  const label=interpretationLabels[hint.kind];
  if(!label)return message;
  const prefix=explicitPeriod.test(question.normalize("NFKC"))&&hint.period!=="現在"&&hint.period!=="直近"?hint.period+(hint.from!==0||hint.to!==24?"の"+hint.from+"時〜"+hint.to+"時":"")+"の":"";
  return message+" もしかして「"+prefix+label+"」という意味ですか？";
}

/** Validate the model's read-only plan. Never execute model-generated code or
 * use an invented product identifier. Reject disagreements with explicit dates
 * and known, high-confidence daily aggregation requests instead of guessing. */
export function decodeAnalysisPlan(raw: unknown, question: string, history: string[], previous?: Lookup): NonNullable<RequestKind> {
  const hint=interpret(question,previous);
  const refuse=(reason=clarification)=>withSuggestion(reason,hint,question);
  const parsed=schema.safeParse(raw);
  if(!parsed.success)return refuse();
  const plan=parsed.data;
  if(plan.kind==="clarify")return refuse();
  if ((plan.period==="rolling")!==(plan.days>0) || dated.has(plan.kind)!==(plan.period!=="none") || plan.from>=plan.to ||
    (!["sales","refund","popular","payments"].includes(plan.kind) && (plan.from!==0||plan.to!==24)) ||
    (plan.kind!=="stock" && plan.name!=="") || (plan.kind!=="stock-low" && plan.limit!==0) ||
    (plan.details&&plan.kind!=="sales"))return clarification;
  const period=plan.period==="rolling"?"直近"+plan.days+"日間":plan.period==="none"?"":labels[plan.period];
  if(typeof hint==="string" && /その条件では正確に絞り込めません|集計期間を1日〜366日|その集計には対応していません|個人情報や内部情報|今開いている店舗だけ/.test(hint))return clarification;
  if(hint && typeof hint==="object" && "kind" in hint){
    if(explicitPeriod.test(question.normalize("NFKC")) && hint.period!=="現在" && hint.period!=="直近" && period!==hint.period)
      return refuse(periodConflict);
    if(dayKinds.has(hint.kind)&&hint.kind!==plan.kind)return refuse(kindConflict);
    if(hint.kind==="refund" && /返品|返金/.test(question) && plan.kind!=="refund")return refuse(kindConflict);
    if(hint.kind==="stock" && /在庫|残って|あと何個/.test(question) && plan.kind!=="stock")return refuse(kindConflict);
    if(hint.kind==="payments" && /決済別|支払|決済方法/.test(question) && plan.kind!=="payments")return refuse(kindConflict);
    if((hint.from!==0||hint.to!==24)&&(hint.from!==plan.from||hint.to!==plan.to))
      return refuse("時間帯の指定を正確に解釈できなかったため、回答できません。");
  }
  if(hint && Array.isArray(hint) && hint[1] && explicitPeriod.test(question.normalize("NFKC")) && period!==hint[1])
    return refuse(periodConflict);
  if(plan.details && !/明細|取引|履歴|一覧/.test(question) && !(previous?.details && /^(じゃあ|では|それなら)/.test(question)))return refuse(kindConflict);
  if(plan.kind==="stock"){
    const name=plan.name.normalize("NFKC").replace(/\s/g,"");
    if(!name||![question,...history].some(v=>v.normalize("NFKC").replace(/\s/g,"").includes(name)))return clarification;
    return {kind:"stock",period:"現在",from:0,to:24,name};
  }
  if(plan.kind==="latest")return {kind:"latest",period:"直近",from:0,to:24};
  const legacy={
    "stock-low":"在庫"+plan.limit+"個以下",stockout:"在庫切れ",reorder:"発注候補",
    cash:"レジ締め","compare-month":"先月比",weekdays:period+"の曜日別売上","low-popular":period+"の販売数下位"
  } as const;
  if(plan.kind in legacy)return parseInsight(legacy[plan.kind as keyof typeof legacy])??clarification;
  if(!period || !dated.has(plan.kind))return clarification;
  // The validated dated Lookup variants are exactly the following.
  if(plan.kind==="sales"||plan.kind==="peak-day"||plan.kind==="low-day"||plan.kind==="daily-sales"||plan.kind==="refund"||plan.kind==="popular"||plan.kind==="payments"){
    return {kind:plan.kind,period,from:plan.from,to:plan.to,...(plan.kind==="sales"&&plan.details?{details:true}:{})};
  }
  return clarification;
}
