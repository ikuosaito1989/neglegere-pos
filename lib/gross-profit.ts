import type { Sale, Item } from "./db";
import { activeRefunds, returnDay } from "./refunds";

/** Gross profit is an operational, tax-inclusive estimate using the recorded
 * checkout line's allocated net and unit cost. A refunded/voided unit reverses
 * its original COGS regardless of whether physical inventory is restored.
 * Inventory losses and other expenses are outside this metric. */
export function grossLineAmounts(net:number,quantity:number,cost:number|null|undefined,sign:1|-1){
  if(!Number.isSafeInteger(net)||net<0||!Number.isSafeInteger(quantity)||quantity<=0)throw Error("gross-integrity");
  const revenue=sign*net;
  if(cost==null)return {known_sales_amount:null,cogs_amount:null,gross_profit_amount:null,unknown_cost_amount:revenue,unknown_cost_count:1};
  if(!Number.isSafeInteger(cost)||cost<0)throw Error("gross-integrity");
  const cogs=sign*(cost*quantity),profit=revenue-cogs;
  if(!Number.isSafeInteger(cogs)||!Number.isSafeInteger(profit))throw Error("gross-integrity");
  return {known_sales_amount:revenue,cogs_amount:cogs,gross_profit_amount:profit,unknown_cost_amount:0,unknown_cost_count:0};
}

export type GrossTotals={
  sales:number; knownSales:number; cogs:number; profit:number;
  knownCount:number; unknownSales:number; unknownCount:number;
};
export type GrossProduct=GrossTotals & {id:string;name:string};
export type GrossSummary={total:GrossTotals;products:GrossProduct[]};
export type GrossPeriod={start:string;end:string};
export const emptyGross=():GrossTotals=>({sales:0,knownSales:0,cogs:0,profit:0,knownCount:0,unknownSales:0,unknownCount:0});
export function grossAccumulator(){
  const total=emptyGross(),products=new Map<string,GrossProduct>();
  return {total,products};
}
type GrossAccumulator=ReturnType<typeof grossAccumulator>;
function safeAdd(a:number,b:number){
  const n=a+b;if(!Number.isSafeInteger(n))throw Error("gross-integrity");return n;
}
function add(target:GrossTotals,amount:ReturnType<typeof grossLineAmounts>){
  target.sales=safeAdd(target.sales,safeAdd(amount.known_sales_amount??0,amount.unknown_cost_amount));
  target.knownSales=safeAdd(target.knownSales,amount.known_sales_amount??0);
  target.cogs=safeAdd(target.cogs,amount.cogs_amount??0);
  target.profit=safeAdd(target.profit,amount.gross_profit_amount??0);
  target.knownCount=safeAdd(target.knownCount,amount.unknown_cost_count===0?1:0);
  target.unknownSales=safeAdd(target.unknownSales,amount.unknown_cost_amount);
  target.unknownCount=safeAdd(target.unknownCount,amount.unknown_cost_count);
}
export function validGrossPeriod(period:GrossPeriod){
  const valid=(value:string)=>/^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value+"T00:00:00Z")) && new Date(value+"T00:00:00Z").toISOString().slice(0,10)===value;
  return valid(period.start)&&valid(period.end)&&period.start<=period.end;
}
export function foldGrossBatch(acc:GrossAccumulator,sales:Sale[],items:Item[],period:GrossPeriod) {
  if(!validGrossPeriod(period))throw Error("gross-period");
  const bySale=new Map<string,Item[]>();
  for(const item of items){
    const rows=bySale.get(item.saleId)??[];rows.push(item);bySale.set(item.saleId,rows);
  }
  const includes=(date:string)=>date>=period.start&&date<=period.end;
  for(const sale of sales){
    const original=includes(returnDay(sale.createdAt));
    const voided=sale.void&&includes(returnDay(sale.updatedAt));
    const refunds=activeRefunds(sale).filter(row=>includes(row.returnDate??returnDay(row.createdAt)));
    if(!original&&!voided&&!refunds.length)continue;
    const source=bySale.get(sale.id)??[];
    if(!source.length||source.reduce((n,line)=>safeAdd(n,line.net),0)!==sale.total)throw Error("gross-integrity");
    const byId=new Map(source.map(line=>[line.id,line]));
    function movement(line:Item,net:number,quantity:number,sign:1|-1){
      const values=grossLineAmounts(net,quantity,line.cost,sign);
      const row=acc.products.get(line.productId)??{...emptyGross(),id:line.productId,name:line.name};
      add(acc.total,values);add(row,values);acc.products.set(row.id,row);
    }
    if(original)for(const item of source)movement(item,item.net,item.quantity,1);
    if(voided)for(const item of source)movement(item,item.net,item.quantity,-1);
    for(const refund of refunds)for(const entry of refund.lines){
      const item=byId.get(entry.itemId);
      if(!item||entry.quantity>item.quantity||entry.net>item.net)throw Error("gross-integrity");
      movement(item,entry.net,entry.quantity,-1);
    }
  }
}
export function finishGross(acc:GrossAccumulator):GrossSummary{
  return {total:acc.total,products:[...acc.products.values()].sort((a,b)=>Number(b.knownCount>0)-Number(a.knownCount>0)||b.profit-a.profit||a.name.localeCompare(b.name,"ja")||a.id.localeCompare(b.id))};
}
export function grossRate(value:GrossTotals):number|null {
  return value.knownCount&&value.knownSales>0?value.profit/value.knownSales*100:null;
}
