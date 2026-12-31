import { captureReportScope } from "./report-read";
import { ensureReportIndex, readSaleItems } from "./report-index";
import { remoteId, useShared } from "./shared";
import {sessionHash} from "./shared-offline";
import { finishGross, foldGrossBatch, grossAccumulator, validGrossPeriod, type GrossPeriod, type GrossSummary } from "./gross-profit";
import type { db } from "./db";

export function grossSharedReady(){
  if(!remoteId)return true;
  const state=useShared.getState();
  return Boolean(state.account?.productDetails&&state.active?.id===remoteId&&["owner","staff"].includes(state.active.role)&&
    !state.offline&&!state.error&&!state.syncingInitial&&!state.syncError&&!state.pendingCount);
}

/** Same committed sales/index snapshot for all chunks. Only the selected
 * indexed period keys are retained, not the entire history of sales/items. */
export async function readGrossRows(database:typeof db,period:GrossPeriod,guard:()=>void=()=>{}):Promise<GrossSummary>{
  if(!validGrossPeriod(period))throw Error("集計期間を確認してください");
  guard();
  if(!(await database.reportTotals.get("global"))?.ready)throw Error("売上集計を読み直してください");
  // A plain index range allows native IndexedDB getAllKeys, instead of
  // a JS distinct cursor over every event. A sale may span multiple days.
  const keys=[...new Set(await database.reportLedger.where("days").between(period.start,period.end,true,true).primaryKeys())];
  const acc=grossAccumulator();
  for(let offset=0;offset<keys.length;offset+=500){
    guard();
    const ids=keys.slice(offset,offset+500);
    const [rows,items]=await Promise.all([database.sales.bulkGet(ids),readSaleItems(database,ids)]);
    if(rows.some(row=>!row))throw Error("gross-integrity");
    foldGrossBatch(acc,rows.filter(row=>row!==undefined),items,period);
  }
  guard();return finishGross(acc);
}

export async function readGrossPeriod(period:GrossPeriod):Promise<GrossSummary>{
  const scope=captureReportScope(),database=scope.database,store=remoteId;
  const token=store?localStorage.getItem("pos.session"):null,role=useShared.getState().active?.role;
  const guard=()=>{
    scope.guard();
    if(!grossSharedReady())throw Error("同期を完了してから集計してください");
  };
  guard();
  const digest=token?await sessionHash(token):null;
  const validate=async()=>{
    guard();
    if(store){
      const snapshot=await database.sharedSync.get("snapshot");
      if(!digest||!snapshot||snapshot.shop.id!==store||snapshot.shop.role!==role||snapshot.tokenHash!==digest||
        snapshot.dirtyProductIds?.length||await database.pendingSales.count()||await database.sharedImports.count()||
        await database.pendingProductSaves.count()||await database.pendingSettingsSaves.count()||await database.pendingInventoryAdjustments.count())
        throw Error("同期を完了してから集計してください");
    }
    guard();
  };
  const sharedTables=[database.sharedSync,database.pendingSales,database.sharedImports,database.pendingProductSaves,database.pendingSettingsSaves,database.pendingInventoryAdjustments];
  if(store)await database.transaction("r",sharedTables,validate);
  await ensureReportIndex(database,guard);
  return database.transaction("r",[
    database.reportLedger,database.reportTotals,database.sales,database.saleItems,...(store?sharedTables:[]),
  ],async()=>{
    await validate();
    const result=await readGrossRows(database,period,guard);
    await validate();
    return result;
  });
}
