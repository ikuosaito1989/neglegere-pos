import { z } from "zod";

const actions = ["aggregate","inventory",
  "product-info","refund-details","latest","cash","reorder","clarify"] as const;
const metrics = ["none","net-sales","sales-before-returns","checkouts","net-units","refund-amount","refund-count","average-checkout","stock"] as const;
const groups = ["none","total","day","weekday","hour","product","payment"] as const;
const periods = ["none","today","yesterday","day-before-yesterday","this-week","last-week","this-month","last-month","rolling","range"] as const;
const orders = ["natural","highest","lowest"] as const;
const payments = ["all","現金","QR決済","クレジットカード","その他"] as const;
const comparisons = ["none","previous-period"] as const;
export const toolAnalysisPlan = z.object({
  action:z.enum(actions), metric:z.enum(metrics), group:z.enum(groups), period:z.enum(periods),
  days:z.number().int().min(0).max(366), start:z.string().max(10), end:z.string().max(10),
  from:z.number().int().min(0).max(23), to:z.number().int().min(1).max(24),
  product:z.string().max(100), payment:z.enum(payments), order:z.enum(orders),
  limit:z.number().int().min(1).max(20), stockLimit:z.number().int().min(-1).max(1000000),
  comparison:z.enum(comparisons), includeEmpty:z.boolean(), confirm:z.boolean()
}).strict();
export type ToolAnalysisPlan=z.infer<typeof toolAnalysisPlan>;
export const clarificationPlan:ToolAnalysisPlan={action:"clarify",metric:"none",group:"none",period:"none",days:0,start:"",end:"",from:0,to:24,product:"",payment:"all",order:"natural",limit:5,stockLimit:-1,comparison:"none",includeEmpty:false,confirm:false};
const dated=new Set(["aggregate","refund-details"]);
const productMetrics=new Set(["net-sales","sales-before-returns","net-units","refund-amount"]);
const productQuery=new Set(["inventory","product-info","aggregate"]);
const validDate=(v:string)=>/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
export function validateToolPlan(value:unknown,question:string,history:string[]):ToolAnalysisPlan {
  const parsed=toolAnalysisPlan.safeParse(value);
  if(!parsed.success)return clarificationPlan;
  const p=parsed.data;
  if(p.action==="clarify")return clarificationPlan;
  if(dated.has(p.action)!==(p.period!=="none")||(p.period==="rolling")!==(p.days>0)||p.from>=p.to)return clarificationPlan;
  if(p.period==="range"){
    if(!validDate(p.start)||!validDate(p.end)||p.start>p.end||(Date.parse(p.end)-Date.parse(p.start))/86400000>365)return clarificationPlan;
  }else if(p.start||p.end)return clarificationPlan;
  if(!dated.has(p.action)&&(p.from!==0||p.to!==24||p.payment!=="all"))return clarificationPlan;
  if(p.product){
    const name=p.product.trim().normalize("NFKC").replace(/\s/g,"");
    if(!productQuery.has(p.action)||!name||![question,...history].some(q=>q.normalize("NFKC").replace(/\s/g,"").includes(name)))return clarificationPlan;
  }
  if(p.action==="aggregate"){
    if(p.metric==="none"||p.metric==="stock"||p.group==="none"||p.stockLimit!==-1)return clarificationPlan;
    if((p.group==="product"||p.product)&&!productMetrics.has(p.metric))return clarificationPlan;
    if(p.comparison!=="none"&&p.group!=="total")return clarificationPlan;
    if(p.includeEmpty&&!["day","weekday","hour","product"].includes(p.group))return clarificationPlan;
    if(p.includeEmpty&&p.metric==="average-checkout")return clarificationPlan;
    if(p.group==="total"&&p.order!=="natural")return clarificationPlan;
  }else {
    if(p.comparison!=="none"||p.includeEmpty)return clarificationPlan;
    if(p.action==="product-info"){
      if(!p.product||p.metric!=="none"||p.group!=="none"||p.order!=="natural"||p.stockLimit!==-1)return clarificationPlan;
    } else if(p.action==="inventory"){
      if(p.metric!=="stock"||!["total","product"].includes(p.group)||p.period!=="none")return clarificationPlan;
    }else if(p.metric!=="none"||p.group!=="none"||p.order!=="natural"||p.stockLimit!==-1||p.product||p.payment!=="all")return clarificationPlan;
  }
  return p;
}
export const analysisTool = {
  type:"function" as const,name:"analyze_store",strict:true,
  description:"現在選択中の共有店舗の売上・返品・商品・在庫・現金残高を端末内で読み取り集計する。店舗名、店舗ID、取引ID、顧客情報・金額の回答を入力しない。自由なSQLや他店舗、更新、削除は不可。質問の意味が曖昧ならconfirm=trueを指定して候補のみ確認するかaction=clarify。対応しない条件ならclarify。実データの結果をモデルに返さない。",
  parameters:{type:"object",additionalProperties:false,properties:{
    action:{type:"string",enum:actions,description:"aggregate:売上や販売数などの汎用集計、inventory:現在庫、product-info:商品情報・価格・税率、refund-details:返品明細、latest:直近会計、cash:現金理論残高、reorder:発注候補、clarify:条件不明・非対応"},
    metric:{type:"string",enum:metrics,description:"aggregateではnet-sales=返品取消後純売上、sales-before-returns=会計時売上、checkouts=会計件数、net-units=純販売数量、refund-amount=返品取消金額、refund-count=返品取消件数、average-checkout=1会計平均額（返品前）。inventoryはstock、product-info等その他none。"},
    group:{type:"string",enum:groups,description:"aggregateはtotal/日day/曜日weekday/時hour/商品product/決済payment。商品別や商品指定はnet-sales,sales-before-returns,net-units,refund-amountのみ。inventoryはtotal又はproduct。他はnone。"},
    period:{type:"string",enum:periods,description:"明示された売上期間。rollingは今日を含む日数、rangeはstart/endの日本時間の日付。期間が不明ならconfirm=trueかclarify。現在庫、商品情報、直近会計、現金残高、発注候補はnone。"},
    days:{type:"integer",description:"rollingの場合1〜366、その他0。週間は7倍。"},
    start:{type:"string",description:"rangeのみYYYY-MM-DDの開始日、それ以外空文字。"},
    end:{type:"string",description:"rangeのみYYYY-MM-DDの終了日、それ以外空文字。"},
    from:{type:"integer",description:"JST時刻の開始0〜23、時間指定なし0。"},
    to:{type:"integer",description:"JST時刻の終了1〜24（未満）、時間指定なし24。"},
    product:{type:"string",description:"商品絞り込みは利用者が質問に書いた正確な商品名のみ。なしは空文字。名称を推測・創作しない。"},
    payment:{type:"string",enum:payments,description:"決済方法の絞り込み、指定なしall。QR決済の特定事業者は記録されないため不明ならclarify。"},
    order:{type:"string",enum:orders,description:"自然順natural、高い順highest、低い順lowest。最高・最低を知りたい場合limit=1。"},
    limit:{type:"integer",description:"結果件数1〜20、指定なし5。最高1件の場合同額もローカルで表示。"},
    stockLimit:{type:"integer",description:"inventoryの数量以下で絞り込み。-1は指定なし、在庫切れ0、その他-1。"},
    comparison:{type:"string",enum:comparisons,description:"aggregateのtotalのみprevious-period（直前の同じ日数）比較、指定なしnone。"},
    includeEmpty:{type:"boolean",description:"該当取引のない日/曜日/時間も0として含める場合や、商品別で販売実績0の登録商品も含める場合（売れ残り）true。通常false。平均には不可。"},
    confirm:{type:"boolean",description:"複数の解釈があり確認が必要ならtrue。この場合集計は行わない。"}
  },required:["action","metric","group","period","days","start","end","from","to","product","payment","order","limit","stockLimit","comparison","includeEmpty","confirm"]}
};
