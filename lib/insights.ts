import { assertSharedAvailable } from "./logout-state";
import { lookup, lookupRange, type Lookup, type DetailTarget } from "./store-questions";
import { executeStoreQuery, QUERY_MAX_ROWS } from "./query-runtime";
import type { StoreQuery } from "./store-query";
import type { QueryPresentation } from "./query-presentation";
import { aggregateTool, toolRange } from "./tool-aggregate";
import type { ToolAnalysisPlan } from "./tool-analysis-plan";
import { db, type Product, type Sale, type Item } from "./db";
import { day } from "./sales";
import { salesDocuments } from "./sales-documents";
import { remoteId, useShared } from "./shared";
import { sessionHash } from "./shared-offline";
import { reconcileTotals } from "./cash-model";
import { readOpenCash } from "./report-read";
import { ensureReportIndex, readPeriodRows, historicalProductIds } from "./report-index";

export const prompts = [
  "今日の売上",
  "昨日の返品",
  "今月の決済方法別売上",
  "先月比",
  "今月の曜日別売上",
  "今月の売れ筋",
  "今月の販売数下位",
  "在庫5個以下",
  "発注候補",
  "レジ締め",
];
export function parseInsight(q: string) {
  if (Array.from(q).length > 100) return;
  if (
    /^(今日|昨日|今月|先月)(の)?(在庫|レジ締め|先月比|発注候補)/.test(
      q.replace(/\s/g, ""),
    )
  )
    return;
  return /^(今日|昨日|今月|先月)?(?:の)?(売上げ?|返品|決済方法別売上|売れ筋|ランキング|販売数下位|曜日別売上|先月比|在庫([0-9]{1,6})個以下|在庫切れ|発注候補|レジ締め)(?:は|を教えて)?[?？]?$/.exec(
    q.normalize("NFKC").replace(/\s/g, ""),
  );
}
const yen = (n: number) => n.toLocaleString("ja-JP") + "円";
export function analyze(
  query: RegExpExecArray,
  products: Product[],
  sales: Sale[],
  items: Item[],
  now = new Date(),
  targets:DetailTarget[]=[],

) {
  const [, period, kind, n] = query;
  const date = (offset: number, d: number) =>
    day(new Date(now.getFullYear(), now.getMonth() + offset, d).getTime());
  const today = date(0, now.getDate()),
    yesterday = date(0, now.getDate() - 1);
  function link(p: Product,index:number){
    if(index<5)targets.push({kind:"product",productId:p.id,label:p.name});
    return p.name;
  }
  const catalog = products.filter((p) => !p.deleted);
  const stock = catalog
    .filter((p) => p.stock !== null)
    .sort((a, b) => a.stock! - b.stock!);
  const list = (rows: string[]) =>
    rows.length
      ? rows.slice(0, 5).join("、") +
        (rows.length > 5 ? " ほか" + (rows.length - 5) + "件" : "")
      : "該当なし";
  if (kind.startsWith("在庫"))
    return (
      "現在の在庫（管理対象のみ）：" +
      list(
        stock
          .filter((p) => p.stock! <= Number(n ?? 0))
          .map((p,i) => link(p,i) + " " + p.stock + "個"),
      )
    );
  const weekdays: number[] = Array(7).fill(0);
  const report = (start: string, end: string) =>
    salesDocuments(
      sales,
      items,
      { start, end },
      kind === "曜日別売上" ? weekdays : undefined,
    );
  if (kind === "先月比") {
    const current = Number(report(date(0, 1), today).売上報告書.rows[1][1]);
    const prior = Number(report(date(-1, 1), date(0, 0)).売上報告書.rows[1][1]);
    return (
      "今月累計 " +
      yen(current) +
      " ／ 先月全体 " +
      yen(prior) +
      "（差額 " +
      yen(current - prior) +
      "）"
    );
  }
  const reorder = kind === "発注候補";
  const [start, end] = reorder
    ? [date(0, now.getDate() - 27), today]
    : period === "昨日"
      ? [yesterday, yesterday]
      : period === "今日"
        ? [today, today]
        : period === "先月"
          ? [date(-1, 1), date(0, 0)]
          : [date(0, 1), today];
  const result = report(start, end);
  const rows = result.売上報告書.rows;
  const prefix = start + (start === end ? "" : " ～ " + end) + "\n";
  if (kind === "曜日別売上")
    return (
      prefix +
      weekdays.map((v, i) => "日月火水木金土"[i] + " " + yen(v)).join("、")
    );
  if (kind === "決済方法別売上")
    return (
      prefix +
      list(
        rows
          .slice(6)
          .map(
            ([label, value]) =>
              String(label).split("（").slice(1).join("（").slice(0, -1) +
              " " +
              yen(Number(value)),
          ),
      )
    );
  if (kind === "返品") return prefix + "返品・取消 " + yen(Number(rows[5][1]));
  if (kind.startsWith("売上"))
    return (
      prefix +
      "純売上 " +
      yen(Number(rows[1][1])) +
      "（会計" +
      rows[2][1] +
      "件、返品・取消 " +
      yen(Number(rows[5][1])) +
      "）"
    );
  const units = new Map<string, number>();
  for (const [id, , , count] of result.商品別売上表.rows)
    units.set(String(id), (units.get(String(id)) ?? 0) + Number(count));
  const qty = (p: Product) => units.get(p.id) ?? 0;
  if (reorder)
    return (
      prefix +
      "直近28日の純販売数から、在庫が7日分未満の商品を抽出（目安）：" +
      list(
        stock
          .filter((p) => qty(p) > 0 && p.stock! < qty(p) / 4)
          .map((p,i) => link(p,i) + " 残" + p.stock + "個"),
      )
    );
  const low = kind === "販売数下位";
  return (
    prefix +
    "現行商品の純販売数" +
    (low ? "下位" : "上位") +
    "：" +
    list(
      catalog
        .filter((p) => low || qty(p) > 0)
        .sort((a, b) => (qty(a) - qty(b)) * (low ? 1 : -1))
        .map((p,i) => link(p,i) + " " + qty(p) + "個"),
    )
  );
}
export function identity() {
  assertSharedAvailable();
  const { active, account, offline, error, pendingCount } =
    useShared.getState();
  const token = localStorage.getItem("pos.session");
  if (
    !remoteId ||
    remoteId !== localStorage.getItem("pos.remote") ||
    !token ||
    !navigator.onLine ||
    document.hidden ||
    offline ||
    error ||
    pendingCount ||
    localStorage.getItem("pos.sharedScopeBlocked:"+remoteId) ||
    (localStorage.getItem("pos.sharedConfirmedRole:"+remoteId)!==null&&localStorage.getItem("pos.sharedConfirmedRole:"+remoteId)!==active?.role) ||
    active?.id !== remoteId ||
    !["owner", "staff"].includes(active.role) ||
    !account?.stores.some((s) => s.id === remoteId && s.role === active.role)
  )
    throw Error();
  return { token, store: remoteId, role: active.role };
}
export async function permission(nonce: string, action: object) {
  const { token, store, role } = identity();
  const r = await fetch("https://neglegere.com/api/pos/help", {
    method: "POST",
    credentials: "include",
    cache: "no-store",
    redirect: "error",
    headers: { "Content-Type": "application/json", "X-Pos-Session": token },
    body: JSON.stringify({ ...action, nonce, store }),
    signal: AbortSignal.timeout("question" in action ? 20000 : 6000),
  });
  if (r.status === 429) throw Error("limit");
  if (!r.ok) throw Error();
  const grant = await r.json();
  const current = identity();
  if (current.token !== token || current.role !== role) throw Error();
  if (grant.updated === true && role === "owner" && "staff" in action)
    return grant;
  if (role === "staff" && /^[a-f0-9]{16}$/.test(grant.code)) return grant;
  if (
    role !== grant.role ||
    !Number.isSafeInteger(grant.version) ||
    !/^[a-f0-9]{64}$/.test(grant.scope)
  )
    throw Error();
  return grant;
}
async function withSnapshot<T>(version:number,cash:boolean,read:()=>Promise<T>,indexed=false){
  const {token,role,store}=identity(),digest=await sessionHash(token), database=db;
  const guard=()=>{
    const current=identity();
    if(database!==db||current.token!==token||current.role!==role||current.store!==store)throw Error();
  };
  const validate=async()=>{
    guard();
    const snap=await database.sharedSync.get("snapshot");
    if(!snap||snap.shop.id!==store||snap.shop.role!==role||snap.tokenHash!==digest||snap.version!==version||
       snap.dirtyProductIds?.length||await database.pendingSales.count()||await database.sharedImports.count())throw Error();
    guard();
  };
  const tables=[database.sharedSync,database.pendingSales,database.sharedImports];
  if(indexed){
    await database.transaction("r",tables,validate);
    await ensureReportIndex(database,guard);
  }
  return database.transaction("r",[
    ...tables,database.products,database.sales,database.saleItems,
    ...(cash?[database.cashSessions,database.cashMovements]:[]),
    ...(indexed?[database.reportTotals,database.reportLedger]:[]),
  ],async()=>{
    await validate();
    const result=await read();
    guard();return result;
  });
}

