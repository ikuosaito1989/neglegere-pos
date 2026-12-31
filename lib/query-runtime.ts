import type { Product, Sale, Item, PaymentQr } from "./db";
import { activeRefunds, refundTotal, returnDay } from "./refunds";
import type { DetailTarget } from "./store-questions";
import { queryColumn, filterLiteral, queryTitles, usesQueryField, usesHistoricalGross, validHistoricalGross, type StoreQuery } from "./store-query";
import { presentQueryResult, type QueryPresentation } from "./query-presentation";
import type { CashSession,CashMovement } from "./cash-model";
import {productMargins} from "./product-details";
import type {InventoryMovement} from "./inventory-model";
import {grossLineAmounts} from "./gross-profit";


type Cell = string | number | null;
type Row = { values: Record<string, Cell>; target?: DetailTarget; productIdentity?:string };
export type QuerySupplement={
  productImageIds?: ReadonlySet<string>;
  inventoryMovements?: InventoryMovement[];
  cashSessions?: CashSession[];
  cashMovements?: CashMovement[];
  categories?: {id:string;name:string;createdAt:number;updatedAt:number}[];
  paymentMethods?: Pick<PaymentQr,"name"|"createdAt"|"updatedAt">[];
  receiptHistory?: {issuedAt:number; saleAt:number; total:number}[];
  staffMembers?: {name:string;role:"staff"|"cashier"}[];
  storeStatus?: {name:string;role:"owner"|"staff";memberCount:number|null;pendingCount:number;
     databaseBytes:number|null;imageBytes:number|null;databaseAtLeast:boolean|null;imageAtLeast:boolean|null;
     addressConfigured:boolean|null;phoneConfigured:boolean|null;taxRegistrationConfigured:boolean|null};
};
const yesNo=(v:boolean)=>v?"yes":"no";
const presence=(v:boolean|null)=>v===null?null:yesNo(v);
const rate=(v:number|null|undefined)=>v===undefined||v===null?null:Math.round(v*100)/100;
function required<T>(v:T|undefined):T{if(v===undefined)throw Error("query-source-unavailable");return v;}

export const QUERY_MAX_ROWS = 100000;
const QUERY_MAX_GROUPS = 20000;
const norm = (s: string) =>
  s.normalize("NFKC").replace(/\s/g, "").toLowerCase();
const collator = new Intl.Collator("ja", { numeric: true });
const compare = (a: Cell, b: Cell) =>
  a === null
    ? b === null
      ? 0
      : 1
    : b === null
      ? -1
      : typeof a === "number" && typeof b === "number"
        ? a - b
        : collator.compare(String(a), String(b));
