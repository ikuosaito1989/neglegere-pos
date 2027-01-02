import {ActionReason,RequiredMark,RequiredLegend} from "./required-field";
import { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Button } from "./button";
import { Paginated } from "./paginated";
import { captureReportScope } from "../lib/report-read";
import { readGrossPeriod } from "../lib/gross-report-read";
import { grossRate, validGrossPeriod, type GrossPeriod, type GrossTotals } from "../lib/gross-profit";
import { yen } from "../lib/store";
import { prepareNavigation } from "../lib/navigation-preparation";
import { fail } from "../lib/store";
import "./gross-profit.css";

export type PreparedGross={
  period:GrossPeriod;
  data:Awaited<ReturnType<typeof readGrossPeriod>>;
  scope:ReturnType<typeof captureReportScope>;
};
export async function prepareGross(period:GrossPeriod):Promise<PreparedGross>{
  const scope=captureReportScope(),data=await readGrossPeriod(period);
  scope.guard();return {period,data,scope};
}
const same=(a:GrossPeriod,b:GrossPeriod)=>a.start===b.start&&a.end===b.end;
const amount=(n:number)=>yen(n);
const optionalAmount=(v:GrossTotals,k:"profit"|"cogs"|"knownSales")=>v.knownCount?amount(v[k]):"—";
const percent=(v:GrossTotals)=>{
  const rate=grossRate(v);return rate===null?"—":rate.toLocaleString("ja-JP",{maximumFractionDigits:1})+"％";
};
export function grossMonthPeriod(month:string):GrossPeriod{
  if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))return {start:"",end:""};
  const day=new Date(month+"-01T00:00:00Z");
  day.setUTCMonth(day.getUTCMonth()+1);day.setUTCDate(0);
  return {start:month+"-01",end:day.toISOString().slice(0,10)};
}
export function GrossProfit({initial,today}:{initial:PreparedGross;today:string}){
  const [mode,setMode]=useState("月次"),[date,setDate]=useState(today),[month,setMonth]=useState(today.slice(0,7)),
    [start,setStart]=useState(today),[end,setEnd]=useState(today),[selected,setSelected]=useState(initial);
  const [last,setLast]=useState(selected);
  const [preparing,setPreparing]=useState(false);
  const requested=mode==="日次"?{start:date,end:date}:mode==="月次"?grossMonthPeriod(month):{start,end};
  const period=selected.period;
  const refreshing=useLiveQuery(async()=>{
    const scope=selected.scope;
    if(!scope.current())return {status:"unavailable"} as const;
    try{
      const data=await readGrossPeriod(period);
      if(!scope.current())return {status:"unavailable"} as const;
      const prepared={scope,period,data};setLast(prepared);
      return {status:"ready",prepared} as const;
    }catch{return {status:"unavailable"} as const;}
  },[selected]);
  const current=selected.scope.current()&&refreshing?.status!=="unavailable"
    ?refreshing?.status==="ready"&&same(refreshing.prepared.period,period)
      ?refreshing.prepared:same(last.period,period)?last:selected
    :undefined;
  const result=current?.scope.current()&&same(current.period,period)?current.data:undefined;
  const submit=()=>{
    if(preparing||!validGrossPeriod(requested)||same(period,requested))return;
    setPreparing(true);
    const scope=captureReportScope();
    void prepareNavigation("gross-profit-period",()=>prepareGross(requested),data=>{
      setLast(data);setSelected(data);
    },scope.current,false).catch(fail).finally(()=>setPreparing(false));
  };
  // Keep the applied dates alongside the amounts; editing dates must never
  // make the previous period's amounts look like the newly selected range.
  return <div className="gross-profit">
    <label>集計期間
      <select value={mode} aria-label="粗利集計期間" onChange={e=>setMode(e.target.value)}>
        <option>日次</option><option>月次</option><option>任意期間</option>
      </select>
    </label>
    <RequiredLegend/><div className="sales-export-period">
      {mode==="日次"?<label>日付 <RequiredMark/><input aria-required="true" type="date" value={date} onChange={e=>setDate(e.target.value)}/></label>:
        mode==="月次"?<label>対象月 <RequiredMark/><input aria-required="true" type="month" value={month} onChange={e=>setMonth(e.target.value)}/></label>:
        <div className="sales-export-dates">
          <label>開始日 <RequiredMark/><input aria-required="true" type="date" value={start} onChange={e=>setStart(e.target.value)}/></label>
          <label>終了日 <RequiredMark/><input aria-required="true" type="date" value={end} onChange={e=>setEnd(e.target.value)}/></label>
        </div>}
    </div>

    <ActionReason id="gross-period-reason" reason={!preparing&&(!validGrossPeriod(requested)?"集計期間を確認してください。":same(period,requested)?"選択期間は集計済みです。":false)}/><Button aria-describedby={!preparing&&(!validGrossPeriod(requested)||same(period,requested))?"gross-period-reason":undefined} type="button" className="w-full" disabled={preparing||!validGrossPeriod(requested)||same(period,requested)} onClick={submit}>集計する</Button>
    <p className="muted" aria-live="polite">{period.start} 〜 {period.end}（日本時間）</p>
    {!result?<p role="status">同期状況を確認してから、もう一度粗利を開いてください。</p>:<>
      <div className="gross-profit-total">
        <small>登録原価がある明細の粗利</small>
        <strong className="total" data-negative={result.total.knownCount&&result.total.profit<0?"":undefined}>{optionalAmount(result.total,"profit")}</strong>
        <div className="between"><span>粗利率</span><b>{percent(result.total)}</b></div>
      </div>
      <div className="gross-profit-metrics">
        <div className="between"><span>純売上</span><b>{amount(result.total.sales)}</b></div>
        <div className="between"><span>うち原価のある売上</span><b>{optionalAmount(result.total,"knownSales")}</b></div>
        <div className="between"><span>売上原価</span><b>{optionalAmount(result.total,"cogs")}</b></div>
        <div className="between"><span>原価不明の売上</span><b>{amount(result.total.unknownSales)}</b></div>
        <small>原価不明の販売・返品・取消明細 {result.total.unknownCount.toLocaleString("ja-JP")}件は粗利・粗利率から除外。</small>
      </div>
      <h3>商品別の粗利</h3>
      {!result.products.length?<p className="muted">集計対象の売上はありません。</p>:
        <Paginated key={period.start+":"+period.end} label="商品別の粗利" items={result.products} render={rows=>rows.map(row=>
          <article className="gross-profit-product" key={row.id}>
            <h4>{row.name}</h4>
            <div className="gross-profit-product-values"><span><small>純売上</small><b>{amount(row.sales)}</b></span><span><small>売上原価</small><b>{optionalAmount(row,"cogs")}</b></span><span><small>粗利</small><b data-negative={row.knownCount&&row.profit<0?"":undefined}>{optionalAmount(row,"profit")}</b></span><span><small>粗利率</small><b>{percent(row)}</b></span></div>
            {!!row.unknownCount&&<small>原価不明 {row.unknownCount}件 ／ {amount(row.unknownSales)} を除外</small>}
          </article>)}/>}
      <small className="muted">税込・値引き後の売上から会計時の登録原価（単価×販売数量）を差し引きます。返品は返品日、会計取消は操作日、返品取消済みは除外。返品は在庫に戻すかに関わらず原価を差し戻します。税抜の会計上の利益・廃棄費用等を含むものではありません。</small>
    </>}
  </div>;
}
