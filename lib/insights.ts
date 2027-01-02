import { native, bearer } from "./platform";
import { cloudHelpProof } from "./help-auth";
import { assertSharedAvailable } from "./logout-state";
import { lookup, lookupRange, type Lookup, type DetailTarget } from "./store-questions";
import { executeStoreQuery, QUERY_MAX_ROWS, type QuerySupplement } from "./query-runtime";
import {queryRequiresOwner,usesQueryField,usesHistoricalGross,type StoreQuery} from "./store-query";
import type { QueryPresentation } from "./query-presentation";
import { aggregateTool, toolRange } from "./tool-aggregate";
import type { ToolAnalysisPlan } from "./tool-analysis-plan";
import { db, type Product, type Sale, type Item } from "./db";
import { day } from "./sales";
import { salesDocuments } from "./sales-documents";
import { remoteId, useShared, api, type Account } from "./shared";
import { sessionHash } from "./shared-offline";
import { reconcileTotals } from "./cash-model";
import { readOpenCash } from "./report-read";
import { ensureReportIndex, readPeriodRows, historicalProductIds } from "./report-index";
import {z} from "zod";
import {profileAddress,storeProfileRecord} from "./store-profile-model";
import {readInventoryQueryHistory} from "./inventory-query";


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
  const proof=cloudHelpProof(token);
  if(native&&!proof)throw Error();
  const r = await fetch("https://neglegere.com/api/pos/help", {
    method: "POST",
    credentials: native ? "omit" : "include",
    cache: "no-store",
    redirect: "error",
    headers: { "Content-Type": "application/json", ...(proof?{"X-Pos-Help":proof}:{}), "X-Pos-Session": bearer(token), "X-Pos-Store":store },
    body: JSON.stringify({ ...action, nonce, store }),
    signal: AbortSignal.timeout("question" in action ? 20000 : 6000),
  });
  if (r.status === 429) throw Error("limit");
  if (!r.ok) throw Error();
  const grant = await r.json();
  const current = identity();
  if (cloudHelpProof(token)!==proof || current.token !== token || current.role !== role || current.store!==store) throw Error();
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
async function withSnapshot<T>(version:number,cash:boolean,read:()=>Promise<T>,indexed=false,extraTables:(typeof db.categories|typeof db.paymentQrs|typeof db.productImages|typeof db.sharedImageRefs)[]=[]){
  const {token,role,store}=identity(),digest=await sessionHash(token), database=db;
  const guard=()=>{
    const current=identity();
    if(database!==db||current.token!==token||current.role!==role||current.store!==store)throw Error();
  };
  const validate=async()=>{
    guard();
    const snap=await database.sharedSync.get("snapshot");
    if(!snap||snap.shop.id!==store||snap.shop.role!==role||snap.tokenHash!==digest||snap.version!==version||
       snap.dirtyProductIds?.length||await database.pendingSales.count()||await database.sharedImports.count()||await database.pendingProductSaves.count()||await database.pendingSettingsSaves.count()||await database.pendingInventoryAdjustments.count())throw Error();
    guard();
  };
  const tables=[database.sharedSync,database.pendingSales,database.sharedImports,database.pendingProductSaves,database.pendingSettingsSaves,database.pendingInventoryAdjustments];
  if(indexed){
    await database.transaction("r",tables,validate);
    await ensureReportIndex(database,guard);
  }
  return database.transaction("r",[
    ...tables,database.products,database.sales,database.saleItems,
    ...(cash?[database.cashSessions,database.cashMovements]:[]),...extraTables,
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
const receiptHistorySchema=z.array(z.object({issuedAt:z.iso.datetime(),saleAt:z.iso.datetime(),total:z.int().nonnegative()}).strict()).max(10000).transform(rows=>rows.map(row=>({...row,issuedAt:Date.parse(row.issuedAt),saleAt:Date.parse(row.saleAt)})));
const storageUsageSchema=z.object({
  store:z.uuid(),databaseBytes:z.int().nonnegative().nullable(),databaseAtLeast:z.boolean(),
  imageBytes:z.int().nonnegative().nullable(),imageAtLeast:z.boolean(),
  measuredAt:z.iso.datetime()
});
function requiresField(q:StoreQuery,fields:string[]){return fields.some(f=>usesQueryField(q,f));}
export async function readStoreQuery(query:StoreQuery,version:number,targets:DetailTarget[]=[],onPresentation?:(result:QueryPresentation)=>void,authorization?:{nonce:string;scope:string}){
  const {token,store,role}=identity();
  if(role==="cashier"||queryRequiresOwner(query)&&role!=="owner")throw Error("管理者のみ確認できます");
  const account=useShared.getState().account!;
  const cash=query.from==="cash_sessions"||query.from==="cash_movements";
  if((query.from==="inventory_movements"||query.from==="products"&&requiresField(query,["low_stock_threshold","low_stock"]))&&!account.inventoryManagement)
    return "この機能のデータを確認できないため回答できません。";
  if(cash&&!account.cashClosing || query.from==="receipt_history"&&!account.receipts ||
    ["products","sale_lines"].includes(query.from)&&(requiresField(query,["cost","gross_profit","cost_rate","gross_margin_rate"])||usesHistoricalGross(query))&&!account.productDetails)
    return "この機能のデータを確認できないため回答できません。";
  const guard=()=>{const current=identity();if(current.token!==token||current.store!==store||current.role!==role)throw Error();};
  const extra:QuerySupplement={};
  // Reads requiring network I/O are outside the IndexedDB transaction. They
  // remain same-store, read-only, authenticated and checked again against the
  // complete snapshot. No result or record data is included in model requests.
  if(query.from==="receipt_history" || query.from==="store_status"){
    await withSnapshot(version,false,async()=>{});
    if(query.from==="receipt_history"){
      if(!authorization)throw Error();
      const grant=await permission(authorization.nonce,{insight:"receipts",version});
      if(grant.scope!==authorization.scope||grant.version!==version||grant.role!==role)throw Error();
      if(grant.tooMany===true)return "領収書の発行履歴が集計の安全上限を超えたため回答できません。";
      extra.receiptHistory=receiptHistorySchema.parse(grant.records);
    }else{
      const state=useShared.getState(),active=state.active!;
      const members=requiresField(query,["member_count"])?await api<Account>("account",undefined,store,10000,undefined,token):state.account!;
      guard();if(!members.stores.some(row=>row.id===store&&row.role===role))throw Error();
      const fields=active.id===store?members.members.filter(m=>m.store===store):[];
      extra.storeStatus={name:active.name,role,memberCount:role==="owner"?fields.length:null,pendingCount:state.pendingCount,
        databaseBytes:null,imageBytes:null,databaseAtLeast:null,imageAtLeast:null,addressConfigured:null,phoneConfigured:null,taxRegistrationConfigured:null};
      if(requiresField(query,["data_bytes","image_bytes","data_at_least","image_at_least"])){
        if(role!=="owner"||!account.storageUsage)throw Error();
        const measured=storageUsageSchema.parse(await api("storageUsage",undefined,store,15000,undefined,token));
        guard();if(measured.store!==store)throw Error();
        Object.assign(extra.storeStatus!,{databaseBytes:measured.databaseBytes,imageBytes:measured.imageBytes,databaseAtLeast:measured.databaseAtLeast,imageAtLeast:measured.imageAtLeast});
      }
      if(requiresField(query,["address_configured","phone_configured","tax_registration_configured"])){
        if(!account.storeProfiles)throw Error();
        const record=storeProfileRecord.parse(await api("storeProfile",{op:"get"},store,10000,undefined,token));
        guard();Object.assign(extra.storeStatus!,{addressConfigured:!!profileAddress(record.profile),phoneConfigured:!!record.profile.phone,taxRegistrationConfigured:!!record.profile.registration});
      }
    }
    guard();
  }
  if(query.from==="inventory_movements"){
    await withSnapshot(version,false,async()=>{});
    const movements=await readInventoryQueryHistory(query,version,request=>api("inventoryHistory",request,store,15000,undefined,token),guard);
    guard();
    if(movements===null)return "在庫変更履歴が集計の安全上限を超えたため、期間を絞って質問してください。";
    extra.inventoryMovements=movements;
  }
  if(query.from==="staff_members"){
    if(role!=="owner")throw Error();
    await withSnapshot(version,false,async()=>{});
    const roster=await api<Account>("account",undefined,store,10000,undefined,token);
    guard();if(!roster.stores.some(row=>row.id===store&&row.role===role))throw Error();
    extra.staffMembers=roster.members.filter(m=>m.store===store&&(m.role==="staff"||m.role==="cashier")).map(m=>({name:m.name,role:m.role as "staff"|"cashier"}));
  }
  const products=query.from==="products"||query.from==="categories";
  const items=query.from==="sale_lines";
  const sales=["sales","sale_lines","refunds"].includes(query.from);
  // Allowed date filters on the original sale-event views can use the report
  // index. Refunds (including cancelled ones) must read the actual records.
  let start="0000-01-01",end="9999-12-31",bounded=false;
  if(query.from==="sales"||query.from==="sale_lines")for(const condition of query.where){
    if(condition.field!=="date"||!/^\d{4}-\d{2}-\d{2}$/.test(condition.value))continue;
    const v=condition.value;
    if(["eq","gt","gte"].includes(condition.op)){start=v>start?v:start;bounded=true;}
    if(["eq","lt","lte"].includes(condition.op)){end=v<end?v:end;bounded=true;}
  }
  const imageRegistration=query.from==="products"&&usesQueryField(query,"image_registered");
  const extraTables=query.from==="categories"?[db.categories]:query.from==="payment_methods"?[db.paymentQrs]:imageRegistration?[db.sharedImageRefs,db.productImages]:[];
  return withSnapshot(version,cash,async()=>{
    try{
      guard();
      if(bounded){
        const rows=await readPeriodRows(db,start,end,false,items,QUERY_MAX_ROWS);
        return executeStoreQuery(query,[],rows.sales,rows.items,targets,onPresentation,extra);
      }
      const limitError="データ量が集計の安全上限を超えたため回答できません。";
      if((products&&await db.products.count()>QUERY_MAX_ROWS)||(sales&&await db.sales.count()>QUERY_MAX_ROWS)||
        (items&&await db.saleItems.count()>QUERY_MAX_ROWS))return limitError;
      if(imageRegistration){
        // A committed indexed snapshot has the authoritative image references
        // even while JPEG downloads are pending. Legacy complete snapshots have
        // image records. Read just their primary keys, not binary data.
        const snapshot=await db.sharedSync.get("snapshot");
        if(!snapshot)throw Error();
        extra.productImageIds=await readImageRegistrationIds(db,!!snapshot.indexedImages);
      }
      if(query.from==="cash_sessions"){
        if(await db.cashSessions.count()>QUERY_MAX_ROWS)return limitError;
        extra.cashSessions=await db.cashSessions.toArray();
      }
      if(query.from==="cash_movements"){
        if(await db.cashMovements.count()>QUERY_MAX_ROWS)return limitError;
        extra.cashMovements=await db.cashMovements.toArray();
      }
      if(query.from==="categories"){
        if(await db.categories.count()>QUERY_MAX_ROWS)return limitError;
        extra.categories=await db.categories.toArray();
      }
      if(query.from==="payment_methods"){
        if(await db.paymentQrs.count()>10000)return limitError;
        extra.paymentMethods=[];
        // Project only method metadata; do not retain image bytes.
        await db.paymentQrs.each(({name,createdAt,updatedAt})=>extra.paymentMethods!.push({name,createdAt,updatedAt}));
      }
      guard();
      return executeStoreQuery(query,products?await db.products.toArray():[],sales?await db.sales.toArray():[],
        items?await db.saleItems.toArray():[],targets,onPresentation,extra);
    }catch{
      targets.length=0;
      return "クエリを安全かつ正確に実行できなかったため、回答できません。";
    }
  },bounded,extraTables);
}

/** Read only primary keys, safe inside the authorized snapshot transaction. */
export async function readImageRegistrationIds(database:typeof db,indexedImages:boolean){
  const table=indexedImages?database.sharedImageRefs:database.productImages;
  if(await table.count()>QUERY_MAX_ROWS)throw Error("query-limit");
  return new Set(await table.toCollection().primaryKeys());
}
