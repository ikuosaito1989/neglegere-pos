import { db, type Sale, type Item } from "./db";
import { useShared, remoteId } from "./shared";
import { currentShopId, localShopSelectionStamp, sharedDestination } from "./shops";
import { returnDay } from "./refunds";
import {logoutBlocked} from "./logout-state";
import { recentSalesDays } from "./sales-overview";
import { ensureReportIndex, readPeriodRows, readSaleItems, type ReportTotals } from "./report-index";
import { summarizeBatch, finishSummary, type SummaryMap } from "./sales";

export function captureReportScope(){
  const database=db,selection=typeof window==="undefined"?null:localShopSelectionStamp(),store=remoteId,token=store?localStorage.getItem("pos.session"):null;
  const role=useShared.getState().active?.role;
  const witness=store?localStorage.getItem("pos.sharedConfirmedRole:"+store):null;
  const current=()=>{
    if(database!==db||selection!==(typeof window==="undefined"?null:localShopSelectionStamp())||store!==remoteId)return false;
    if(!store)return (typeof window==="undefined"||!localStorage.getItem("pos.remote"))&&!sharedDestination(currentShopId);
    const state=useShared.getState();
    return Boolean(!logoutBlocked()&&state.active?.id===store&&state.active.role===role&&(role==="owner"||role==="staff")&&(!witness||witness===role)&&
      state.account?.stores.some(shop=>shop.id===store&&shop.role===role)&&
      navigator.onLine&&!state.offline&&!state.error&&
      token&&localStorage.getItem("pos.session")===token&&
      (localStorage.getItem("pos.remote")??sessionStorage.getItem("pos.remote"))===store&&
      !localStorage.getItem("pos.sharedScopeBlocked:"+store)&&
      localStorage.getItem("pos.sharedConfirmedRole:"+store)===witness);
  };
  const guard=()=>{if(!current())throw Error("店舗または権限を確認し、もう一度お試しください");};
  return {database,current,guard};
}

export async function readOpenCash(database:typeof db){
  // Only search for an open session if one exists. Closed rows have an
  // indexed closed-at key, so a long closed history is not scanned.
  const [count,closed]=await Promise.all([
    database.cashSessions.count(),
    database.cashSessions.where("close.at").aboveOrEqual(0).count(),
  ]);
  if(count===closed)return undefined;
  return database.cashSessions.orderBy("openedAt").reverse().filter(row=>!row.close).first();
}
export async function readCashStatus(database:typeof db){
  const open=await readOpenCash(database);
  return open?{open,last:open}: {open:undefined,last:await database.cashSessions.orderBy("openedAt").last()};
}
export type PreparedReports={day:string;revision?:string;cash:Awaited<ReturnType<typeof readCashStatus>>;days?:ReturnType<typeof recentSalesDays>;count:number;tax?:ReportTotals["tax"];sales:Sale[];items:Item[]};
export async function readOverview(day:string, cached?: PreparedReports,indexReady?:boolean):Promise<PreparedReports>{
  const scope=captureReportScope(), {database,guard}=scope;
  // Exact latest-five and count are available before the derived all-time
  // projection is ready. Historical return dates cannot safely be inferred
  // from legacy updatedAt alone: never invent partial chart or tax totals.
  if(indexReady===false||indexReady===undefined&&!(await database.reportTotals.get("global"))?.ready){
    return database.transaction("r",database.sales,database.saleItems,database.cashSessions,async()=>{
      guard();const [count,sales,cash]=await Promise.all([database.sales.count(),database.sales.orderBy("createdAt").reverse().limit(5).toArray(),readCashStatus(database)]);
      const items=await readSaleItems(database,sales.map(row=>row.id));guard();
      return {day,cash,count,sales,items};
    });
  }
  return database.transaction("r",database.reportTotals,database.reportLedger,database.sales,database.saleItems,database.cashSessions,async()=>{
    guard();
    const [totals,cash]=await Promise.all([database.reportTotals.get("global"),readCashStatus(database)]);
    if(!totals?.ready){
      const [count,sales]=await Promise.all([database.sales.count(),database.sales.orderBy("createdAt").reverse().limit(5).toArray()]);
      const items=await readSaleItems(database,sales.map(row=>row.id));guard();return {day,cash,count,sales,items};
    }
    if(cached?.revision===totals.revision&&cached.day===day){guard();return {...cached,cash};}
    const from=returnDay(Date.parse(day+"T00:00:00+09:00")-6*86400000);
    const [period, latest]=await Promise.all([
      readPeriodRows(database,from,day),database.sales.orderBy("createdAt").reverse().limit(5).toArray(),
    ]);
    const included=new Set(period.sales.map(row=>row.id));
    const latestIds=new Set(latest.map(row=>row.id));
    const items=[...period.items.filter(row=>latestIds.has(row.saleId)),
      ...await readSaleItems(database,latest.filter(row=>!included.has(row.id)).map(row=>row.id))];
    guard();
    return {day,revision:totals.revision,cash,days:recentSalesDays(period.sales,period.items,day),
      count:totals.saleCount,tax:totals.tax,sales:latest,items};
  });
}
export const reportPageSize=20;
export async function readReportHistory(page:number,cached?:HistoryPage,indexReady?:boolean):Promise<HistoryPage>{
  const {database,guard}=captureReportScope();
  const indexed=indexReady??Boolean((await database.reportTotals.get("global"))?.ready);
  return database.transaction("r",[
    database.sales,database.saleItems,...(indexed?[database.reportTotals]:[]),
  ],async()=>{
    guard();const totals=indexed?await database.reportTotals.get("global"):undefined;
    const revision=totals?.ready?totals.revision:undefined;
    const count=totals?.ready?totals.saleCount:await database.sales.count();
    const actual=Math.min(page,Math.max(0,Math.ceil(count/reportPageSize)-1));
    if(revision&&cached?.revision===revision&&cached.page===actual&&cached.requested===page){guard();return cached;}
    const sales=await database.sales.orderBy("createdAt").reverse().offset(actual*reportPageSize).limit(reportPageSize).toArray();
    const items=await readSaleItems(database,sales.map(row=>row.id));
    guard();return {page:actual,requested:page,revision,count,sales,items};
  });
}
export type HistoryPage={page:number;requested:number;revision?:string;count:number;sales:Sale[];items:Item[]};

