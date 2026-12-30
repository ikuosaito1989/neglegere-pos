import type { Product, Sale, Item } from "./db";
import { activeRefunds, refundTotal, returnDay } from "./refunds";
import type { DetailTarget } from "./store-questions";
import { queryColumn, filterLiteral, type StoreQuery } from "./store-query";
import { presentQueryResult, type QueryPresentation } from "./query-presentation";

type Cell = string | number | null;
type Row = { values: Record<string, Cell>; target?: DetailTarget };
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
) {
  const rows: Row[] = [];
  const push = (row: Row) => {
    if (rows.length >= QUERY_MAX_ROWS) throw Error("query-limit");
    rows.push(row);
  };
  if (q.from === "products") {
    for (const p of products) {
      tick();
      if (p.deleted) continue;
      push({
        values: {
          name: p.name,
          price: p.price,
          stock: p.stock,
          category: p.category,
          tax_rate: p.taxRate ?? 0,
          created_date: returnDay(p.createdAt),
          updated_date: returnDay(p.productUpdatedAt??p.updatedAt),
        },
        target: { kind: "product", productId: p.id, label: p.name },
      });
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
        base = { ...d, event: kind, payment: sale.method };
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
            price: item.price,
            tax_rate: item.taxRate ?? 0,
            net_quantity: kind === "sale" ? quantity : -quantity,
            sale_quantity: kind === "sale" ? quantity : 0,
            refund_quantity: kind === "sale" ? 0 : quantity,
          },
          target,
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
const titles = {
  products: "登録商品（現在）",
  sales: "会計・返品・取消",
  sale_lines: "商品別取引明細",
} as const;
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
    titles[q.from] +
    "：" +
    selections +
    (conditions ? "\n条件：" + conditions : "") +
    (sort ? "\n並び順：" + sort : "")
  );
}
function format(q: StoreQuery, i: number, value: Cell) {
  const x = q.select[i];
  if (value === null) return "未設定・該当なし";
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
function aggregate(state: State, x: StoreQuery["select"][number], row: Row) {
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
    if (typeof v !== "number" || !Number.isSafeInteger(state.sum + v))
      throw Error("query-integrity");
    state.sum += v;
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
function resultCell(s: State, x: StoreQuery["select"][number]): Cell {
  switch (x.aggregate) {
    case "count":
      return s.n;
    case "count_distinct":
      return s.distinct?.size ?? 0;
    case "sum":
      return s.sum;
    case "avg":
      return s.n ? s.sum / s.n : null;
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
): string {
  if (q.confirm) throw Error("query-confirm");
  const tick = deadline();
  const rows = makeRows(q, products, sales, items, tick);
  const filters = q.where.map((f) => ({
    ...f,
    literal: filterLiteral(queryColumn(q.from, f.field)!, f.value) ?? null,
  }));
  const matches = (r: Row) =>
    filters.every((f) =>
      cellCompare(r.values[f.field] ?? null, f.op, f.literal),
    );
  let unknownTime = false;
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
        q.from !== "products" &&
        r.values.hour === null &&
        filters.some((f) => f.field === "hour" || f.field === "clock") &&
        filters
          .filter((f) => f.field !== "hour" && f.field !== "clock")
          .every((f) => cellCompare(r.values[f.field] ?? null, f.op, f.literal))
      )
        unknownTime = true;
      continue;
    }
    if (!grouped) {
      out.push({
        cells: q.select.map((x) => r.values[x.field] ?? null),
        target: r.target,
      });
      continue;
    }
    const key = JSON.stringify(q.groupBy.map((f) => r.values[f] ?? null));
    let bucket = byGroup.get(key);
    if (!bucket) {
      if (byGroup.size >= QUERY_MAX_GROUPS) throw Error("query-limit");
      bucket = newBucket();
      byGroup.set(key, bucket);
    }
    for (const [i, x] of q.select.entries()) aggregate(bucket.cells[i], x, r);
  }
  if (grouped)
    for (const b of byGroup.values()) {
      tick();
      out.push({ cells: b.cells.map((s, i) => resultCell(s, q.select[i])) });
    }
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
  const notes: string[] = [];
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
  if (q.orderBy < 0 && out.length > selected) {
    const note = "ほか" + (out.length - selected) + "件";
    result += "\n" + note;
    notes.push(note);
  }
  if (unknownTime) {
    const note = "時刻不明の返品は除外。";
    result += "\n" + note;
    notes.push(note);
  }
  // No displayed row due to the existing safety limit is not "no matches".
  if (shown) onPresentation?.(presentQueryResult(q, details, formatted, notes));
  return result;
}