export type DetailData = {product:Product} | {sale:Sale;items:Item[];refundId?:string};
export function readDetail(target:DetailTarget,version:number){
  return withSnapshot<DetailData>(version,false,async()=>{
    if(target.kind==="product"){
      const product=await db.products.get(target.productId);
      if(!product||product.deleted)throw Error();
      return {product};
    }
    const sale=await db.sales.get(target.saleId);
    if(!sale || (target.refundId && !sale.refunds?.some(r=>r.id===target.refundId && r.cancelledAt===undefined)))throw Error();
    const items=await db.saleItems.where("saleId").equals(sale.id).toArray();
    return {sale,items,refundId:target.refundId};
  });
}

export async function readInsight(query: RegExpExecArray | Lookup, version: number,targets:DetailTarget[]=[]) {
  const {role}=identity(),now=Date.now();
  const cash = Array.isArray(query) && query[2] === "レジ締め";
  if (cash && (role !== "owner" || !useShared.getState().account?.cashClosing))throw Error();
  const stock="kind" in query ? query.kind==="stock" : query[2].startsWith("在庫");
  const latest="kind" in query&&query.kind==="latest";
  const indexed=!stock&&!latest;
  return withSnapshot(version,cash,async()=>{
    if(cash){
      const open=await readOpenCash(db),totals=await db.reportTotals.get("global");
      if(!totals?.ready)throw Error("レジ締めを読み直してください");
      return open?"営業中の現金理論残高 "+yen(reconcileTotals(open,await db.cashMovements.where("sessionId").equals(open.id).toArray(),totals.cash).expected):"開いているレジはありません。";
    }
    if("kind" in query){
      if(query.kind==="stock")return lookup(query,[],[],await db.products.toArray(),now,targets);
      if(query.kind==="latest"){
        // Original reduction traversed primary-key order and retained the
        // first of simultaneous checkouts.
        const last=await db.sales.orderBy("createdAt").last();
        const first=last?await db.sales.where("createdAt").equals(last.createdAt).first():undefined;
        return lookup(query,first?[first]:[],[],[],now,targets);
      }
      const range=lookupRange(query,now);
      if(!range)return lookup(query,[],[],[],now,targets);
      const {sales,items}=await readPeriodRows(db,range[0],range[1],false,true,QUERY_MAX_ROWS);
      const products=query.kind==="popular"?(await db.products.bulkGet([...new Set(items.map(item=>item.productId))])).filter((row):row is Product=>!!row):[];
      return lookup(query,sales,items,products,now,targets);
    }
    const kind=query[2],period=query[1],date=new Date(now);
    const needsProducts=stock||["発注候補","売れ筋","ランキング","販売数下位"].includes(kind);
    const products=needsProducts?await db.products.toArray():[];
    if(stock)return analyze(query,products,[],[],date,targets);
    const offset=(month:number,d:number)=>day(new Date(date.getFullYear(),date.getMonth()+month,d).getTime());
    const today=offset(0,date.getDate());
    const [start,end]=kind==="先月比"?[offset(-1,1),today]:
      kind==="発注候補"?[offset(0,date.getDate()-27),today]:
      period==="昨日"?[offset(0,date.getDate()-1),offset(0,date.getDate()-1)]:
      period==="今日"?[today,today]:period==="先月"?[offset(-1,1),offset(0,0)]:[offset(0,1),today];
    const rows=await readPeriodRows(db,start,end,true,true,QUERY_MAX_ROWS);
    return analyze(query,products,rows.sales,rows.items,date,targets);
  },indexed);
}

