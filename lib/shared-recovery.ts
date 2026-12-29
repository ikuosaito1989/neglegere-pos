/** Retry only storage reads/atomic transactions. Never retry a non-idempotent
 * network mutation as part of recovery. Dexie wraps native IDB exceptions. */
const transientNames=new Set(["UnknownError","AbortError","TransactionInactiveError","DatabaseClosedError"]);
export const sharedStorageMessage="店舗データを読み込めませんでした。もう一度読み込んでください。";
export function isTransientIdbError(error:unknown){
  const visited=new Set<unknown>();
  let current=error;
  while(current&&typeof current==="object"&&!visited.has(current)&&visited.size<5){
    visited.add(current);
    const value=current as {name?:unknown;inner?:unknown;cause?:unknown};
    if(typeof value.name==="string"&&transientNames.has(value.name))return true;
    current=value.inner??value.cause;
  }
  return false;
}
export function syncReason(reason:"initial"|"scope"|"server-full"|"unsupported-cursor"|"outbox"|"invalid-delta"|"server-conflict"|"storage-retry"|"storage-failed"|"concurrent-commit"){
  // Fixed technical code only: no store ID, cursor, payload or exception text.
  console.debug("[pos shared sync]",reason);
}
export async function retryIdbRead<T>(read:()=>Promise<T>,beforeRetry?:()=>void):Promise<T>{
  for(let attempt=0;;attempt++){
    try{return await read();}
    catch(error){
      if(attempt>=2||!isTransientIdbError(error))throw error;
      beforeRetry?.();
      await new Promise(resolve=>setTimeout(resolve,50*(attempt+1)));
    }
  }
}
