import { z } from "zod";

// Public semantic schema only. No identifiers, credentials, raw table names,
// write operations or cross-store selectors appear in the model's contract.
type Column = {
  label: string;
  type: "text" | "number" | "date" | "clock";
  unit?: string;
  literal?: boolean;
  decimal?: boolean;
  enumValues?: readonly string[];
};
const column = (
  label: string,
  type: Column["type"],
  unit?: string,
  literal?: boolean
): Column => ({ label, type, unit, literal });
const numeric = (label:string, unit?:string, decimal=false):Column=>({label,type:"number",unit,decimal});
const choice = (label:string, ...enumValues:string[]):Column=>({label,type:"text",enumValues});
const event = choice("取引種類 sale=会計 refund=返品 cancel=取消","sale","refund","cancel");
const dateColumns = {
  date:column("日本時間の日付","date"),
  month:column("日本時間の月 YYYY-MM","text"),
  weekday:choice("曜日 日〜土","日","月","火","水","木","金","土"),
  hour:column("日本時間の時（0〜23）","number","時台"),
  clock:column("日本時間の時刻 HH:mm:ss","clock"),
};
const presence = (label:string)=>choice(label+" yes=あり no=なし","yes","no");

const eventColumns = {
  date: column("日本時間の計上日", "date"),
  month: column("計上月 YYYY-MM", "text"),
  weekday: column("曜日 日〜土", "text"),
  hour: column("計上時刻の時（0〜23、時刻不明はnull）", "number", "時台"),
  clock: column("計上時刻 HH:mm:ss（時刻不明はnull）", "clock"),
  payment: column("支払い方法", "text"),
  event,
  cashier: column("元会計の担当表示名（登録なしはnull）", "text",undefined,true),
  net_amount: column("純売上（返品・取消は負）", "number", "円"),
  sale_amount: column("会計時の売上（返品・取消は0）", "number", "円"),
  refund_amount: column("返品・取消金額（会計は0）", "number", "円")
};
export const queryViews = {
  products: {
    name: column("現在の商品名", "text", undefined, true),
    price: column("現在の税込販売価格", "number", "円"),
    stock: column("現在庫（在庫管理しない商品はnull）", "number", "個"),
    category: column("現在のカテゴリー", "text", undefined, true),
    tax_rate: column("内税率（税設定なしは0）", "number", "%"),
    product_number: numeric("店舗内の商品番号"),
    barcode_registered: presence("市販バーコード登録"),
    image_registered: presence("商品画像・絵文字画像の登録（画像本体は不可）"),
    stock_managed: presence("在庫管理"),
    low_stock_threshold:numeric("通知する数（在庫管理なし・未設定はnull）","個"),
    low_stock:presence("設定した通知する数以下（在庫管理なし・未設定はnull）"),
    memo_present: presence("商品メモ登録（本文は不可）"),
    cost: numeric("現在の登録原価（未登録はnull）","円"),
    gross_profit: numeric("現在の税込販売価格と原価の差額（未登録はnull）","円"),
    cost_rate: numeric("現在の原価率（未登録・価格0はnull）","%",true),
    gross_margin_rate: numeric("現在の粗利率（未登録・価格0はnull）","%",true),
    created_date: column("商品登録日", "date"),
    updated_date: column("商品更新日", "date")
  },
  sales: {
    ...eventColumns,
    cash_payment: presence("元会計が現金"),
    paid_amount: numeric("会計時の受取額（会計イベントのみ、返品・取消はnull）","円"),
    change_amount: numeric("現金会計時の釣銭（現金の会計イベントのみ）","円"),
    discount_amount: numeric("会計時の値引き合計（会計イベントのみ）","円"),
    memo_present: presence("会計メモ記録（本文不可、元会計）"),
    discount_reason_present: presence("値引き理由記録（本文不可、元会計）"),
    checkout_count: column("会計イベントは1、返品・取消は0", "number", "件"),
    refund_count: column("返品・取消イベントは1、会計は0", "number", "件")
  },
  sale_lines: {
    ...eventColumns,
    name: column("会計時の商品名", "text", undefined, true),
    product_number: numeric("会計時の商品番号（未登録はnull）"),
    price: column("会計時の税込単価", "number", "円"),
    cost: numeric("会計時の登録単位原価（未登録はnull）","円"),
    known_sales_amount:numeric("原価登録済み明細の純売上（不明はnull）","円"),
    cogs_amount:numeric("販売時原価×純数量（不明はnull）","円"),
    gross_profit_amount:numeric("原価登録済み明細の粗利（不明はnull）","円"),
    unknown_cost_amount:numeric("原価不明明細の純売上","円"),
    unknown_cost_count:numeric("原価不明明細の件数（会計・返品・取消明細）","件"),
    line_discount_amount: numeric("会計イベントの明細値引額（会計のみ、全体値引き配分含む）","円"),
    stock_managed: presence("会計時の在庫管理"),
    unregistered_item: presence("未登録商品による会計"),
    tax_rate: column("会計時の内税率", "number", "%"),
    net_quantity: column("純販売数量（返品・取消は負）", "number", "個"),
    sale_quantity: column("販売数量（返品・取消は0）", "number", "個"),
    refund_quantity: column("返品・取消数量（会計は0）", "number", "個")
  },
  refunds:{
    ...dateColumns,
    status:choice("返品状態 active=返品済み cancelled=返品取消済み","active","cancelled"),
    cancelled_date:column("返品取消の日（取消なしはnull）","date"),
    amount:numeric("返品記録の金額（取消済みも元の金額）","円"),
    quantity:numeric("返品記録の商品数量（取消済みも元の数量）","個"),
    restocked:presence("返品時の在庫戻し設定"),
    signed:presence("受領サイン有無（画像は不可、管理者のみ）")
  },
  inventory_movements:{
    ...dateColumns,
    name:column("変更時の商品名","text",undefined,true),
    product_number:numeric("変更時の商品番号（未設定はnull）"),
    kind:choice("在庫変更の操作","create","edit","delete","csv","checkout","returnProducts","cancelRefund","cancel","stocktake","receipt","adjustment"),
    reason:choice("在庫変更の理由（未記録はnull）","receipt","damage","lost","other","stocktake"),
    before:numeric("変更前在庫（管理なし等はnull）","個"),
    after:numeric("変更後在庫（管理なし等はnull）","個"),
    delta:numeric("在庫増減（前後のいずれかが不明ならnull）","個"),
    cashier:column("操作時の担当表示名（不明はnull）","text",undefined,true),
  },
  cash_sessions:{
    opened_date:column("営業開始日","date"),
    opened_clock:column("営業開始時刻","clock"),
    close_date:column("レジ締め実施日（営業中はnull）","date"),
    close_clock:column("レジ締め時刻（営業中はnull）","clock"),
    status:choice("レジ状態 open=営業中 closed=締め済み","open","closed"),
    opening_amount:numeric("釣銭準備金","円"),
    cash_sales:numeric("締め時点の現金売上（営業中はnull）","円"),
    cash_returns:numeric("締め時点の現金返金（営業中はnull）","円"),
    cash_return_cancellations:numeric("締め時点の返品取消現金戻入（営業中はnull）","円"),
    deposits:numeric("締め時点の現金入金合計（営業中はnull）","円"),
    withdrawals:numeric("締め時点の現金出金合計（営業中はnull）","円"),
    expected_amount:numeric("締め時点の帳簿上の理論残高（営業中はnull）","円"),
    actual_amount:numeric("締め時点の実際の現金残高（営業中はnull）","円"),
    difference:numeric("締め時点の現金過不足（実際−理論、営業中はnull）","円"),
    opened_by:column("営業開始の担当表示名","text",undefined,true),
    closed_by:column("レジ締めの担当表示名（営業中はnull）","text",undefined,true),
  },
  cash_movements:{
    ...dateColumns,
    movement:choice("入出金種別 deposit=入金 withdrawal=出金","deposit","withdrawal"),
    amount:numeric("現金入出金額（正数）","円"),
    net_amount:numeric("現金入出金額（入金正、出金負）","円"),
    cashier:column("入出金の担当表示名","text",undefined,true),
    note_present:presence("入出金メモ登録（本文不可）"),
  },
  categories:{
    category:column("登録カテゴリー名","text",undefined,true),
    created_date:column("カテゴリー登録日","date"),
    updated_date:column("カテゴリー更新日","date"),
    product_count:numeric("現行の所属商品数","商品"),
  },
  payment_methods:{
    name:column("登録済み決済QRの表示名","text",undefined,true),
    created_date:column("決済QR登録日","date"),
    updated_date:column("決済QR更新日","date"),
  },
  receipt_history:{
    ...dateColumns,
    sale_date:column("元会計の計上日","date"),
    sale_amount:numeric("元会計の金額","円"),
  },
  staff_members:{
    display_name:column("現在の店舗のスタッフ表示名","text",undefined,true),
    role:choice("スタッフ権限 staff=スタッフ cashier=レジのみ","staff","cashier"),
  },
  store_status:{
    name:column("現在選択中の店舗名","text",undefined,true),
    role:choice("本人の現在の権限 owner=管理者 staff=スタッフ","owner","staff"),
    member_count:numeric("現在の店舗のスタッフ数（管理者のみ）","人"),
    pending_count:numeric("現在の店舗の未同期会計数（同期完了時のみ分析可）","件"),
    data_bytes:numeric("現在選択中の店舗のみの使用データ量（管理者、概算下限）","バイト"),
    image_bytes:numeric("現在選択中の店舗のみの画像データ量（管理者、概算下限）","バイト"),
    data_at_least:presence("店舗データ量が表示上限以上（管理者）"),
    image_at_least:presence("画像データ量が表示上限以上（管理者）"),
    address_configured:presence("店舗住所の登録有無（値は不可）"),
    phone_configured:presence("店舗電話の登録有無（値は不可）"),
    tax_registration_configured:presence("インボイス登録番号の登録有無（値は不可）"),
  }
} as const;
export type QueryView = keyof typeof queryViews;
export const querySources = ["products", "sales", "sale_lines","refunds","inventory_movements","cash_sessions","cash_movements","categories","payment_methods","receipt_history","staff_members","store_status"] as const;
export const queryTitles:Record<QueryView,string> = {
  products:"登録商品（現在）",sales:"会計・返品・取消",sale_lines:"商品別取引明細",refunds:"返品履歴",inventory_movements:"在庫変更履歴",cash_sessions:"レジ締め・営業開始履歴",cash_movements:"現金入出金履歴",categories:"登録カテゴリー",payment_methods:"登録済み決済QR",receipt_history:"領収書の初回発行履歴",staff_members:"現在の店舗のスタッフ",store_status:"現在の店舗の状態"
};
export function queryRequiresOwner(q:StoreQuery){
  return ["cash_sessions","cash_movements","staff_members"].includes(q.from) ||
    q.from==="refunds"&&usesQueryField(q,"signed") ||
    q.from==="store_status"&&["member_count","data_bytes","image_bytes","data_at_least","image_at_least"].some(f=>usesQueryField(q,f));
}
export const historicalGrossFields=["known_sales_amount","cogs_amount","gross_profit_amount","unknown_cost_amount","unknown_cost_count"] as const;
const isGrossField=(field:string)=>historicalGrossFields.some(f=>f===field);
export function usesHistoricalGross(q:StoreQuery){return q.from==="sale_lines"&&historicalGrossFields.some(f=>usesQueryField(q,f));}
export function validHistoricalGross(q:StoreQuery){
  if(!usesHistoricalGross(q))return true;
  if(q.where.some(f=>isGrossField(f.field)||["cost","event"].includes(f.field))||q.groupBy.some(f=>isGrossField(f)||["cost","event"].includes(f)))return false;
  if(q.select.some(f=>isGrossField(f.field)&&f.aggregate!=="sum"))return false;
  return ["gross_profit_amount","unknown_cost_amount","unknown_cost_count"].every(f=>q.select.some(s=>s.field===f&&s.aggregate==="sum"));
}
export const usesQueryField=(q:StoreQuery,field:string)=>q.select.some(x=>x.field===field)||q.where.some(x=>x.field===field)||q.groupBy.includes(field);