export async function readToolInsight(plan:ToolAnalysisPlan,version:number,targets:DetailTarget[]=[]){
  if(plan.confirm||plan.action==="clarify")throw Error();
  if(plan.action==="cash"||plan.action==="reorder"){
    const query=parseInsight(plan.action==="cash"?"レジ締め":"発注候補");
    if(!query)throw Error();
    return readInsight(query,version,targets);
  }
  if(plan.action==="latest")return readInsight({kind:"latest",period:"直近",from:0,to:24},version,targets);
  if(plan.action==="refund-details"){
    const range=toolRange(plan);
    if(!range)return "期間の指定を正確に確認できないため、回答できません。";
    const labels={today:"今日",yesterday:"昨日","day-before-yesterday":"一昨日","this-week":"今週","last-week":"先週","this-month":"今月","last-month":"先月",rolling:"直近"+plan.days+"日間",range:"指定期間",none:"指定期間"} as const;
    return readInsight({kind:"refund",period:labels[plan.period],range:[range.start,range.end],from:plan.from,to:plan.to},version,targets);
  }
  if(plan.action!=="inventory"&&plan.action!=="product-info"&&plan.action!=="aggregate")throw Error();
  const now=Date.now(),indexed=plan.action==="aggregate";
  return withSnapshot(version,false,async()=>{
    if(!indexed)return aggregateTool(plan,[],[],await db.products.toArray(),now,targets);
    const range=toolRange(plan,now);
    if(!range)return aggregateTool(plan,[],[],[],now,targets);
    const first=Date.parse(range.start+"T00:00:00Z"),last=Date.parse(range.end+"T00:00:00Z");
    const start=plan.comparison==="previous-period"?new Date(first-(last-first+86400000)).toISOString().slice(0,10):range.start;
    const rows=await readPeriodRows(db,start,range.end,false,true,QUERY_MAX_ROWS);
    // All products are necessary only for inventory/explicit name resolution
    // or inclusion of unsold registration rows. Otherwise load candidate IDs.
    const products=plan.product||plan.includeEmpty&&plan.group==="product"?await db.products.toArray():
      plan.group==="product"?(await db.products.bulkGet([...new Set(rows.items.map(item=>item.productId))])).filter((row):row is Product=>!!row):[];
    const aliases=plan.product?await historicalProductIds(db,plan.product):undefined;
    return aggregateTool(plan,rows.sales,rows.items,products,now,targets,aliases);
  },indexed);
}


