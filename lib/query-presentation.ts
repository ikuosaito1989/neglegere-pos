import { queryColumn, queryTitles, type StoreQuery } from "./store-query";

// View-only result description. Canonical answer strings remain unchanged for
// older clients and server-side history. Never send this to the model or API.
export type QueryPresentation = {
  lead: string;
  rows: string[];
  notes: string[];
  details: string;
};

const titles = Object.values(queryTitles);
const fieldNames: Record<string, string> = {
  name: "商品名", price: "税込販売価格", stock: "在庫数",
  category: "カテゴリー", created_date: "登録日", updated_date: "更新日", date: "計上日", month: "計上月",
  weekday: "曜日", hour: "計上時刻", clock: "計上時刻",
  payment: "支払い方法", event: "取引種類", net_amount: "純売上",
  sale_amount: "会計時の売上", refund_amount: "返品・取消金額",
  known_sales_amount:"原価登録済み売上",cogs_amount:"売上原価",gross_profit_amount:"原価登録済み明細の粗利",
  unknown_cost_amount:"原価不明の売上",unknown_cost_count:"原価不明の明細件数",
  checkout_count: "会計件数", refund_count: "返品・取消件数",
  net_quantity: "純販売数量", sale_quantity: "販売数量",
  refund_quantity: "返品・取消数量", tax_rate: "内税率",
};
function friendlyColumn(q: StoreQuery, index: number) {
  const { field, aggregate } = q.select[index];
  if (field === "*") return q.from === "products" ? "商品数" :
    q.from === "sales" ? "取引件数（会計・返品・取消）" : q.from==="sale_lines"?"商品明細件数":"件数";
  const title = fieldNames[field] ?? queryColumn(q.from, field)!.label;
  if (aggregate === "none") return title;
  if (aggregate === "sum") return /^(net_amount|sale_amount|refund_amount|checkout_count|refund_count|net_quantity|sale_quantity|refund_quantity)$/.test(field)
    ? title : title + "の合計";
  if (aggregate === "avg") return title + "の平均";
  if (aggregate === "min") return title + "の最小値";
  if (aggregate === "max") return title + "の最大値";
  return title + (aggregate === "count_distinct" ? "の種類数" : "の件数");
}
const showDate = (s: string) => s.replaceAll("-", "/");
function rangeLabel(start: string, end: string) {
  if (!start || !end) return "";
  return start === end ? showDate(start) : showDate(start) + "〜" + showDate(end);
}

function scopeLabel(q: StoreQuery) {
  const dates = q.where.filter(w => w.field === "date");
  let start = "", end = "";
  for (const f of dates) {
    if (f.op === "eq") {
      start = start > f.value ? start : f.value;
      end = end && end < f.value ? end : f.value;
    } else if (f.op === "gte" && start < f.value) start = f.value;
    else if (f.op === "lte" && (!end || end > f.value)) end = f.value;
    else if (!["gte", "lte"].includes(f.op)) return "指定条件";
  }
  const range = start <= end ? rangeLabel(start, end) : "";
  if (range) return range + (dates.length === q.where.length ? "" : "（指定条件）");
  if (q.where.length) return "指定条件";
  return q.from === "products" ? "現在の登録商品" : ["categories","payment_methods","staff_members","store_status"].includes(q.from)?"現在の店舗":"全期間";
}
// Describe a validated query rather than guessing the user's intent from words.
export function presentQueryConfirmation(q: StoreQuery): string {
  const source = q.from === "products" ? "現在の登録商品" : q.from === "sales" ? "売上・返品・取消" : q.from==="sale_lines"?"商品別の取引明細":queryTitles[q.from];
  const dates = q.where.filter(f => f.field === "date");
  const scope = scopeLabel(q);
  const range = dates.length && (scope !== "指定条件") ? scope.replace("（指定条件）", "") : "";
  const filters = q.where.filter(f => !(range && f.field === "date"));
  const name = (field: string) => fieldNames[field] ?? queryColumn(q.from, field)!.label;
  const conditions = filters.map(f => {
    const column = queryColumn(q.from, f.field)!;
    const value = f.field === "event" ? (({sale:"会計", refund:"返品", cancel:"取消"} as Record<string,string>)[f.value] ?? f.value) : f.value;
    const v = column.type === "number" ? value + (column.unit ?? "") : "「" + value + "」";
    const ops = {eq:"が"+v, ne:"が"+v+"以外", gt:"が"+v+"より大きい", gte:"が"+v+"以上", lt:"が"+v+"未満", lte:"が"+v+"以下", contains:"に"+v+"を含む", is_null:"が未設定", not_null:"が設定済み"};
    return name(f.field) + ops[f.op];
  });
  const when = range ? range + "の" : q.from === "products" ? "" : "これまでの";
  const where = conditions.length ? "（" + conditions.join("、") + "）" : "";
  const selected = q.select.map((_, i) => friendlyColumn(q, i));
  const sort = q.orderBy >= 0 ? selected[q.orderBy] : "";
  const highest = q.direction === "desc";
  const dayRanking = q.from === "sales" && q.groupBy.length === 1 && q.groupBy[0] === "date" &&
    q.select.length === 2 && q.orderBy >= 0 && q.select[q.orderBy].field === "net_amount" &&
    q.select[q.orderBy].aggregate === "sum" && q.select.some(x => x.field === "date" && x.aggregate === "none");
  if (dayRanking && q.limit === 1) {
    return (range ? range + "で" : "これまでで") + where + "、1日の売上（返品・取消を差し引いた金額）が最も" +
      (highest ? "高かった" : "低かった") + "日と、その金額を知りたいですか？" + (q.includeTies ? " 同額の日も表示します。" : "");
  }
  const group = q.groupBy.length ? q.groupBy.map(name).join("・") + "ごとに、" : "";
  const order = sort ? "、" + sort + "が" + (highest ? "大きい" : "小さい") + "順に" : "、";
  const limit = q.limit + "件まで" + (q.includeTies ? "（同順位を含む）" : "");
  return when + source + where + "について、" + group + selected.join("・") + "を" + order + limit + "確認したいですか？";
}