export const queryAggregations = [
  "none",
  "count",
  "count_distinct",
  "sum",
  "avg",
  "min",
  "max"
] as const;
export const queryOperators = [
  "eq",
  "ne",
  "gt",
  "gte",
  "lt",
  "lte",
  "contains",
  "is_null",
  "not_null"
] as const;
const effects = new Set([
  "count",
  "count_distinct",
  "sum",
  "avg",
  "min",
  "max"
]);
const keys = [
  ...new Set(Object.values(queryViews).flatMap((v) => Object.keys(v))),
  "*"
];
export const storeQuery = z
  .object({
    from: z.enum(querySources),
    select: z
      .array(
        z
          .object({
            field: z.string().max(32),
            aggregate: z.enum(queryAggregations)
          })
          .strict()
      )
      .min(1)
      .max(5),
    where: z
      .array(
        z
          .object({
            field: z.string().max(32),
            op: z.enum(queryOperators),
            value: z.string().max(100)
          })
          .strict()
      )
      .max(8),
    groupBy: z.array(z.string().max(32)).max(3),
    orderBy: z.number().int().min(-1).max(4),
    direction: z.enum(["asc", "desc"]),
    limit: z.number().int().min(1).max(20),
    includeTies: z.boolean(),
    confirm: z.boolean()
  })
  .strict();
