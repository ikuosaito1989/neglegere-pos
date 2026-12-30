import type { db, Item, Sale } from "./db";
import type { CashTotals } from "./cash-model";
import { activeRefunds, returnDay } from "./refunds";

type Database = typeof db;
const batchSize = 500;
const rates = [0, 1, 8, 10] as const;
type Tax = Record<(typeof rates)[number], number>;
type Projection = {tax: Tax; cash: CashTotals};
export type ReportLedger = Projection & {id:string; days:string[]; aliases:string[]};
export type ReportTotals = Projection & {id:"global"; revision:string; ready:boolean; after?:string; saleCount:number};
const taxEmpty = (): Tax => ({0:0,1:0,8:0,10:0});
const cashEmpty = (): CashTotals => ({sales:0,returns:0,returnCancellations:0});
const empty = (): ReportTotals => ({id:"global", revision:crypto.randomUUID(), ready:false, saleCount:0, tax:taxEmpty(), cash:cashEmpty()});
function change(totals:ReportTotals, value:ReportLedger, sign:1|-1){
  totals.saleCount += sign;
  for(const rate of rates)totals.tax[rate] += sign * value.tax[rate];
  for(const key of ["sales","returns","returnCancellations"] as const)totals.cash[key]+=sign*value.cash[key];
}

/** A projection only, never a source of truth: input is the exact committed sale and its lines. */
export function projectReportSale(sale:Sale, items:Item[]):ReportLedger {
  const tax = taxEmpty(), cash = cashEmpty();
  const days = new Set([returnDay(sale.createdAt)]);
  if(sale.void)days.add(returnDay(sale.updatedAt));
  const byId = new Map(items.map(item=>[item.id,item]));
  if(!sale.void)for(const item of items)tax[item.taxRate??0]+=item.net;
  for(const refund of activeRefunds(sale)){
    days.add(refund.returnDate??returnDay(refund.createdAt));
    for(const line of refund.lines){
      const item=byId.get(line.itemId);
      if(item)tax[item.taxRate??0]-=line.net;
    }
  }
  if(sale.cashPayment??sale.method==="現金"){
    cash.sales=sale.total;
    if(sale.void)cash.returns=sale.total;
    for(const refund of sale.refunds??[]){
      const value=refund.lines.reduce((sum,line)=>sum+line.net,0);
      cash.returns+=value;
      if(refund.cancelledAt!==undefined)cash.returnCancellations+=value;
    }
  }
  const aliases=[...new Set(items.map(item=>JSON.stringify([item.name.normalize("NFKC").replace(/\s/g,""),item.productId])))];
  return {id:sale.id,days:[...days],aliases,tax,cash};
}

function splitItems(items:Item[]){
  const lookup=new Map<string,Item[]>();
  for(const item of items){
    const group=lookup.get(item.saleId);
    if(group)group.push(item);else lookup.set(item.saleId,[item]);
  }
  return lookup;
}
export async function readSaleItems(database:Database, ids:readonly string[],maxRows=Infinity){
  const rows:Item[]=[];
  for(let start=0; start<ids.length; start+=batchSize)
    {
      let query=database.saleItems.where("saleId").anyOf(ids.slice(start,start+batchSize));
      if(Number.isFinite(maxRows))query=query.limit(maxRows-rows.length+1);
      const batch=await query.toArray();
      if(rows.length+batch.length>maxRows)throw Error("query-limit");
      // Don't spread a huge result into function arguments (mobile limits).
      for(const row of batch)rows.push(row);
    }
  // Preserve the old primary-key ordering (including within each sale).
  return rows.sort((a,b)=>a.id < b.id?-1:a.id > b.id?1:0);
}

/** Full restore / snapshot / authorization change invalidates all derived private rows. */
export async function invalidateReportIndex(database:Database){
  await database.reportTotals.clear();
  await database.reportLedger.clear();
}

async function replaceRows(database:Database,totals:ReportTotals,keys:string[],sales:(Sale|undefined)[],items:Item[]){
  const old=await database.reportLedger.bulkGet(keys);
  const bySale=splitItems(items),updated:ReportLedger[]=[],removed:string[]=[];
  for(let i=0;i<keys.length;i++){
    if(old[i])change(totals,old[i]!,-1);
    const sale=sales[i];
    if(sale){
      const next=projectReportSale(sale,bySale.get(sale.id)??[]);
      change(totals,next,1);updated.push(next);
    }else removed.push(keys[i]);
  }
  if(updated.length)await database.reportLedger.bulkPut(updated);
  if(removed.length)await database.reportLedger.bulkDelete(removed);
}
/** Run in the same write transaction as the sale/item mutations. No scan of other sales.
 * During a lazy rebuild, even the keys not yet visited are overridden now.
 * A later bootstrap chunk replaces that contribution instead of counting it twice.
 */