export function presentQueryResult(
  q: StoreQuery, details: string, rows: string[][], notes: string[]
): QueryPresentation {
  const scope = scopeLabel(q);
  const names = q.select.map((_, i) => friendlyColumn(q, i));
  const result = { rows: rows.map(r => r.join(" ／ ")), notes, details };
  // A factual closing-date lookup is not a navigation manual. Explain the
  // actual records directly, including the honest empty state and cap.
  const closingDates=q.from==="cash_sessions"&&q.select.length===1&&
    q.select[0].field==="close_date"&&q.select[0].aggregate==="none"&&
    q.where.some(f=>f.field==="status"&&f.op==="eq"&&f.value==="closed")&&
    q.where.every(f=>f.field==="status"||f.field==="close_date"&&f.op==="not_null");
  if(closingDates)return { ...result, lead:rows.length?"レジ締めを実施した日は、次のとおりです。":"レジ締めを実施した記録はありません。" };

  if (!rows.length) return { ...result, lead: scope + "に該当する結果はありませんでした。" };
  if (rows.length === 1 && rows[0].length === 1 && (q.select[0].aggregate !== "none" || queryColumn(q.from, q.select[0].field)?.type === "number") && !notes.some(n => /ほか\d+件/.test(n))) {
    const value = rows[0][0];
    return {
      ...result, rows: [],
      lead: scope + "の" + names[0] + "は、" +
        (value === "未設定・該当なし" ? value + "です。" : value + "でした。"),
    };
  }
  const order = q.orderBy >= 0 ? names[q.orderBy] : "";
  const numerical = q.orderBy >= 0 && (
    q.select[q.orderBy].aggregate !== "none" ||
    queryColumn(q.from, q.select[q.orderBy].field)?.type === "number"
  );
  const dailySales = q.groupBy.length === 1 && q.groupBy[0] === "date" &&
    q.select.some(s => s.field === "net_amount" && s.aggregate === "sum");
  const lead = dailySales && numerical && q.limit === 1
    ? scope + "で純売上が最も" + (q.direction === "desc" ? "高かった" : "低かった") + "日は、次のとおりです。"
    : dailySales && !numerical
    ? scope + "の取引があった日ごとの純売上です。"
    : order && numerical
    ? scope + "の結果を、" + order + "の" +
      (q.direction === "desc" ? "大きい" : "小さい") + "順に表示します。"
    : scope + "の" + names.join("・") + "です。";
  return { ...result, lead };
}