/** All-time breakdown truly needs all movements. Read only on opening this
 * detail, fold in chunks, retain only the resulting summary in memory.
 */
export async function readReportSummary(mode:string,cached?:PreparedSummary,indexReady?:boolean):Promise<PreparedSummary>{
  const {database,guard}=captureReportScope();
  const indexed=indexReady??Boolean((await database.reportTotals.get("global"))?.ready);
  return database.transaction("r",[
    database.sales,database.saleItems,...(indexed?[database.reportTotals]:[]),
  ],async()=>{
    guard();const totals=indexed?await database.reportTotals.get("global"):undefined;
    const revision=totals?.ready?totals.revision:undefined;
    if(revision&&cached?.revision===revision&&cached.mode===mode){guard();return cached;}
    const map:SummaryMap=new Map();
    // Preserve the original movement order: sold lines in primary-key order,
    // then refund movements in sale-date reverse order. This also preserves
    // historic labels when the same product ID had different names.
    let after:string|undefined;
    for(;;){
      guard();
      const items:Item[]=after===undefined?await database.saleItems.orderBy("id").limit(500).toArray()
        :await database.saleItems.where("id").above(after).limit(500).toArray();
      if(!items.length)break;
      const sales=(await database.sales.bulkGet([...new Set(items.map(row=>row.saleId))])).filter((row):row is Sale=>!!row);
      summarizeBatch(map,sales,items,mode,returnDay,"sale");after=items[items.length-1].id;
    }
    let cutoff:[number,string]|undefined;
    for(;;){
      guard();
      const sales:Sale[]=cutoff===undefined
        ?await database.sales.orderBy("[createdAt+id]").reverse().limit(500).toArray()
        :await database.sales.where("[createdAt+id]").below(cutoff).reverse().limit(500).toArray();
      if(!sales.length)break;
      const refunds=sales.filter(sale=>sale.refunds?.some(row=>row.cancelledAt===undefined));
      const items=await readSaleItems(database,refunds.map(row=>row.id));
      summarizeBatch(map,refunds,items,mode,returnDay,"refund");
      cutoff=[sales[sales.length-1].createdAt,sales[sales.length-1].id];
    }
    guard();
    return {mode,revision,rows:finishSummary(map,mode)};
  });
}
export type PreparedSummary={mode:string;revision?:string;rows:ReturnType<typeof finishSummary>};

export async function readReportPeriod(start:string,end:string){
  const {database,guard}=captureReportScope();
  await ensureReportIndex(database,guard);
  return database.transaction("r",database.reportTotals,database.reportLedger,database.sales,database.saleItems,async()=>{
    guard();const result=await readPeriodRows(database,start,end,true);
    guard();return {...result,sales:result.sales.sort((a,b)=>b.createdAt-a.createdAt||(a.id>b.id?-1:a.id<b.id?1:0))};
  });
}