export async function updateReportIndex(database:Database, ids:readonly string[],guard=()=>{},advance=()=>{}){
  if(!ids.length)return;
  const totals=await database.reportTotals.get("global");
  if(!totals)return;
  const keys=[...new Set(ids)];
  for(let start=0;start<keys.length;start+=batchSize){
    guard();const chunk=keys.slice(start,start+batchSize);
    const [sales,items]=await Promise.all([database.sales.bulkGet(chunk),readSaleItems(database,chunk)]);
    await replaceRows(database,totals,chunk,sales,items);advance();
  }
  guard();totals.revision=crypto.randomUUID();
  await database.reportTotals.put(totals);
}

/** Build lazily in bounded, resumable transactions. Authoritative row changes
 * update the partial projection in the same write transaction. The cursor and
 * partial sum commit together. Full restore/scope change clears both, so no
 * stale partial results can survive or be published. Other sales can proceed
 * between chunks. Only the READY marker is permitted for reporting.
 */
export async function ensureReportIndex(database:Database,guard:()=>void=()=>{},yieldBetween:()=>Promise<void>=()=>new Promise(resolve=>setTimeout(resolve,0))){
  guard();
  if((await database.reportTotals.get("global"))?.ready){guard();return;}
  for(;;){
    guard();
    const complete=await database.transaction("rw",database.sales,database.saleItems,database.reportLedger,database.reportTotals,async()=>{
      guard();
      let totals=await database.reportTotals.get("global");
      if(totals?.ready)return true;
      if(!totals){await database.reportLedger.clear();totals=empty();}
      const sales:Sale[]=totals.after===undefined
        ?await database.sales.orderBy("id").limit(batchSize).toArray()
        :await database.sales.where("id").above(totals.after).limit(batchSize).toArray();
      guard();
      if(!sales.length){
        totals.ready=true;delete totals.after;
      }else{
        const keys=sales.map(row=>row.id),items=await readSaleItems(database,keys);
        guard();await replaceRows(database,totals,keys,sales,items);
        totals.after=keys[keys.length-1];
      }
      totals.revision=crypto.randomUUID();
      guard();await database.reportTotals.put(totals);
      return totals.ready;
    });
    guard();
    if(complete)return;
    // Yield out of the IndexedDB transaction so normal writes and UI can run.
    await yieldBetween();
  }
}

export type PeriodSource={sales:Sale[];items:Item[]};
function shift(date:string,delta:number){return new Date(Date.parse(date+"T00:00:00Z")+delta*86400000).toISOString().slice(0,10);}
/** Requires a complete index in this same read transaction; use a JST range
 * for chart/AI, or a one-day boundary expansion for existing device-zone
 * document functions, which filter by exact local date after the read.
 */
export async function readPeriodRows(database:Database,start:string,end:string,localZone=false,includeItems=true,maxRows=Infinity):Promise<PeriodSource>{
  if(!(await database.reportTotals.get("global"))?.ready)throw Error("売上集計を読み直してください");
  if(start>end)return {sales:[],items:[]};
  let selection=database.reportLedger.where("days").between(localZone?shift(start,-1):start,localZone?shift(end,1):end,true,true).distinct();
  if(Number.isFinite(maxRows))selection=selection.limit(maxRows+1);
  const keys=[...new Set(await selection.primaryKeys())];
  if(keys.length>maxRows)throw Error("query-limit");
  const sales:Sale[]=[];
  for(let offset=0;offset<keys.length;offset+=batchSize)
    sales.push(...(await database.sales.bulkGet(keys.slice(offset,offset+batchSize))).filter((row):row is Sale=>Boolean(row)));
  sales.sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
  return {sales,items:includeItems?await readSaleItems(database,sales.map(row=>row.id),maxRows):[]};
}

/** Historic names remain globally ambiguous even when aggregation is date-limited.
 * A multi-entry index returns distinct normalized-name/product bindings without
 * fetching unrelated historic line objects.
 */
export async function historicalProductIds(database:Database,name:string){
  const prefix=JSON.stringify([name.normalize("NFKC").replace(/\s/g,"")]).slice(0,-1)+",";
  return (await database.reportLedger.where("aliases").between(prefix,prefix+"\uffff",true,true).uniqueKeys())
    .map(value=>(JSON.parse(String(value)) as [string,string])[1]);
}

/** Capture affected parent sale IDs before a delta deletes/overwrites lines. */
export async function affectedReportSaleIds(database:Database, data:Record<string,object[]>, deleted?:Record<string,string[]>){
  const sales=(data.sales??[]) as Sale[],items=(data.saleItems??[]) as Item[];
  const ids=new Set([...sales.map(row=>row.id),...(deleted?.sales??[]),...items.map(row=>row.saleId)]);
  const changedLines=[...new Set([...items.map(row=>row.id),...(deleted?.saleItems??[])])];
  for(let at=0;at<changedLines.length;at+=batchSize){
    for(const prior of await database.saleItems.bulkGet(changedLines.slice(at,at+batchSize)))if(prior)ids.add(prior.saleId);
  }
  return [...ids];
}
