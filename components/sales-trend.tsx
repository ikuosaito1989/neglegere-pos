import { useSyncExternalStore } from "react";
import { returnDay } from "../lib/refunds";
import { dailySalesRange, type DailySales } from "../lib/sales-overview";
import { yen } from "../lib/store";
import "./sales-overview.css";

function subscribeDay(notify: () => void) {
  let timer: ReturnType<typeof setTimeout>;
  function update() {
    clearTimeout(timer);
    notify();
    const next = Date.parse(returnDay(Date.now()) + "T00:00:00+09:00") + 86400000;
    timer = setTimeout(update, Math.max(1, next - Date.now()));
  }
  update();
  window.addEventListener("focus", update);
  document.addEventListener("visibilitychange", update);
  return () => {
    clearTimeout(timer);
    window.removeEventListener("focus", update);
    document.removeEventListener("visibilitychange", update);
  };
}

export function useSalesDay() {
  return useSyncExternalStore(subscribeDay, () => returnDay(Date.now()), () => "");
}

export function SalesTrend({ days }: { days: DailySales[] }) {
  const { low, high, zero } = dailySalesRange(days);
  const ticks = Array.from(new Set([high, high && low === 0 ? high / 2 : 0, low].filter(Number.isInteger))).sort((a,b) => b-a);
  const label = (date: string) => date.slice(5).split("-").map(Number).join("/");
  return <div className="sales-trend" aria-label="直近7日間の売上">
    <div className="sales-trend-heading"><h3>売上の推移</h3><span className="sales-period-label">直近7日</span></div>
    <div className="sales-trend-chart" role="img" aria-label={days.map(row=>row.date+" "+yen(row.value)).join("、")}>
      <div className="sales-axis" aria-hidden="true"><span className="sales-axis-width">{yen(Math.max(Math.abs(low),Math.abs(high)))}{low<0?"−":""}</span>{ticks.map(value=><span key={value} style={{top:((high-value)/(high-low)*100)+"%"}}>{yen(value)}</span>)}</div>
      <div className="sales-chart-grid" aria-hidden="true">
        {ticks.map(value=><span className="sales-chart-gridline" key={value} style={{top:((high-value)/(high-low)*100)+"%"}}/>)}
        {days.map((row,i)=>{
          const height = Math.abs(row.value)/(high-low)*100;
          return <div className="sales-chart-column" key={row.date} data-today={i===6?"":undefined}>
            <span className="sales-bar" data-negative={row.value<0?"":undefined} style={{top:(row.value>=0?zero-height:zero)+"%",height:height+"%"}}/>
            <span className="sales-chart-date">{label(row.date)}</span>
          </div>;
        })}
      </div>
    </div>
    <div className="sales-trend-days" aria-label="日別売上">
      <h3>日別売上</h3>
      {days.slice(-3).reverse().map((row,i)=><div className="sales-day-row" key={row.date} data-date={row.date}>
        <b>{row.date}{i===0 && <span>（今日）</span>}</b><small>{row.count} 点</small><b>{yen(row.value)}</b>
      </div>)}
    </div>
  </div>;
}
