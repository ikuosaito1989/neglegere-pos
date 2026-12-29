import { db } from "./db";
import { applyCashActionTotals, cashAction, reconcileTotals, type CashAction } from "./cash-model";
import { remoteId, mutate, useShared } from "./shared";
import { currentShopId, sharedDestination } from "./shops";
import { ensureReportIndex } from "./report-index";
import { captureReportScope, readOpenCash, reportPageSize } from "./report-read";

export async function changeCash(input: CashAction, operator: string) {
  if (remoteId) {
    if (
      useShared.getState().active?.role !== "owner" ||
      !useShared.getState().account?.cashClosing
    )
      throw Error("管理者のみレジ締めができます");
    return mutate("cashClosing", input);
  }
  if (sharedDestination(currentShopId))
    throw Error("共有店舗で操作してください");
  const action=cashAction.parse(input);
  const {database,guard}=captureReportScope();
  await ensureReportIndex(database,guard);
  return database.transaction("rw",database.sales,database.cashSessions,database.cashMovements,database.reportTotals,async()=>{
    guard();
    // Keep the sales lock so a checkout/refund cannot race a cash close.
    const totals=await database.reportTotals.get("global");
    if(!totals?.ready)throw Error("レジ締めを読み直してください");
    const [active,prior,lastOpened,lastClosed]=await Promise.all([
      readOpenCash(database),
      database.cashSessions.get(action.kind==="open"?action.id:action.sessionId),
      action.kind==="open"?database.cashSessions.orderBy("openedAt").last():undefined,
      action.kind==="open"?database.cashSessions.orderBy("close.at").last():undefined,
    ]);
    const sessions=[...new Map([active,prior].flatMap(row=>row?[[row.id,row] as const]:[])).values()];
    const currentMoves=await (active?database.cashMovements.where("sessionId").equals(active.id).toArray():Promise.resolve([]));
    const priorMove=action.kind==="movement"?await database.cashMovements.get(action.id):undefined;
    const movements=[...new Map([...currentMoves,...(priorMove?[priorMove]:[])].map(row=>[row.id,row])).values()];
    const oldSessions=new Map(sessions.map(row=>[row.id,JSON.stringify(row)]));
    const oldMoves=new Map(movements.map(row=>[row.id,JSON.stringify(row)]));
    applyCashActionTotals(sessions,movements,()=>totals.cash,action,operator,Date.now(),
      Math.max(lastOpened?.openedAt??0,lastClosed?.close?.at??0));
    const changedSessions=sessions.filter(row=>oldSessions.get(row.id)!==JSON.stringify(row));
    const changedMoves=movements.filter(row=>oldMoves.get(row.id)!==JSON.stringify(row));
    if(changedSessions.length)await database.cashSessions.bulkPut(changedSessions);
    if(changedMoves.length)await database.cashMovements.bulkPut(changedMoves);
    guard();
  });
}
export async function readCashPage(page=0){
  const {database,guard}=captureReportScope();
  await ensureReportIndex(database,guard);
  return database.transaction("r",database.reportTotals,database.cashSessions,database.cashMovements,async()=>{
    guard();
    const [totals,active,count]=await Promise.all([
      database.reportTotals.get("global"),readOpenCash(database),
      database.cashSessions.where("close.at").aboveOrEqual(0).count(),
    ]);
    if(!totals?.ready)throw Error("レジ締めを読み直してください");
    const current=Math.min(page,Math.max(0,Math.ceil(count/reportPageSize)-1));
    // Native indexed offset/limit (not a JS filter over all earlier pages).
    const offset=current*reportPageSize;
    const openOffset=active?await database.cashSessions.where("openedAt").above(active.openedAt).count()
      +await database.cashSessions.where("openedAt").equals(active.openedAt).filter(row=>row.id>active.id).count():Infinity;
    const history=(await database.cashSessions.orderBy("openedAt").reverse()
      .offset(offset+(openOffset<offset?1:0)).limit(reportPageSize+(openOffset>=offset&&openOffset<offset+reportPageSize?1:0)).toArray())
      .filter(row=>!!row.close).slice(0,reportPageSize);
    const sessions=[...(active?[active]:[]),...history];
    const movements=sessions.length?await database.cashMovements.where("sessionId").anyOf(sessions.map(row=>row.id)).toArray():[];
    guard();
    return {requested:page,page:current,count,active,sessions,movements,summary:active?reconcileTotals(active,movements,totals.cash):undefined};
  });
}