export type StoreQuery = z.infer<typeof storeQuery>;
export function queryColumn(
  view: QueryView,
  field: string
): Column | undefined {
  const cols: Record<string, Column> = queryViews[view];
  return Object.hasOwn(cols, field) ? cols[field] : undefined;
}
const normalized = (v: string) =>
  v.normalize("NFKC").replace(/\s/g, "").toLowerCase();
export function filterLiteral(
  column: Column,
  value: string
): string | number | undefined {
  if (column.type === "number") {
    if (!(column.decimal?/^-?\d{1,13}(?:\.\d{1,2})?$/:/^-?\d{1,15}$/).test(value)) return;
    const n = Number(value);
    if (column.decimal?!Number.isSafeInteger(Math.round(n*100)):!Number.isSafeInteger(n)) return;
    return n;
  }
  if (column.type === "date") {
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
      !Number.isFinite(Date.parse(value)) ||
      new Date(value).toISOString().slice(0, 10) !== value
    )
      return;
  }
  if (
    column.type === "clock" &&
    !/^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(value)
  )
    return;
  return value;
}
export function validateStoreQuery(
  value: unknown,
  question: string,
  history: string[]
): StoreQuery | null {
  const parsed = storeQuery.safeParse(value);
  if (!parsed.success) return null;
  const q = parsed.data;
  const cols = (field: string) => queryColumn(q.from, field);
  const distinct = (list: string[]) => new Set(list).size === list.length;
  if (
    !distinct(q.groupBy) ||
    !distinct(q.select.map((x) => x.field + ":" + x.aggregate))
  )
    return null;
  if (q.groupBy.some((f) => !cols(f))) return null;
  const grouped =
    q.select.some((x) => effects.has(x.aggregate)) || q.groupBy.length > 0;
  for (const x of q.select) {
    if (x.field === "*") {
      if (x.aggregate !== "count") return null;
      continue;
    }
    const c = cols(x.field);
    if (!c) return null;
    if (["sum", "avg"].includes(x.aggregate) && c.type !== "number" || x.aggregate==="sum"&&c.decimal)
      return null;
    if (grouped && x.aggregate === "none" && !q.groupBy.includes(x.field))
      return null;
  }
  if (
    q.groupBy.some(
      (f) => !q.select.some((x) => x.field === f && x.aggregate === "none")
    )
  )
    return null;
  if (q.orderBy >= q.select.length || (q.includeTies && q.orderBy < 0))
    return null;
  for (const f of q.where) {
    const c = cols(f.field);
    if (!c) return null;
    if (f.op === "is_null" || f.op === "not_null") {
      if (f.value !== "") return null;
      continue;
    }
    if (f.op === "contains" && c.type !== "text") return null;
    if (f.op === "contains" && !normalized(f.value)) return null;
    if (c.type === "text" && !["eq", "ne", "contains"].includes(f.op))
      return null;
    const v = filterLiteral(c, f.value);
    if (v === undefined) return null;
    // Product/category strings must be supplied by the user, not guessed.
    if (
      c.literal &&
      (!normalized(f.value) ||
        ![question, ...history].some((s) =>
          normalized(s).includes(normalized(f.value))
        ))
    )
      return null;
    if (c.enumValues&&(!["eq","ne"].includes(f.op)||!c.enumValues.includes(f.value)))
      return null;
    if (
      f.field === "weekday" &&
      !["日", "月", "火", "水", "木", "金", "土"].includes(f.value)
    )
      return null;
  }
  return validHistoricalGross(q)?q:null;
}
// Only the explicitly unambiguous stock question can accept the conventional
// presentation defaults. An unrelated/extra condition never bypasses confirmation.
export function canUseStockDefault(q:StoreQuery,question:string){
  return /^(?:在庫が少ない商品は|在庫が少ない商品を教えて)[？?。]?$/.test(question.trim())&&
    q.from==="products"&&q.groupBy.length===0&&q.select.length===2&&
    q.select.every(x=>x.aggregate==="none"&&(x.field==="name"||x.field==="stock"))&&
    q.select.some(x=>x.field==="name")&&q.select[q.orderBy]?.field==="stock"&&
    q.direction==="asc"&&q.limit===10&&q.where.length===1&&
    q.where[0].field==="stock"&&q.where[0].op==="not_null"&&q.where[0].value==="";
}
const schemaText = querySources
  .map(
    (view) =>
      view +
      ": " +
      Object.entries(queryViews[view])
        .map(([k, c]) => k + " (" + c.type + ") " + c.label)
        .join("、")
  )
  .join("\n");
