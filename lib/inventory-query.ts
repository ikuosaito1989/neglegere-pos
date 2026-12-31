// Semantic inventory history is projected and executed only in the currently
// authorized client. The API receives narrow date bounds and its own keyset
// cursor, never the user's question or arbitrary query.
import {z} from "zod";
import {inventoryMovement, inventoryCursor, type InventoryCursor, type InventoryMovement} from "./inventory-model";
import type {StoreQuery} from "./store-query";
export const INVENTORY_QUERY_MAX_ROWS=10000;
const pageSchema=z.object({
  version:z.number().int().nonnegative().safe(),
  movements:z.array(inventoryMovement).max(100),
  nextCursor:inventoryCursor.optional(),
});
type HistoryPageRequest={expectedVersion:number;cursor?:InventoryCursor;fromCreatedAt?:number;toCreatedAt?:number};
export function inventoryQueryBounds(q:StoreQuery) {
  let fromCreatedAt:number|undefined,toCreatedAt:number|undefined;
  const start=(n:number)=>{fromCreatedAt=fromCreatedAt===undefined?n:Math.max(fromCreatedAt,n);};
  const end=(n:number)=>{toCreatedAt=toCreatedAt===undefined?n:Math.min(toCreatedAt,n);};
  for(const c of q.where){
    if(c.field!=="date"||!/^\d{4}-\d{2}-\d{2}$/.test(c.value))continue;
    const t=Date.parse(c.value+"T00:00:00+09:00");
    if(!Number.isFinite(t))throw Error("inventory-query-invalid-date");
    if(c.op==="eq"||c.op==="gte")start(t);
    if(c.op==="gt")start(t+86400000);
    if(c.op==="eq"||c.op==="lte")end(t+86400000);
    if(c.op==="lt")end(t);
  }
  // Persisted movements only have a nonnegative UNIX creation timestamp.
  if(fromCreatedAt!==undefined)fromCreatedAt=Math.max(0,fromCreatedAt);
  return {fromCreatedAt,toCreatedAt};
}
const earlier=(a:InventoryCursor,b:InventoryCursor)=>a.createdAt<b.createdAt||(a.createdAt===b.createdAt&&a.id<b.id);
export async function readInventoryQueryHistory(q:StoreQuery,version:number,fetchPage:(request:HistoryPageRequest)=>Promise<unknown>,guard:()=>void,maxRows=INVENTORY_QUERY_MAX_ROWS):Promise<InventoryMovement[]|null>{
  const bounds=inventoryQueryBounds(q),rows:InventoryMovement[]=[],started=Date.now();
  let cursor:InventoryCursor|undefined;
  if(bounds.toCreatedAt!==undefined&&(bounds.toCreatedAt<=0||bounds.fromCreatedAt!==undefined&&bounds.toCreatedAt<=bounds.fromCreatedAt))return [];
  for(;;){
    guard();
    if(Date.now()-started>8000)return null; // Narrow the range rather than wait on a long series of page reads.
    const page=pageSchema.parse(await fetchPage({expectedVersion:version,...bounds,cursor}));
    guard();
    if(page.version!==version)throw Error("inventory-query-version-changed");
    let last=cursor;
    for(const movement of page.movements){
      if(last&&!earlier(movement,last)||bounds.fromCreatedAt!==undefined&&movement.createdAt<bounds.fromCreatedAt||bounds.toCreatedAt!==undefined&&movement.createdAt>=bounds.toCreatedAt)
        throw Error("inventory-query-invalid-page");
      last=movement;
      if(rows.length>=maxRows)return null;
      rows.push(movement);
    }
    const next=page.nextCursor;
    if(!next)return rows;
    if(!last||page.movements.length===0||last.id!==next.id||last.createdAt!==next.createdAt)throw Error("inventory-query-invalid-cursor");
    if(rows.length>=maxRows)return null; // Never present a partial total.
    cursor=next;
  }
}
