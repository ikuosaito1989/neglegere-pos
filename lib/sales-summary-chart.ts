/** The chart accepts the existing summarize() results; it never re-aggregates
 * sales, refunds, tax or payment data and never changes the detailed list. */
export type SummaryRow = { label: string; count: number; value: number };
export type CalendarMode = "日別" | "月別";
export const PERIOD_SIZE=7;
export const BREAKDOWN_SIZE=5;

function calendarIndex(label:string,mode:CalendarMode):number {
  if(mode==="月別"){
    if(!/^\d{4}-(?:0[1-9]|1[0-2])$/.test(label))return NaN;
    const [year,month]=label.split("-").map(Number);
    return year*12+(month-1);
  }
  // The input is already a JST calendar key, not a browser-local timestamp.
  if(!/^\d{4}-\d{2}-\d{2}$/.test(label))return NaN;
  const index=Date.parse(label+"T00:00:00Z")/86400000;
  return Number.isFinite(index)&&calendarLabel(index,mode)===label?index:NaN;
}
function calendarLabel(index:number,mode:CalendarMode):string {
  if(mode==="月別"){
    const year=Math.floor(index/12),month=index-year*12+1;
    return String(year).padStart(4,"0")+"-"+String(month).padStart(2,"0");
  }
  return new Date(index*86400000).toISOString().slice(0,10);
}

export function calendarSummary(rows:SummaryRow[], mode:CalendarMode, today:string, selected?:string) {
  const todayKey=mode==="月別"?today.slice(0,7):today;
  const current=calendarIndex(todayKey,mode);
  let earliest=current,latest=current;
  const byLabel=new Map<string,SummaryRow>();
  for(const row of rows){
    const index=calendarIndex(row.label,mode);
    if(!Number.isFinite(index))continue;
    earliest=Math.min(earliest,index);
    latest=Math.max(latest,index);
    byLabel.set(row.label,row);
  }
  const chosen=selected===undefined?latest:calendarIndex(selected,mode);
  const end=Math.min(latest,Math.max(earliest,Number.isFinite(chosen)?chosen:latest));
  const values=Array.from({length:PERIOD_SIZE},(_,i)=>{
    const label=calendarLabel(end-PERIOD_SIZE+1+i,mode);
    return byLabel.get(label)??{label,value:0,count:0};
  });
  return {
    values,todayKey,start:values[0].label,end:calendarLabel(end,mode),
    earliest:calendarLabel(earliest,mode),latest:calendarLabel(latest,mode),
    previous:end>earliest?calendarLabel(Math.max(earliest,end-PERIOD_SIZE),mode):undefined,
    next:end<latest?calendarLabel(Math.min(latest,end+PERIOD_SIZE),mode):undefined,
  };
}

export function orderedSummary(rows:SummaryRow[]) {
  // Stable, descending net amount; a negative/refund-dominant category is
  // retained in the subsequent chart pages, not folded into "other".
  return [...rows].sort((a,b)=>b.value-a.value||a.label.localeCompare(b.label,"ja"));
}
export function breakdownPage(rows:SummaryRow[],requested:number) {
  const pages=Math.max(1,Math.ceil(rows.length/BREAKDOWN_SIZE));
  const page=Math.max(0,Math.min(pages-1,requested));
  const offset=page*BREAKDOWN_SIZE;
  return {page,pages,offset,values:rows.slice(offset,offset+BREAKDOWN_SIZE)};
}

export function summaryScale(rows:SummaryRow[]){
  let min=0,max=0;
  for(const row of rows){min=Math.min(min,row.value);max=Math.max(max,row.value);}
  const span=Math.max(1,max-min);
  const rough=span/3,power=10**Math.floor(Math.log10(rough));
  const factor=rough/power;
  const step=Math.max(1,(factor<=1?1:factor<=2?2:factor<=5?5:10)*power);
  const low=Math.floor(min/step)*step;
  const high=Math.max(low+step,Math.ceil(max/step)*step);
  const ticks=Array.from({length:Math.round((high-low)/step)+1},(_,i)=>high-i*step);
  return {low,high,ticks,zero:high/(high-low)*100};
}

export function summaryBar(value:number,low:number,high:number){
  const zero=high/(high-low)*100;
  const extent=Math.abs(value)/(high-low)*100;
  return {
    top:value>=0?zero-extent:zero,
    left:value>=0?100-zero:100-zero-extent,
    extent,
  };
}
