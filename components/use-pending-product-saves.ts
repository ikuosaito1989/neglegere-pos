"use client";

import {useState} from "react";
import {useLiveQuery} from "dexie-react-hooks";
import {remoteId,useShared} from "../lib/shared";
import {pendingProductSaves,sameProductJournal,type PendingProductSave} from "../lib/pending-product-save";
import {authorizedCatalogScope} from "./use-product-catalog";

type Operation = {scope:string;id:string};
type Settled = Operation & {revision:number;entry:PendingProductSave};
type Projection = {revision:number;settled:Settled[];active?:Operation};

function readableJournal(state:ReturnType<typeof useShared.getState>){
  const shop=state.active;
  return Boolean(remoteId&&shop?.id===remoteId&&(shop.role==="owner"||shop.role==="staff")&&
    state.account?.stores.some(row=>row.id===shop.id&&row.role===shop.role)&&!state.offline&&!state.error);
}
function journalScope(){
  return readableJournal(useShared.getState())?authorizedCatalogScope():undefined;
}

/**
 * The durable pre-dispatch row is a safety journal, not a declaration that an
 * active operation has failed. Dexie's async query can also still return the
 * pre-commit row for a render after the atomic confirmed save deletes it.
 * Project only same-scope uncertainty, and retire confirmed rows from reads
 * started before confirmation until the new authoritative query catches up.
 * A later journal for the same product is never masked by an old confirmation.
 */
export function usePendingProductSaveView(){
  const readable=useShared(readableJournal);
  const scope=readable?journalScope():undefined;
  const [projection,setProjection]=useState<Projection>({revision:0,settled:[]});
  const {revision,settled,active}=projection;
  const result=useLiveQuery(async()=>{
    if(!scope||journalScope()!==scope)return undefined;
    const rows=await pendingProductSaves().catch(()=>undefined);
    return rows!==undefined&&journalScope()===scope?{scope,revision,rows}:undefined;
  },[scope,revision]);
  const observed=scope&&result?.scope===scope?result:undefined;
  const rows=observed?.rows.filter(row=>
    !(active&&active.scope===scope&&active.id===row.id)&&
    !settled.some(mark=>mark.scope===scope&&mark.id===row.id&&mark.revision>observed.revision&&sameProductJournal(mark.entry,row)));
  // With the newer subscription now authoritative, release even large image
  // bytes from previously settled journal records.
  if(observed&&settled.some(mark=>mark.scope!==scope||mark.revision<=observed.revision))
    setProjection(previous=>({...previous,settled:previous.settled.filter(mark=>mark.scope===scope&&mark.revision>observed.revision)}));

  function capture(id:string):Operation|undefined{
    return scope&&journalScope()===scope?{scope,id}:undefined;
  }
  // Only a fresh local mutation while the list itself is visible (deletion)
  // needs this in-flight mask. Already-uncertain items stay visible while the
  // explicit confirm/discard actions run, with their controls disabled.
  function begin(id:string){
    const operation=capture(id);
    if(operation&&!rows?.some(row=>row.id===id))setProjection(previous=>({...previous,active:operation}));
    return operation;
  }
  function finish(operation:Operation|undefined,...entries:(PendingProductSave|void)[]){
    if(!operation)return;
    const current=journalScope()===operation.scope;
    const observedRevision=observed?.revision??-1;
    setProjection(previous=>{
      const nextActive=previous.active===operation?undefined:previous.active;
      if(!current)return {...previous,active:nextActive};
      const nextRevision=previous.revision+1;
      const unsettled=previous.settled.filter(mark=>
        mark.scope===operation.scope&&mark.revision>observedRevision);
      // An older asynchronous read can actually include a new same-ID save
      // from another tab. Only an exactly settled journal is obsolete.
      const exact=entries.filter((entry):entry is PendingProductSave=>Boolean(entry&&entry.id===operation.id));
      return {revision:nextRevision,active:nextActive,settled:[
        ...unsettled.filter(mark=>!exact.some(entry=>sameProductJournal(mark.entry,entry))),
        ...exact.map(entry=>({...operation,entry,revision:nextRevision})),
      ]};
    });
  }
  return {rows:rows??[],ready:!remoteId||rows!==undefined,capture,begin,finish};
}