// Only the currently authorized, complete shared-store snapshot is queried.
export async function readStoreQuery(query:StoreQuery,version:number,targets:DetailTarget[]=[],onPresentation?:(result:QueryPresentation)=>void){
  const products=query.from==="products";
  const items=query.from==="sale_lines";
  // Allowed date filters are ANDed. Use an inclusive superset for strict
  // inequalities; the existing validated query evaluator filters exactly.
  let start="0000-01-01",end="9999-12-31",bounded=false;
  if(!products)for(const condition of query.where){
    if(condition.field!=="date"||!/^\d{4}-\d{2}-\d{2}$/.test(condition.value))continue;
    const v=condition.value;
    if(["eq","gt","gte"].includes(condition.op)){start=v>start?v:start;bounded=true;}
    if(["eq","lt","lte"].includes(condition.op)){end=v<end?v:end;bounded=true;}
  }
  return withSnapshot(version,false,async()=>{
    try{
      if(bounded){
        const rows=await readPeriodRows(db,start,end,false,items,QUERY_MAX_ROWS);
        return executeStoreQuery(query,[],rows.sales,rows.items,targets,onPresentation);
      }
      if((products&&await db.products.count()>QUERY_MAX_ROWS)||
         (!products&&await db.sales.count()>QUERY_MAX_ROWS)||
         (items&&await db.saleItems.count()>QUERY_MAX_ROWS))
        return "データ量が集計の安全上限を超えたため回答できません。";
      return executeStoreQuery(query,products?await db.products.toArray():[],
        !products?await db.sales.toArray():[],items?await db.saleItems.toArray():[],targets,onPresentation);
    }catch{
      targets.length=0;
      return "クエリを安全かつ正確に実行できなかったため、回答できません。";
    }
  },bounded);
}