function deadline() {
  const start = performance.now();
  let steps = 0;
  return () => {
    if (steps++ % 512 === 0 && performance.now() - start > 2000)
      throw Error("query-limit");
  };
}
function dates(time: number, date = returnDay(time)) {
  const same = date === returnDay(time);
  const local = new Date(time + 9 * 3600000);
  return {
    date,
    month: date.slice(0, 7),
    weekday: "日月火水木金土"[new Date(date + "T00:00:00Z").getUTCDay()],
    hour: same ? local.getUTCHours() : null,
    clock: same ? local.toISOString().slice(11, 19) : null,
  };
}
function money(kind: string, amount: number) {
  return {
    net_amount: kind === "sale" ? amount : -amount,
    sale_amount: kind === "sale" ? amount : 0,
    refund_amount: kind === "sale" ? 0 : amount,
  };
}
function makeRows(
  q: StoreQuery,
  products: Product[],
  sales: Sale[],
  items: Item[],
  tick: () => void,
  extra: QuerySupplement,
) {
  const rows: Row[] = [];
  const gross=usesHistoricalGross(q);
  const push = (row: Row) => {
    if (rows.length >= QUERY_MAX_ROWS) throw Error("query-limit");
    rows.push(row);
  };
  if (q.from === "products") {
    for (const p of products) {
      tick();
      if (p.deleted) continue;
      const margin=productMargins(p.price,p.cost);
      push({
        values: {
          name: p.name,
          price: p.price,
          stock: p.stock,
          category: p.category,
          product_number:p.productNumber??null,
          barcode_registered:yesNo(!!p.scanCode),
          image_registered:extra.productImageIds?yesNo(extra.productImageIds.has(p.id)):null,
          stock_managed:yesNo(p.stock!==null),
          low_stock_threshold:p.stock===null?null:p.lowStockThreshold??null,
          low_stock:p.stock===null||p.lowStockThreshold==null?null:yesNo(p.stock<=p.lowStockThreshold),
          memo_present:yesNo(!!p.memo),
          cost:p.cost??null,
          gross_profit:margin?.gross??null,
          cost_rate:rate(margin?.costRate),
          gross_margin_rate:rate(margin?.grossRate),
          tax_rate: p.taxRate ?? 0,
          created_date: returnDay(p.createdAt),
          updated_date: returnDay(p.productUpdatedAt??p.updatedAt),
        },
        target: { kind: "product", productId: p.id, label: p.name },
      });
    }
    return rows;
  }
  function add(values:Record<string,Cell>){tick();push({values});}
  if(q.from==="inventory_movements"){
    for(const movement of required(extra.inventoryMovements))add({...dates(movement.createdAt),name:movement.productName,product_number:movement.productNumber??null,
      kind:movement.kind,reason:movement.reason??null,before:movement.before,after:movement.after,delta:movement.delta,cashier:movement.actor??null});
    return rows;
  }
  if(q.from==="cash_sessions"){
    for(const v of required(extra.cashSessions)){
      const summary=v.close?.summary;
      add({opened_date:returnDay(v.openedAt),opened_clock:dates(v.openedAt).clock,
        close_date:v.close?returnDay(v.close.at):null,close_clock:v.close?dates(v.close.at).clock:null,
        status:v.close?"closed":"open",opening_amount:v.opening,
        cash_sales:summary?.sales??null,cash_returns:summary?.returns??null,cash_return_cancellations:summary?.returnCancellations??null,
        deposits:summary?.deposits??null,withdrawals:summary?.withdrawals??null,expected_amount:summary?.expected??null,
        actual_amount:v.close?.actual??null,difference:v.close?.difference??null,
        opened_by:v.openedBy,closed_by:v.close?.by??null});
    }
    return rows;
  }
  if(q.from==="cash_movements"){
    for(const v of required(extra.cashMovements))add({...dates(v.at),movement:v.kind,amount:v.amount,
      net_amount:v.kind==="deposit"?v.amount:-v.amount,cashier:v.by,note_present:yesNo(!!v.note)});
    return rows;
  }
  if(q.from==="categories"){
    const counts=new Map<string,number>();
    for(const p of products){tick();if(!p.deleted)counts.set(p.category,(counts.get(p.category)??0)+1);}
    for(const c of required(extra.categories))add({category:c.name,created_date:returnDay(c.createdAt),
      updated_date:returnDay(c.updatedAt),product_count:counts.get(c.name)??0});
    return rows;
  }
  if(q.from==="payment_methods"){
    for(const v of required(extra.paymentMethods))add({name:v.name,created_date:returnDay(v.createdAt),updated_date:returnDay(v.updatedAt)});
    return rows;
  }
  if(q.from==="receipt_history"){
    for(const v of required(extra.receiptHistory))add({...dates(v.issuedAt),sale_date:returnDay(v.saleAt),sale_amount:v.total});
    return rows;
  }
  if(q.from==="staff_members"){
    for(const v of required(extra.staffMembers))add({display_name:v.name,role:v.role});
    return rows;
  }
  if(q.from==="store_status"){
    const v=required(extra.storeStatus);
    add({name:v.name,role:v.role,member_count:v.memberCount,pending_count:v.pendingCount,data_bytes:v.databaseBytes,
      image_bytes:v.imageBytes,data_at_least:presence(v.databaseAtLeast),image_at_least:presence(v.imageAtLeast),
      address_configured:presence(v.addressConfigured),phone_configured:presence(v.phoneConfigured),tax_registration_configured:presence(v.taxRegistrationConfigured)});
    return rows;
  }
  if(q.from==="refunds"){
    for(const sale of sales){
      tick();
      for(const v of sale.refunds??[]){
        const date=v.returnDate??returnDay(v.createdAt);
        add({...dates(v.createdAt,date),status:v.cancelledAt===undefined?"active":"cancelled",
          cancelled_date:v.cancelledAt===undefined?null:returnDay(v.cancelledAt),
          amount:refundTotal(v),quantity:v.lines.reduce((n,l)=>n+l.quantity,0),restocked:yesNo(v.restock),signed:yesNo(!!v.signed)});
      }
    }
    return rows;
  }
  const bySale = new Map<string, Item[]>(),
    byItem = new Map<string, Item>();
  if (q.from === "sale_lines")
    for (const item of items) {
      tick();
      const l = bySale.get(item.saleId) ?? [];
      l.push(item);
      bySale.set(item.saleId, l);
      byItem.set(item.id, item);
    }
  for (const sale of sales) {
    tick();
    const all = bySale.get(sale.id) ?? [];
    function event(
      kind: "sale" | "refund" | "cancel",
      time: number,
      date: string,
      amount: number,
      refund?: {
        id: string;
        lines: { itemId: string; quantity: number; net: number }[];
      },
    ) {
      const d = dates(time, date),
        base = { ...d, event: kind, payment: sale.method, cashier:sale.cashier??null };
      const target: DetailTarget = {
        kind: "sale",
        saleId: sale.id,
        ...(refund ? { refundId: refund.id } : {}),
        label:
          date +
          (d.clock ? " " + d.clock : " 時刻不明") +
          " " +
          amount.toLocaleString("ja-JP") +
          "円",
      };
      if (q.from === "sales") {
        push({
          values: {
            ...base,
            ...money(kind, amount),
            cash_payment:yesNo(sale.cashPayment??sale.method==="現金"),
            paid_amount:kind==="sale"?sale.paid:null,
            change_amount:kind==="sale"&&(sale.cashPayment??sale.method==="現金")?Math.max(0,sale.paid-sale.total):null,
            discount_amount:kind==="sale"?sale.discount:null,
            memo_present:yesNo(!!sale.memo),
            discount_reason_present:yesNo(!!sale.discountReason),
            checkout_count: kind === "sale" ? 1 : 0,
            refund_count: kind === "sale" ? 0 : 1,
          },
          target,
        });
        return;
      }
      if (!all.length) throw Error("query-integrity");
      const lines = refund
        ? refund.lines.map((l) => {
            const item = byItem.get(l.itemId);
            if (!item || item.saleId !== sale.id)
              throw Error("query-integrity");
            return { item, quantity: l.quantity, net: l.net };
          })
        : all.map((item) => ({ item, quantity: item.quantity, net: item.net }));
      for (const { item, quantity, net } of lines) {
        tick();
        push({
          values: {
            ...base,
            ...money(kind, net),
            name: item.name,
            product_number:item.productNumber??null,
            price: item.price,
            cost:item.cost??null,
            ...(gross?grossLineAmounts(net,quantity,item.cost,kind==="sale"?1:-1):{}),
            line_discount_amount:kind==="sale"?item.price*quantity-net:null,
            stock_managed:yesNo(item.tracked),
            unregistered_item:yesNo(!!item.adHoc),
            tax_rate: item.taxRate ?? 0,
            net_quantity: kind === "sale" ? quantity : -quantity,
            sale_quantity: kind === "sale" ? quantity : 0,
            refund_quantity: kind === "sale" ? 0 : quantity,
          },
          target,
          productIdentity:item.productId,
        });
      }
    }
    event("sale", sale.createdAt, returnDay(sale.createdAt), sale.total);
    if (sale.void)
      event("cancel", sale.updatedAt, returnDay(sale.updatedAt), sale.total);
    for (const r of activeRefunds(sale)) {
      tick();
      event(
        "refund",
        r.createdAt,
        r.returnDate ?? returnDay(r.createdAt),
        refundTotal(r),
        r,
      );
    }
  }
  return rows;
}
const aggName = {
  none: "",
  count: "件数",
  count_distinct: "種類数",
  sum: "合計",
  avg: "平均",
  min: "最小",
  max: "最大",
} as const;
const opName = {
  eq: "＝",
  ne: "≠",
  gt: "超",
  gte: "以上",
  lt: "未満",
  lte: "以下",
  contains: "を含む",
  is_null: "未設定",
  not_null: "設定あり",
} as const;
function columnLabel(q: StoreQuery, x: StoreQuery["select"][number]) {
  return (
    (x.field === "*"
      ? ""
      : queryColumn(q.from, x.field)!.label.replace(/（.*）$/, "")) +
    aggName[x.aggregate]
  );
}
export function describeStoreQuery(q: StoreQuery) {
  const selections = q.select.map((x) => columnLabel(q, x)).join("・");
  const conditions = q.where
    .map((w) => {
      const col = queryColumn(q.from, w.field)!;
      const label = col.label.replace(/（.*）$/, "");
      return (
        label +
        (w.op === "is_null" || w.op === "not_null"
          ? " " + opName[w.op]
          : w.op === "eq" || w.op === "ne"
            ? opName[w.op] + w.value
            : w.value + opName[w.op])
      );
    })
    .join("、");
  const sort =
    q.orderBy >= 0
      ? columnLabel(q, q.select[q.orderBy]) +
        (q.direction === "desc" ? " 降順" : " 昇順")
      : "";
  return (
    queryTitles[q.from] +
    "：" +
    selections +
    (conditions ? "\n条件：" + conditions : "") +
    (sort ? "\n並び順：" + sort : "")
  );
}
function format(q: StoreQuery, i: number, value: Cell) {
  const x = q.select[i];
  if (value === null) return "未設定・該当なし";
  if(typeof value==="string"&&q.from==="inventory_movements"&&(x.field==="kind"||x.field==="reason")){
    const labels:Record<string,string>={create:"商品登録",edit:"商品編集",delete:"商品削除",csv:"CSV取込",checkout:"会計",returnProducts:"返品",cancelRefund:"返品取消",cancel:"会計取消",stocktake:"棚卸し",receipt:"入荷",adjustment:"在庫調整",damage:"破損・廃棄",lost:"紛失",other:"その他"};
    return labels[value]??value;
  }
  if(typeof value==="string"&&queryColumn(q.from,x.field)?.enumValues){
    const labels:Record<string,string>={sale:"会計",refund:"返品",cancel:"取消",yes:"あり",no:"なし",open:"営業中",closed:"締め済み",active:"返品済み",cancelled:"返品取消済み",deposit:"入金",withdrawal:"出金",owner:"管理者",staff:"スタッフ",cashier:"レジのみ"};
    return labels[value]??value;
  }
  if (typeof value === "string")
    return (
      { sale: "会計", refund: "返品", cancel: "取消" } as Record<string, string>
    )[value] && x.field === "event"
      ? (
          { sale: "会計", refund: "返品", cancel: "取消" } as Record<
            string,
            string
          >
        )[value]
      : value;
  const unit =
    x.aggregate === "count" || x.aggregate === "count_distinct"
      ? q.from === "products"
        ? "商品"
        : "件"
      : (queryColumn(q.from, x.field)?.unit ?? "");
  return (
    (Number.isInteger(value) ? "" : "約") +
    value.toLocaleString("ja-JP", { maximumFractionDigits: 2 }) +
    unit
  );
}
function cellCompare(a: Cell, op: StoreQuery["where"][number]["op"], b: Cell) {
  if (op === "is_null") return a === null;
  if (op === "not_null") return a !== null;
  if (a === null || b === null) return false;
  const c =
    typeof a === "string" && typeof b === "string"
      ? norm(a) === norm(b)
        ? 0
        : a < b
          ? -1
          : 1
      : compare(a, b);
  switch (op) {
    case "eq":
      return c === 0;
    case "ne":
      return c !== 0;
    case "gt":
      return c > 0;
    case "gte":
      return c >= 0;
    case "lt":
      return c < 0;
    case "lte":
      return c <= 0;
    case "contains":
      return (
        typeof a === "string" &&
        typeof b === "string" &&
        norm(a).includes(norm(b))
      );
  }
}
type State = { n: number; sum: number; current: Cell; distinct?: Set<Cell> };
type Bucket = { cells: State[]; target?: DetailTarget };
function aggregate(state: State, x: StoreQuery["select"][number], row: Row, decimal=false) {
  const v = x.field === "*" ? 1 : (row.values[x.field] ?? null);
  if (x.aggregate === "none") {
    state.current = v;
    return;
  }
  if (v === null) return;
  state.n++;
  if (x.aggregate === "count_distinct") {
    (state.distinct ??= new Set()).add(v);
    return;
  }
  if (x.aggregate === "sum" || x.aggregate === "avg") {
    if (typeof v !== "number" || !Number.isSafeInteger(state.sum + (decimal?Math.round(v*100):v)))
      throw Error("query-integrity");
    state.sum += decimal?Math.round(v*100):v;
  }
  if (
    x.aggregate === "min" &&
    (state.current === null || compare(v, state.current) < 0)
  )
    state.current = v;
  if (
    x.aggregate === "max" &&
    (state.current === null || compare(v, state.current) > 0)
  )
    state.current = v;
}
function resultCell(s: State, x: StoreQuery["select"][number], decimal=false): Cell {
  switch (x.aggregate) {
    case "count":
      return s.n;
    case "count_distinct":
      return s.distinct?.size ?? 0;
    case "sum":
      return ["known_sales_amount","cogs_amount","gross_profit_amount"].includes(x.field)&&!s.n?null:s.sum;
    case "avg":
      return s.n ? s.sum / s.n / (decimal?100:1) : null;
    default:
      return s.current;
  }
}
export function executeStoreQuery(
  q: StoreQuery,
  products: Product[],
  sales: Sale[],
  items: Item[],
  targets: DetailTarget[] = [],
  onPresentation?: (result: QueryPresentation) => void,
  extra:QuerySupplement={},
): string {
  if (q.confirm) throw Error("query-confirm");
  if(!validHistoricalGross(q))throw Error("query-integrity");
  const gross=usesHistoricalGross(q);
  const tick = deadline();
  const rows = makeRows(q, products, sales, items, tick, extra);
  const filters = q.where.map((f) => ({
    ...f,
    literal: filterLiteral(queryColumn(q.from, f.field)!, f.value) ?? null,
  }));
  const matches = (r: Row) =>
    filters.every((f) =>
      cellCompare(r.values[f.field] ?? null, f.op, f.literal),
    );
  let unknownTime = false;
  let grossUnknownCount=0,grossUnknownAmount=0,grossKnownCount=0;
  const byGroup = new Map<string, Bucket>();
  const grouped =
    q.groupBy.length > 0 || q.select.some((x) => x.aggregate !== "none");
  const newBucket = (): Bucket => ({
    cells: q.select.map(() => ({ n: 0, sum: 0, current: null })),
  });
  if (grouped && !q.groupBy.length) byGroup.set("[]", newBucket());
  type Result = { cells: Cell[]; target?: DetailTarget };
  const out: Result[] = [];
  for (const r of rows) {
    tick();
    if (!matches(r)) {
      if (
        ["sales","sale_lines","refunds"].includes(q.from) &&
        r.values.hour === null &&
        filters.some((f) => f.field === "hour" || f.field === "clock") &&
        filters
          .filter((f) => f.field !== "hour" && f.field !== "clock")
          .every((f) => cellCompare(r.values[f.field] ?? null, f.op, f.literal))
      )
        unknownTime = true;
      continue;
    }
    if(gross){
      const count=Number(r.values.unknown_cost_count),amount=Number(r.values.unknown_cost_amount);
      if(count!==0&&count!==1||!Number.isSafeInteger(grossUnknownAmount+amount))throw Error("query-integrity");
      grossUnknownCount+=count;grossUnknownAmount+=amount;grossKnownCount+=1-count;
    }
    if (!grouped) {
      out.push({
        cells: q.select.map((x) => r.values[x.field] ?? null),
        target: r.target,
      });
      continue;
    }
    const productGrouped=gross&&q.groupBy.some(f=>f==="name"||f==="product_number");
    const key = JSON.stringify(q.groupBy.map(f=>productGrouped&&(f==="name"||f==="product_number")?r.productIdentity:r.values[f]??null));
    let bucket = byGroup.get(key);
    if (!bucket) {
      if (byGroup.size >= QUERY_MAX_GROUPS) throw Error("query-limit");
      bucket = newBucket();
      byGroup.set(key, bucket);
    }
    for (const [i, x] of q.select.entries()) aggregate(bucket.cells[i], x, r,queryColumn(q.from,x.field)?.decimal);
  }
  if (grouped)
    for (const b of byGroup.values()) {
      tick();
      out.push({ cells: b.cells.map((s, i) => resultCell(s, q.select[i],queryColumn(q.from,q.select[i].field)?.decimal)) });
    }
  const grossRank=gross&&q.orderBy>=0&&q.select[q.orderBy].field==="gross_profit_amount";
  if(grossRank)for(let i=out.length-1;i>=0;i--)if(out[i].cells[q.orderBy]===null)out.splice(i,1);
  if (q.orderBy >= 0)
    out.sort((a, b) => {
      tick();
      const x = a.cells[q.orderBy],
        y = b.cells[q.orderBy];
      if (x === null || y === null) return compare(x, y);
      return (
        (q.direction === "desc" ? -1 : 1) * compare(x, y) ||
        compare(a.cells[0], b.cells[0])
      );
    });
  else if (!grouped)
    out.sort((a, b) => {
      tick();
      return compare(a.cells[0], b.cells[0]);
    });
  let selected = Math.min(q.limit, out.length);
  if (
    q.includeTies &&
    selected > 0 &&
    selected < out.length &&
    out[selected - 1].cells[q.orderBy] !== null
  ) {
    const boundary = out[selected - 1].cells[q.orderBy];
    while (
      selected < out.length &&
      out[selected].cells[q.orderBy] === boundary
    ) {
      tick();
      selected++;
    }
  }
  let result = describeStoreQuery(q);
  if ([...result].length > 175)
    return "条件が多く結果を正確に表示できないため、条件を絞って質問してください。";
  const details = result;
  if(gross){
    const idx=(field:string)=>q.select.findIndex(f=>f.field===field);
    const moneyText=(v:Cell|undefined)=>v===null||v===undefined?"—":Number(v).toLocaleString("ja-JP")+"円";
    const rateText=(r:Result)=>{
      const profit=r.cells[idx("gross_profit_amount")],known=r.cells[idx("known_sales_amount")];
      return typeof profit==="number"&&typeof known==="number"&&known>0
        ?(profit/known*100).toLocaleString("ja-JP",{maximumFractionDigits:1})+"％":"—";
    };
    const missing="原価不明 "+grossUnknownCount.toLocaleString("ja-JP")+"件・純売上 "+grossUnknownAmount.toLocaleString("ja-JP")+"円を粗利から除外。";
    const basis="税込純売上−会計時の登録原価（返品・取消反映）。";
    const notes=[basis,missing];
    const rows=out.slice(0,Math.min(20,selected));
    const rowText=(r:Result,short=false)=>{
      const group=q.select.map((f,i)=>f.aggregate==="none"?String(r.cells[i]??"—"):null).filter(Boolean).join("・");
      const groupLabel=short?[...group].slice(0,40).join(""):group;
      const fields=[
        "粗利 "+moneyText(r.cells[idx("gross_profit_amount")]),
        ...(idx("known_sales_amount")>=0?["対象売上 "+moneyText(r.cells[idx("known_sales_amount")]),"粗利率 "+rateText(r)]:[]),
        ...(idx("cogs_amount")>=0?["原価 "+moneyText(r.cells[idx("cogs_amount")])]:[]),
        ...(q.groupBy.length?["原価不明 "+Number(r.cells[idx("unknown_cost_count")]).toLocaleString("ja-JP")+"件・"+moneyText(r.cells[idx("unknown_cost_amount")])]:[]),
        ...q.select.flatMap((f,i)=>f.aggregate!=="none"&&!["known_sales_amount","cogs_amount","gross_profit_amount","unknown_cost_amount","unknown_cost_count"].includes(f.field)
          ?[columnLabel(q,f)+" "+format(q,i,r.cells[i])]:[]),
      ];
      return (groupLabel?groupLabel+"：":"")+fields.join(" ／ ");
    };
    const dateFilters=q.where.filter(f=>f.field==="date");
    const range=dateFilters.map(f=>f.value+(f.op==="gte"?"以降":f.op==="lte"?"以前":f.op==="eq"?"":f.op==="gt"?"より後":f.op==="lt"?"より前":"")).join("・");
    const scope=(range||"全期間")+(dateFilters.length<q.where.length?"（指定条件）":"");
    const lead=scope+"： "+(grossKnownCount?"原価登録済み明細の粗利":grossUnknownCount?"原価登録済みの明細がないため粗利は未集計です。":"該当する取引はありません。");
    if(grossRank&&grossUnknownCount)notes.push("順位は原価登録済み明細だけで比較。");
    if(unknownTime)notes.push("時刻不明の返品は除外。");
    if(selected>20)notes.push("ほか"+(selected-20)+"件");
    if(q.includeTies&&selected>q.limit)notes.push("同率"+selected+"件");
    // Keep all the critical coverage information in the saved answer even
    // when a long historic product name or tied ranking is present.
    let answer=lead+"\n"+basis+"\n"+missing+(grossRank&&grossUnknownCount?"\n登録済み明細で比較。":"");
    let included=0;
    if(grossKnownCount)for(const row of rows){
      const next="\n"+rowText(row,true);
      if([...answer+next].length>280)break;
      answer+=next;included++;
    }
    if(grossKnownCount&&selected>included)answer+="\nほか"+(selected-included)+"件";
    const presentation={lead,rows:grossKnownCount?rows.map(r=>rowText(r)):[],notes,details};
    onPresentation?.(presentation);
    return answer;
  }
  const notes: string[] = [];
  if(q.from==="store_status"&&extra.storeStatus){
    if(usesQueryField(q,"data_bytes")&&extra.storeStatus.databaseAtLeast)notes.push("店舗データ量は表示上限以上（下限値）。");
    if(usesQueryField(q,"image_bytes")&&extra.storeStatus.imageAtLeast)notes.push("画像データ量は表示上限以上（下限値）。");
  }
  const formatted: string[][] = [];
  if (q.includeTies && q.limit === 1 && selected > 1) {
    const tie = "同率" + selected + "件";
    result += "（" + tie + "）";
    notes.push(tie);
  }
  if (!out.length) {
    if (unknownTime) notes.push("時刻不明の返品は除外。");
    onPresentation?.(presentQueryResult(q, details, formatted, notes));
    return (
      result + "\n該当なし。" + (unknownTime ? "\n時刻不明の返品は除外。" : "")
    );
  }
  const initialNotes=notes.filter(note=>note.includes("下限値"));
  const capped = Math.min(20, selected);
  let shown = 0;
  for (const r of out.slice(0, capped)) {
    const cells = r.cells.map((v, i) => format(q, i, v));
    const line = "\n" + cells.join(" ／ ");
    if ([...(result + line)].length > 260) break;
    result += line;
    formatted.push(cells);
    shown++;
    if (
      r.target &&
      targets.length < 5 &&
      !targets.some((x) => JSON.stringify(x) === JSON.stringify(r.target))
    )
      targets.push(r.target);
  }
  if (selected > shown) {
    const note = "条件一致のほか" + (selected - shown) + "件";
    result += "\n" + note;
    notes.push(note);
  }
  if ((q.orderBy < 0||q.from==="cash_sessions"&&q.select.length===1&&q.select[0].field==="close_date") && out.length > selected) {
    const note = "ほか" + (out.length - selected) + "件";
    result += "\n" + note;
    notes.push(note);
  }
  for(const note of initialNotes)result+="\n"+note;
  if (unknownTime) {
    const note = "時刻不明の返品は除外。";
    result += "\n" + note;
    notes.push(note);
  }
  // No displayed row due to the existing safety limit is not "no matches".
  if (shown) onPresentation?.(presentQueryResult(q, details, formatted, notes));
  return result;
}
