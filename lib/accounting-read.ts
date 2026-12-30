import {captureReportScope} from "./report-read";
import {readSaleItems} from "./report-index";
import {journalDates,journalEvents,type JournalPeriod} from "./accounting-journal";
import {remoteId,refresh,useShared} from "./shared";
import type {Sale} from "./db";

export async function readAccountingJournal(period:JournalPeriod,scope=captureReportScope(),refreshFirst=true){
  const {database,guard}=scope;guard();
  if(remoteId){
    if(await database.pendingSales.count())throw Error("未同期の会計を同期してから帳票を作成してください");
    if(refreshFirst)await refresh();guard();
    if(useShared.getState().syncError||useShared.getState().refreshing)throw Error("店舗データの同期を確認してください");
  }
  const from=Date.parse(period.start+"T00:00:00+09:00");
  const until=Date.parse(period.end+"T00:00:00+09:00")+86400000-1;
  if(!Number.isFinite(from)||!Number.isFinite(until)||from>until)throw Error("集計期間を確認してください");
  // Backdated returns and cancellation dates: use both sale date and
  // updatedAt indexes and filter actual movements before reading items.
  return database.transaction("r",database.sales,database.saleItems,database.pendingSales,async()=>{
    guard();
    if(remoteId&&await database.pendingSales.count())throw Error("未同期の会計を同期してから帳票を作成してください");
    const found=new Map<string,Sale>();
    await database.sales.where("createdAt").between(from,until,true,true).each(s=>{found.set(s.id,s);});
    await database.sales.where("updatedAt").aboveOrEqual(from).each(s=>{
      if(journalDates(s).some(date=>date>=period.start&&date<=period.end))found.set(s.id,s);
    });
    guard();const sales=[...found.values()],items=await readSaleItems(database,sales.map(row=>row.id));
    if(remoteId&&await database.pendingSales.count())throw Error("未同期の会計を同期してから帳票を作成してください");
    guard();return journalEvents(sales,items,period);
  });
}
