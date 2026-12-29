import {useId,useMemo,useState} from "react";
import {ChevronLeft,ChevronRight} from "lucide-react";
import {Button} from "./button";
import {yen} from "../lib/store";
import {breakdownPage,calendarSummary,orderedSummary,summaryBar,summaryScale,PERIOD_SIZE,BREAKDOWN_SIZE,type CalendarMode,type SummaryRow} from "../lib/sales-summary-chart";
import "./sales-summary-chart.css";

function axisValue(value:number){
  return Math.abs(value)>=1000000?"¥"+value.toLocaleString("ja-JP",{notation:"compact",maximumFractionDigits:1}):yen(value);
}
function ValueList({rows,todayKey,currentLabel}:{rows:SummaryRow[];todayKey?:string;currentLabel?:string}){
  return <details className="summary-chart-values">
    <summary aria-label="グラフの数値を見る">数値を見る</summary>
    <ul>{rows.map((row,i)=><li key={i}><span>{row.label}{row.label===todayKey?"（"+currentLabel+"）":""}</span><span>{row.count} 点</span><strong>{yen(row.value)}</strong></li>)}</ul>
  </details>;
}
function readLabel(rows:SummaryRow[],todayKey?:string,currentLabel?:string){
  return rows.map(row=>row.label+(row.label===todayKey?" "+currentLabel:"")+"、"+yen(row.value)+"、"+row.count+"点").join("。");
}

