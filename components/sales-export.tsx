import { useRef,useState,useId,type RefObject } from "react";
import { readReportPeriod } from "../lib/report-read";
import { day } from "../lib/sales";
import {
  reportCsvAsync,
  reportNames,
  salesDocuments,
  salesDetailCsvTable,
  type ReportName,
} from "../lib/sales-documents";
import { withLoading,yieldToBrowser } from "../lib/loading";
import { reportPdf } from "../lib/report-pdf";
import { download, fail } from "../lib/store";
import { AccountingExport } from "./accounting-export";
import { Button } from "./button";
import {RequiredMark,RequiredLegend} from "./required-field";
import { localShopSelectionStamp } from "../lib/shops";
import { remoteId, useShared } from "../lib/shared";

export function SalesExport({
  today,sectionRef,
}: {
  today: string;
  sectionRef?:RefObject<HTMLElement|null>;
}) {
  const reasonId=useId()+"-sales-period-reason";
  const [name, setName] = useState<ReportName>("売上報告書");
  const [mode, setMode] = useState("日次");
  const [date, setDate] = useState(today);
  const [month, setMonth] = useState(today.slice(0, 7));
  const [start, setStart] = useState(today);
  const [end, setEnd] = useState(today);
  const [busy, setBusy] = useState(false);
  const saving=useRef(false);
  const validDate = (value: string) => {
    const parsed = new Date(value + "T00:00:00");
    return (
      /^\d{4}-\d{2}-\d{2}$/.test(value) &&
      Number.isFinite(+parsed) &&
      day(+parsed) === value
    );
  };
  const monthStart = new Date(month + "-01T00:00:00");
  const period =
    mode === "日次"
      ? { start: date, end: date }
      : mode === "月次"
        ? {
            start: month + "-01",
            end: day(
              +new Date(monthStart.getFullYear(), monthStart.getMonth() + 1, 0),
            ),
          }
        : { start, end };
  const valid =
    validDate(period.start) &&
    validDate(period.end) &&
    period.start <= period.end;

  async function save(format: "pdf" | "csv") {
    if (!valid || saving.current) return;
    saving.current=true;setBusy(true);
    try {
      await withLoading("帳票を作成中…",async()=>{
      const state = useShared.getState();
      const token=remoteId?localStorage.getItem("pos.session"):undefined,selection=localShopSelectionStamp(),confirmed=remoteId?localStorage.getItem("pos.sharedConfirmedRole:"+remoteId):null,blocked=remoteId?localStorage.getItem("pos.sharedScopeBlocked:"+remoteId):null;
      const scopeCurrent=()=>selection===localShopSelectionStamp()&&(!remoteId||(localStorage.getItem("pos.remote")??sessionStorage.getItem("pos.remote"))===remoteId&&localStorage.getItem("pos.session")===token&&localStorage.getItem("pos.sharedConfirmedRole:"+remoteId)===confirmed&&!blocked&&localStorage.getItem("pos.sharedScopeBlocked:"+remoteId)===blocked&&useShared.getState().active?.id===remoteId&&useShared.getState().active?.role===state.active?.role&&useShared.getState().active?.role!=="cashier");
      await yieldToBrowser();
      if(!scopeCurrent())throw Error("店舗または権限を確認し、もう一度お試しください");
      const includeNotes = !remoteId || Boolean(state.active && state.active.role !== "cashier" && !state.offline && !state.error && state.account?.stores.some(store => store.id === remoteId && store.role === state.active?.role));
      const {sales,items}=await readReportPeriod(period.start,period.end);
      if(!scopeCurrent())throw Error("店舗または権限を確認し、もう一度お試しください");
      const table = salesDocuments(sales, items, period)[name];
      const blob =
        format === "pdf"
          ? await reportPdf(name, period, table)
          : await reportCsvAsync(name === "売上明細表" && includeNotes ? salesDetailCsvTable(table, sales) : table);
      if(!scopeCurrent()||includeNotes&&remoteId&&(useShared.getState().offline||useShared.getState().error||!useShared.getState().account?.stores.some(store=>store.id===remoteId&&store.role===state.active?.role)))throw Error("店舗または権限を確認し、もう一度お試しください");

      download(
        blob,
        name + "_" + period.start + "_" + period.end + "." + format,
      );
      });
    } catch (error) {
      fail(error);
    } finally {
      saving.current=false;setBusy(false);
    }
  }

  return (
    <section ref={sectionRef} tabIndex={-1} className="sales-export" aria-label="帳票出力">
      <h2>帳票出力</h2><small>売上の書類を保存・印刷できます。PDFは閲覧と印刷、CSVは表計算やデータ保存に使います。</small>
      <label>
        帳票
        <select
          aria-label="帳票"
          value={name}
          onChange={(e) => setName(e.target.value as ReportName)}
        >
          {reportNames.map((report) => (
            <option key={report}>{report}</option>
          ))}
        </select>
      </label>
      <small>{name==="売上報告書"?"期間内の売上・返品・支払い方法をまとめます。":name==="商品別売上表"?"商品ごとの販売数・金額を見られます。":"会計ごとの明細を確認できます。"}</small>
      <label>
        集計期間
        <select value={mode} onChange={(e) => setMode(e.target.value)}>
          {["日次", "月次", "任意期間"].map((option) => (
            <option key={option}>{option}</option>
          ))}
        </select>
      </label>
      <RequiredLegend/><div className="sales-export-period">
        {mode === "日次" ? (
          <label>
            日付 <RequiredMark/>
            <input
              aria-required="true" type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </label>
        ) : mode === "月次" ? (
          <label>
            対象月 <RequiredMark/>
            <input
              aria-required="true" type="month"
              value={month}
              placeholder="YYYY-MM"
              onChange={(e) => setMonth(e.target.value)}
            />
          </label>
        ) : (
          <div className="sales-export-dates">
            <label>
              開始日 <RequiredMark/>
              <input
                aria-required="true" type="date"
                value={start}
                onChange={(e) => setStart(e.target.value)}
              />
            </label>
            <label>
              終了日 <RequiredMark/>
              <input
                aria-required="true" type="date"
                value={end}
                onChange={(e) => setEnd(e.target.value)}
              />
            </label>
          </div>
        )}
      </div>
      {!valid && <p id={reasonId} role="alert">集計期間を確認してください。</p>}
      <p>
        部分返品は返品日、会計取消は操作日に記録します。売上・値引きは返品分を差し引いた金額です。
      </p>
      <div className="sales-export-dates">
        <Button aria-describedby={!valid?reasonId:undefined} disabled={!valid || busy} onClick={() => void save("pdf")}>
          PDFを保存
        </Button>
        <Button
          variant="outline"
          aria-describedby={!valid?reasonId:undefined} disabled={!valid || busy}
          onClick={() => void save("csv")}
        >
          CSVを保存
        </Button>
      </div>
      {busy && <p aria-live="polite">帳票を作成中…</p>}
      <AccountingExport today={today}/>
    </section>
  );
}
