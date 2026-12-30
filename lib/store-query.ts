import { z } from "zod";

// Public semantic schema only. No identifiers, credentials, raw table names,
// write operations or cross-store selectors appear in the model's contract.
type Column = {
  label: string;
  type: "text" | "number" | "date" | "clock";
  unit?: string;
  literal?: boolean;
};
const column = (
  label: string,
  type: Column["type"],
  unit?: string,
  literal?: boolean
): Column => ({ label, type, unit, literal });
const eventColumns = {
  date: column("日本時間の計上日", "date"),
  month: column("計上月 YYYY-MM", "text"),
  weekday: column("曜日 日〜土", "text"),
  hour: column("計上時刻の時（0〜23、時刻不明はnull）", "number", "時台"),
  clock: column("計上時刻 HH:mm:ss（時刻不明はnull）", "clock"),
  payment: column("支払い方法", "text"),
  event: column("取引種類 sale=会計 refund=返品 cancel=取消", "text"),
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
    created_date: column("商品登録日", "date"),
    updated_date: column("商品更新日", "date")
  },
  sales: {
    ...eventColumns,
    checkout_count: column("会計イベントは1、返品・取消は0", "number", "件"),
    refund_count: column("返品・取消イベントは1、会計は0", "number", "件")
  },
  sale_lines: {
    ...eventColumns,
    name: column("会計時の商品名", "text", undefined, true),
    price: column("会計時の税込単価", "number", "円"),
    tax_rate: column("会計時の内税率", "number", "%"),
    net_quantity: column("純販売数量（返品・取消は負）", "number", "個"),
    sale_quantity: column("販売数量（返品・取消は0）", "number", "個"),
    refund_quantity: column("返品・取消数量（会計は0）", "number", "個")
  }
} as const;
export type QueryView = keyof typeof queryViews;
export const querySources = ["products", "sales", "sale_lines"] as const;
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
    if (!/^-?\d{1,15}$/.test(value)) return;
    const n = Number(value);
    if (!Number.isSafeInteger(n)) return;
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
    if (["sum", "avg"].includes(x.aggregate) && c.type !== "number")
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
    if (f.field === "event" && !["sale", "refund", "cancel"].includes(f.value))
      return null;
    if (
      f.field === "weekday" &&
      !["日", "月", "火", "水", "木", "金", "土"].includes(f.value)
    )
      return null;
  }
  return q;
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
    "\nproductsは現行商品のみ、salesは会計・返品・取消イベント、sale_linesは各商品明細イベント。売上は原則sum(net_amount)、一番売れた商品はsum(net_quantity)、商品価格はproducts.price。平均会計額はsalesのevent=saleを絞りavg(sale_amount)。品数はproductsでcount(*)。在庫の多い順などはnullを除外。日付はJSTの実日付で指定。「在庫が少ない商品は？」は在庫数が設定済みの現行商品の在庫数昇順10件（0も含む）を既定値としてconfirm=false。件数や順位の指定がないだけなら確認不要。具体的な条件は優先。対象・期間・指標の意味が特定できない真の曖昧・未対応の場合confirm=true。推測・別指標への代用はしない。",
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
                "数値は10進整数文字列、日付YYYY-MM-DD、時刻HH:mm:ss。null条件は空文字。商品・カテゴリーは質問の記載から引用。"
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