export const storeQueryTool = {
  type: "function" as const,
  name: "query_store",
  strict: true,
  description:
    "許可済み読み取り専用の仮想ビューを、SELECT/WHERE/GROUP BY/ORDER BY/LIMIT相当のJSONで検索・集計する。結果は選択中共有店舗の端末のみで計算。任意SQL、別店舗、更新、ID、外部アクセス不可。次が唯一のスキーマ。\n" +
    schemaText +
    "\nproductsは現行商品のみ、salesは会計・返品・取消イベント、sale_linesは各商品明細イベント。refundsは取消済みも含む返品記録（通常の売上集計はsales）。cash_sessionsは営業開始・締め履歴、レジ締めした日はclose_date（status=closed、close_date not_null）、営業中の現在の理論現金残高だけ既存analyze_store cash。cash_movementsは入出金。receipt_historyは初回発行のみ、再発行回数は未記録。staff_membersは現在選択中店舗の登録スタッフ（管理者を含まない）。cash_sessions/cash_movements/staff_membersと集計系store_statusの容量やスタッフ数及びrefunds.signedは管理者のみ。支払い方法の設定はpayment_methods、売上の決済別はsales.payment。メモ等は登録有無だけ、本文・画像・署名・電話・住所・個人情報・IDは不可。現在の原価と粗利率はproducts、過去の期間粗利はsale_linesのgross_profit_amount合計、unknown_cost_amount合計、unknown_cost_count合計を必ず併記。原価不明は粗利対象外として金額と件数を表示。粗利率はknown_sales_amount合計を追加し、粗利を割る。税込純売上と会計時原価の差額。コスト未登録・原価不明で絞り込まない。売上は原則sum(net_amount)、一番売れた商品はsum(net_quantity)、商品価格はproducts.price。平均会計額はsalesのevent=saleを絞りavg(sale_amount)。現在選択中の店舗という表現は店舗名で絞り込まない。画像の登録有無はproducts.image_registered（画像データは不可）。品数はproductsでcount(*)。在庫の多い順などはnullを除外。日付はJSTの実日付で指定。「在庫が少ない商品は？」は在庫数が設定済みの現行商品の在庫数昇順10件（0も含む）を既定値としてconfirm=false。件数や順位の指定がないだけなら確認不要。通知設定の対象（設定数以下）はproducts.low_stock=yes、未設定または管理なしはnull。inventory_movementsは導入後に実際に記録された在庫変更のみ（kind/reason、変更前後・差分、操作担当）。日付はJST。実施前の履歴や未確定の棚卸しは推測しない。具体的な条件は優先。対象・期間・指標の意味が特定できない真の曖昧・未対応の場合confirm=true。推測・別指標への代用はしない。",
  parameters: {
    type: "object",
    additionalProperties: false,
    properties: {
      from: { type: "string", enum: querySources },
      select: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          properties: {
            field: {
              type: "string",
              enum: keys,
              description: "選択する列、*はcount専用"
            },
            aggregate: { type: "string", enum: queryAggregations }
          },
          required: ["field", "aggregate"]
        },
        description: "1〜5列。集計なしnone。複数集計可。"
      },
      where: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          properties: {
            field: { type: "string", enum: keys.filter((k) => k !== "*") },
            op: { type: "string", enum: queryOperators },
            value: {
              type: "string",
              description:
                "数値は10進整数文字列（原価率・粗利率は小数2桁以内）、日付YYYY-MM-DD、時刻HH:mm:ss。null条件は空文字。商品・カテゴリーは質問の記載から引用。"
            }
          },
          required: ["field", "op", "value"]
        },
        description: "ANDで結合、最大8条件。指定なしは空配列。"
      },
      groupBy: {
        type: "array",
        items: { type: "string", enum: keys.filter((k) => k !== "*") },
        description: "最大3列。集計時の非集計選択列と一致。不要なら空配列。"
      },
      orderBy: {
        type: "integer",
        description:
          "select配列の0始まりの列番号で順序を指定、不要なら-1。最高/最低なら対応列を指定。"
      },
      direction: { type: "string", enum: ["asc", "desc"] },
      limit: { type: "integer", description: "1〜20、最大/最小の質問は1。" },
      includeTies: {
        type: "boolean",
        description: "順位で同率も表示する場合true。"
      },
      confirm: {
        type: "boolean",
        description:
          "条件が曖昧・未対応・推測になるならtrue。実行せず候補の確認のみ。"
      }
    },
    required: [
      "from",
      "select",
      "where",
      "groupBy",
      "orderBy",
      "direction",
      "limit",
      "includeTies",
      "confirm"
    ]
  }
};