// Reopened history still carries the original server-compatible text. Only
// recognize the fixed headings and unambiguous scalar/numeric table shapes.
// Any unfamiliar line (such as a product name with embedded newlines or
// separators) stays visible in its original canonical answer.
export function presentStoredQueryAnswer(answer: string): QueryPresentation | undefined {
  const lines = answer.split("\n");
  const heading = lines.shift() ?? "";
  const boundary = heading.indexOf("：");
  if (boundary < 0 || !titles.includes(heading.slice(0, boundary))) return;
  const source = heading.slice(0, boundary);
  const notes: string[] = [];
  const withoutTie = (line: string) => {
    const tie = /（(同率[1-9]\d*件)）$/.exec(line);
    return { line: tie ? line.slice(0, -tie[0].length) : line, tie: tie?.[1] };
  };
  const first = withoutTie(heading);
  const selection = first.line.slice(boundary + 1);
  const name = ({
    "純売上合計": "純売上",
    "会計時の売上合計": "会計時の売上",
    "返品・取消金額合計": "返品・取消金額",
    "現在庫": "在庫数",
    "現在の税込販売価格": "税込販売価格",
    "件数": source === queryTitles.products ? "商品数" : "取引明細件数",
  } as Record<string, string>)[selection];
  const table = ({
    "日本時間の計上日・純売上合計": ["日本時間の計上日", "純売上合計", "純売上"],
    "現在の商品名・現在の税込販売価格": ["現在の商品名", "現在の税込販売価格", "税込販売価格"],
    "現在の商品名・現在庫": ["現在の商品名", "現在庫", "在庫数"],
    "会計時の商品名・純販売数量合計": ["会計時の商品名", "純販売数量合計", "純販売数量"],
    "会計時の商品名・純売上合計": ["会計時の商品名", "純売上合計", "純売上"],
  } as Record<string, string[]>)[selection];
  if (!name && !table) return;
  const details = [first.line];
  if (first.tie) notes.push(first.tie);
  let scope = source === queryTitles.products ? "現在の登録商品" : "全期間";
  if (lines[0]?.startsWith("条件：")) {
    const { line, tie } = withoutTie(lines[0]);
    const date = "日本時間の計上日";
    const bounds = new RegExp("^条件：" + date + "(\\d{4}-\\d{2}-\\d{2})以上、" + date + "(\\d{4}-\\d{2}-\\d{2})以下$").exec(line);
    const equal = new RegExp("^条件：" + date + "＝(\\d{4}-\\d{2}-\\d{2})$").exec(line);
    if (bounds && bounds[1] <= bounds[2]) scope = rangeLabel(bounds[1], bounds[2]);
    else if (equal) scope = showDate(equal[1]);
    else return;
    details.push(line); lines.shift();
    if (tie) notes.push(tie);
  }
  // A sort line must exactly match one of the known selected columns, so an
  // arbitrary value cannot be accidentally hidden as metadata.
  let numericalOrder: "asc" | "desc" | undefined;
  if (lines[0]?.startsWith("並び順：")) {
    const { line, tie } = withoutTie(lines[0]);
    const sortColumns = table ? table.slice(0, 2) : [selection];
    const column = sortColumns.find(s => line === "並び順：" + s + " 昇順" ||
      line === "並び順：" + s + " 降順");
    if (!column) return;
    if (table && column === table[1]) numericalOrder = line.endsWith("降順") ? "desc" : "asc";
    details.push(line); lines.shift();
    if (tie) notes.push(tie);
  }
  const noteLines: string[] = [];
  while (lines.length && /^(?:時刻不明の返品は除外。|条件一致のほか[1-9]\d*件|ほか[1-9]\d*件)$/.test(lines.at(-1)!))
    noteLines.unshift(lines.pop()!);
  notes.push(...noteLines);
  const common = { details: details.join("\n"), notes };
  if (name && lines.length === 1 && !notes.some(n => /ほか\d+件/.test(n)) &&
      /^(?:約)?-?[\d,.]+(?:円|件|商品|個|%|時台)$/.test(lines[0])) {
    return { ...common, lead: scope + "の" + name + "は、" + lines[0] + "でした。", rows: [] };
  }
  if (lines.length === 1 && lines[0] === "該当なし。")
    return { ...common, lead: scope + "に該当する結果はありませんでした。", rows: [] };
  if (table && lines.length && lines.every(l => {
    const cells = l.split(" ／ ");
    return cells.length === 2 && cells[0].length > 0 && !/^(?:条件：|並び順：|集計条件)/.test(cells[0]) &&
      (table[0] !== "日本時間の計上日" || /^\d{4}-\d{2}-\d{2}$/.test(cells[0])) &&
      /^(?:(?:約)?-?[\d,.]+(?:円|個)|未設定・該当なし)$/.test(cells[1]);
  })) {
    const lead = numericalOrder
      ? scope + "の結果を、" + table[2] + "の" +
        (numericalOrder === "desc" ? "大きい" : "小さい") + "順に表示します。"
      : table[0] === "日本時間の計上日"
      ? scope + "の取引があった日ごとの純売上です。"
      : scope + "の商品ごとの" + table[2] + "です。";
    return { ...common, lead, rows: table[0] === "日本時間の計上日" ? lines : [lines.join("\n")] };
  }
}