function CalendarChart({rows,mode,today}:{rows:SummaryRow[];mode:CalendarMode;today:string}){
  const [selected,setSelected]=useState<string>();
  const fieldId=useId();
  const window=calendarSummary(rows,mode,today,selected);
  const {values,todayKey,earliest,latest,start,end,previous,next}=window;
  const range=summaryScale(values);
  const unit=mode==="日別"?"日":"か月";
  const label=(date:string)=>mode==="日別"?date.slice(5).split("-").map(Number).join("/"):Number(date.slice(5))+"月";
  const periodName=mode==="日別"?"日":"月";
  const currentLabel=mode==="日別"?"今日":"今月";
  const selectPeriod=(value:string)=>{
    const target=calendarSummary(rows,mode,today,value).end;
    setSelected(target===latest?undefined:target);
  };
  return <div className="summary-chart" role="region" aria-label={mode+"のグラフ"}>
    <div className="summary-chart-heading"><h3>売上の推移</h3><small>日本時間・{PERIOD_SIZE}{unit}</small></div>
    <div className="summary-chart-period-controls">
      <Button type="button" variant="outline" size="icon" aria-label={"前の"+PERIOD_SIZE+unit} disabled={!previous||!rows.length} onClick={()=>setSelected(previous)}><ChevronLeft aria-hidden="true"/></Button>
      <div className="summary-chart-period-field">
        <label className="sr-only" htmlFor={fieldId}>表示終了{periodName}</label>
        <input key={mode+"-"+end} id={fieldId} type={mode==="日別"?"date":"month"} min={earliest} max={latest} defaultValue={end}
          disabled={!rows.length} onChange={event=>{
            // Native date/month picker commits a complete calendar key. Older
            // browsers may render month as text; let that input finish typing.
            const value=event.currentTarget.value;
            const complete=mode==="月別"?/^\d{4}-(?:0[1-9]|1[0-2])$/.test(value):/^\d{4}-\d{2}-\d{2}$/.test(value);
            if(value&&(event.currentTarget.type!=="text"||complete))selectPeriod(value);
          }} onBlur={event=>{
            const target=calendarSummary(rows,mode,today,event.currentTarget.value).end;
            event.currentTarget.value=target;
            selectPeriod(target);
          }} onKeyDown={event=>{if(event.key==="Enter")event.currentTarget.blur();}}/>
      </div>
      <Button type="button" variant="outline" size="icon" aria-label={"次の"+PERIOD_SIZE+unit} disabled={!next||!rows.length} onClick={()=>setSelected(next===latest?undefined:next)}><ChevronRight aria-hidden="true"/></Button>
    </div>
    <p className="summary-chart-range" aria-live="polite">{start} 〜 {end}</p>
    {!rows.length?<p className="summary-chart-empty">集計対象の売上はありません。</p>:<>
      <div className="summary-calendar-chart" role="img" aria-label={readLabel(values,todayKey,currentLabel)}>
        <div className="summary-calendar-axis" aria-hidden="true">
          <span className="summary-axis-width">{axisValue(range.low<0&&Math.abs(range.low)>=range.high?range.low:range.high)}</span>
          {range.ticks.map(value=><span className="summary-axis-label" key={value} style={{top:(range.high-value)/(range.high-range.low)*100+"%"}}>{axisValue(value)}</span>)}
        </div>
        <div className="summary-calendar-plot" aria-hidden="true">
          {range.ticks.map(value=><span className="summary-chart-gridline" data-zero={value===0?"":undefined} key={value} style={{top:(range.high-value)/(range.high-range.low)*100+"%"}}/>)}
          {values.map(row=>{
            const bar=summaryBar(row.value,range.low,range.high);
            const current=row.label===todayKey;
            return <div className="summary-chart-column" key={row.label} data-current={current?"":undefined} data-period={row.label} data-value={row.value}>
              {row.value!==0&&<span className="summary-vertical-bar" data-negative={row.value<0?"":undefined} style={{top:bar.top+"%",height:bar.extent+"%"}}/>}
              {row.value===0&&<span className="summary-zero-mark" style={{top:range.zero+"%"}}/>}
              <span className="summary-date-label">{label(row.label)}{current&&<small>{mode==="月別"?"今月":"今日"}</small>}</span>
            </div>;
          })}
        </div>
      </div>
      <ValueList rows={values} todayKey={todayKey} currentLabel={currentLabel}/>
    </>}
  </div>;
}
function BreakdownChart({rows,mode}:{rows:SummaryRow[];mode:string}){
  const [requested,setRequested]=useState(0);
  const ordered=useMemo(()=>orderedSummary(rows),[rows]);
  const {values,offset,page,pages}=breakdownPage(ordered,requested);
  // Maintain a single scale across pages so smaller or negative categories
  // are not visually inflated when navigating down the ranking.
  const range=useMemo(()=>summaryScale(ordered),[ordered]);
  return <div className="summary-chart" role="region" aria-label={mode+"のグラフ"}>
    <div className="summary-chart-heading"><h3>売上の内訳</h3><small>純売上金額順</small></div>
    {rows.length?<><p className="summary-chart-range" aria-live="polite">{offset+1}〜{offset+values.length} / {rows.length.toLocaleString("ja-JP")} 件</p>
      <div className="summary-breakdown" role="img" aria-label={readLabel(values)}>
        {values.map((row,i)=>{
          const bar=summaryBar(row.value,range.low,range.high);
          return <div className="summary-breakdown-row" key={offset+i} data-value={row.value} aria-hidden="true">
            <span className="summary-category-label" title={row.label}>{row.label}</span>
            <div className="summary-breakdown-track">
              <span className="summary-breakdown-zero" style={{left:(100-range.zero)+"%"}}/>
              {row.value!==0&&<span className="summary-horizontal-bar" data-negative={row.value<0?"":undefined} data-first={offset+i===0?"":undefined} style={{left:bar.left+"%",width:bar.extent+"%"}}/>}
            </div>
            <strong className="summary-category-value">{yen(row.value)}</strong>
          </div>;
        })}
      </div>
      {pages>1&&<div className="summary-breakdown-navigation" role="group" aria-label="グラフ表示範囲">
        <Button type="button" variant="outline" size="icon" aria-label={"グラフを前の"+BREAKDOWN_SIZE+"件へ"} disabled={page===0} onClick={()=>setRequested(page-1)}><ChevronLeft aria-hidden="true"/></Button>
        <small>{page+1} / {pages} ページ</small>
        <Button type="button" variant="outline" size="icon" aria-label={"グラフを次の"+BREAKDOWN_SIZE+"件へ"} disabled={page+1===pages} onClick={()=>setRequested(page+1)}><ChevronRight aria-hidden="true"/></Button>
      </div>}
      <ValueList rows={values}/>
    </>:<p className="summary-chart-empty">集計対象の売上はありません。</p>}
  </div>;
}
export function SalesSummaryChart({rows,mode,today}:{rows:SummaryRow[];mode:string;today:string}){
  return mode==="日別"||mode==="月別"?<CalendarChart key={mode} rows={rows} mode={mode} today={today}/>:<BreakdownChart key={mode} rows={rows} mode={mode}/>;
}
