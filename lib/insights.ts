import { assertSharedAvailable } from "./logout-state";
import { lookup, type Lookup, type DetailTarget } from "./store-questions";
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
import { reconcile } from "./cash-model";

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
async function withSnapshot<T>(version:number,cash:boolean,read:()=>Promise<T>){
  const {token,role,store}=identity(),digest=await sessionHash(token);
  return db.transaction(
    "r",
    [
      db.sharedSync,
      db.pendingSales,
      db.sharedImports,
      db.products,
      db.sales,
      db.saleItems,
      ...(cash ? [db.cashSessions, db.cashMovements] : []),
    ],
    async () => {
      const snap = await db.sharedSync.get("snapshot");
      if (
        !snap ||
        snap.shop.id !== store ||
        snap.shop.role !== role ||
        snap.tokenHash !== digest ||
        snap.version !== version ||
        snap.dirtyProductIds?.length ||
        (await db.pendingSales.count()) ||
        (await db.sharedImports.count()) ||
        identity().token !== token
      )
        throw Error();
      return read();
    },
  );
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
  const {role}=identity();
  const cash = Array.isArray(query) && query[2] === "レジ締め";
  if (cash && (role !== "owner" || !useShared.getState().account?.cashClosing))
    throw Error();
  return withSnapshot(version,cash,async()=>{
      if (cash) {
        const open = (await db.cashSessions.toArray()).find((s) => !s.close);
        return open
          ? "営業中の現金理論残高 " +
              yen(
                reconcile(
                  open,
                  await db.cashMovements.toArray(),
                  await db.sales.toArray(),
                ).expected,
              )
          : "開いているレジはありません。";
      }
      if ("kind" in query) {
        if (query.kind === "stock") return lookup(query, [], [], await db.products.toArray(),Date.now(),targets);
        return lookup(query, await db.sales.toArray(), await db.saleItems.toArray(), query.kind==="popular"?await db.products.toArray():[],Date.now(),targets);
      }
      const stock = query[2].startsWith("在庫");
      return analyze(
        query,
        await db.products.toArray(),
        stock ? [] : await db.sales.toArray(),
        stock ? [] : await db.saleItems.toArray(),new Date(),targets,
      );
    },
  );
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
  return withSnapshot(version,false,async()=>aggregateTool(plan,plan.action!=="aggregate"?[]:await db.sales.toArray(),plan.action!=="aggregate"?[]:await db.saleItems.toArray(),await db.products.toArray(),Date.now(),targets));
}


// Only the currently authorized, complete shared-store snapshot is queried.
export async function readStoreQuery(query:StoreQuery,version:number,targets:DetailTarget[]=[],onPresentation?:(result:QueryPresentation)=>void){
  return withSnapshot(version,false,async()=>{
    const products=query.from==="products";
    const sales=!products;
    const items=query.from==="sale_lines";
    if ((products&&await db.products.count()>QUERY_MAX_ROWS)||
        (sales&&await db.sales.count()>QUERY_MAX_ROWS)||
        (items&&await db.saleItems.count()>QUERY_MAX_ROWS))
      return "データ量が集計の安全上限を超えたため回答できません。";
    try{
      return executeStoreQuery(query,products?await db.products.toArray():[],
        sales?await db.sales.toArray():[],items?await db.saleItems.toArray():[],targets,onPresentation);
    }catch{
      targets.length=0;
      return "クエリを安全かつ正確に実行できなかったため、回答できません。";
    }
  });
}
