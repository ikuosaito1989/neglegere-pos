import { native, bearer } from "./platform";
import Dexie from "dexie";
import {logoutKey,logoutEpochKey,logoutApiLock,readLogout,writeLogout,logoutBlocked,type LogoutMarker} from "./logout-state";
import {sessionHash} from "./shared-offline";
import {markLegacyAuthenticatedHistory,deleteAuthenticatedManualHistory} from "./manual-ruri-history";
import {authorizedReload} from "./unsaved-drafts";

export const remoteDatabasePrefix="neglegere-pos-remote-";
const protectionTables=["pendingSales","cartDrafts","sharedImports","pendingProductSaves","pendingSettingsSaves","pendingInventoryAdjustments"];
const operationLock="pos-shared-logout-operation";
const protectedMessage="共有店舗に未同期の会計・保留・未確定の保存があります。すべての店舗で処理を完了してからログアウトしてください。";
const checkMessage="共有店舗の保存状況を確認できませんでした。別の画面を閉じて、もう一度お試しください。";
const retryMessage="ログアウトを完了できませんでした。通信状況を確認し、別の画面を閉じて再試行してください。";
const accountMessage="ログイン状態が変わったため処理を停止しました。別の画面を閉じて確認してください。";
class ProtectedLogout extends Error {}
class LogoutAccountChanged extends Error {}
export const isRemoteDatabaseName=(name:string)=>name.startsWith(remoteDatabasePrefix)&&name.length>remoteDatabasePrefix.length;
export const isSharedPreferenceKey=(key:string)=>key.startsWith("pos.accountingCsv.shared:")||key.startsWith("pos.lastPayment.shared:")||key.startsWith("pos.receiptIssuer."+remoteDatabasePrefix)||
  key.startsWith("pos.sharedScopeBlocked:")||key.startsWith("pos.sharedConfirmedRole:");
function namesIn(storage:Storage){return Array.from({length:storage.length},(_,i)=>storage.key(i)).filter((v):v is string=>!!v);}
async function databaseNames(){
  // Native enumeration (where supported) and Dexie's registry both enumerate
  // the reserved shared namespace; never infer remote DBs from store names.
  const names=typeof indexedDB.databases==="function"?(await indexedDB.databases()).flatMap(d=>typeof d.name==="string"?[d.name]:[]):await Dexie.getDatabaseNames();
  return Array.from(new Set(names)).sort();
}
function assertMarker(marker:LogoutMarker){
  const current=readLogout();
  if(current?.id!==marker.id)throw new LogoutAccountChanged(accountMessage);
}
async function assertToken(marker:LogoutMarker,allowMissing=false){
  assertMarker(marker);
  const token=localStorage.getItem("pos.session");
  if(!token&&allowMissing)return null;
  if(!token||await sessionHash(token)!==marker.tokenHash)throw new LogoutAccountChanged(accountMessage);
  assertMarker(marker);
  if(localStorage.getItem("pos.session")!==token)throw new LogoutAccountChanged(accountMessage);
  return token;
}
// Read old schemas without opening with the current Dexie versions or
// upgrading/creating a database. Any failed count is a refusal, not zero.
export async function hasProtectedRows(name:string):Promise<boolean>{
  if(!isRemoteDatabaseName(name))throw Error(checkMessage);
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open(name);
    let database:IDBDatabase|undefined,missing=false,done=false;
    const finish=(value?:boolean)=>{
      if(done)return;done=true;clearTimeout(timer);database?.close();
      value===undefined?reject(Error(checkMessage)):resolve(value);
    };
    const timer=setTimeout(()=>finish(),5000);
    request.onupgradeneeded=()=>{missing=true;request.transaction?.abort();};
    request.onerror=()=>finish(missing?false:undefined);
    request.onblocked=()=>finish();
    request.onsuccess=()=>{
      database=request.result;
      if(done){database.close();return;}
      database.onversionchange=()=>finish();
      try{
        const tables=protectionTables.filter(n=>database!.objectStoreNames.contains(n));
        if(!tables.length){finish(false);return;}
        const transaction=database.transaction(tables,"readonly");
        let protectedRows=false;
        transaction.oncomplete=()=>finish(protectedRows);
        transaction.onabort=transaction.onerror=()=>finish();
        for(const n of tables){
          const count=transaction.objectStore(n).count();
          count.onsuccess=()=>{if(count.result>0)protectedRows=true;};
        }
      }catch{finish();}
    };
  });
}
async function assertNoProtected(names:string[]){
  for(const name of names)if(await hasProtectedRows(name))throw new ProtectedLogout(protectedMessage);
}
function remoteNames(names:string[]){return names.filter(isRemoteDatabaseName);}
async function withDrainLocks<T>(names:string[],fn:()=>Promise<T>){
  if(!navigator.locks)throw Error(checkMessage);
  const stores=new Set(names.map(name=>name.slice(remoteDatabasePrefix.length)));
  const selected=localStorage.getItem("pos.remote")||sessionStorage.getItem("pos.remote");
  if(selected)stores.add(selected);
  for(const key of namesIn(localStorage)){
    for(const prefix of ["pos.sharedScopeBlocked:","pos.sharedConfirmedRole:"])if(key.startsWith(prefix))stores.add(key.slice(prefix.length));
  }
  const known=[...stores].filter(Boolean).sort();
  // Same acquisition order as checkout (cart lock -> shared store lock).
  // In-flight requests finish before logout; new requests hit the marker.
  const locks=[...known.map(id=>"pos-cart-write:"+remoteDatabasePrefix+id),
    ...known.map(id=>"pos-shared-"+id),logoutApiLock];
  const controller=new AbortController();
  let timer:ReturnType<typeof setTimeout>|undefined=setTimeout(()=>controller.abort(),10000);
  const acquire=async(i:number):Promise<T>=>i===locks.length?
    (clearTimeout(timer),timer=undefined,fn()):
    await navigator.locks.request(locks[i],{signal:controller.signal},()=>acquire(i+1));
  try{return await acquire(0);}finally{clearTimeout(timer);}
}
async function deleteRemoteDatabase(name:string) {
  if(!isRemoteDatabaseName(name))throw Error(checkMessage);
  // An IDB delete cannot be cancelled. A blocked request leaves the marker
  // durable; no login can recreate the namespace until a later successful
  // delete (queued behind it) verifies completion.
  let timer:ReturnType<typeof setTimeout>|undefined;
  const removal=typeof indexedDB.databases==="function"?new Promise<void>((resolve,reject)=>{
    const request=indexedDB.deleteDatabase(name);
    request.onsuccess=()=>resolve();request.onerror=()=>reject(Error(retryMessage));
  }):Dexie.delete(name);
  try{await Promise.race([removal,new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error(retryMessage)),5000);})]);}
  finally{clearTimeout(timer);}

}
async function revoke(token:string){
  // Logout removes only the bearer session on the server. Retrying an
  // already removed session gets the exact verified API denial below.
  const response=await fetch("https://neglegere.com/api/pos",{
    method:"POST",credentials:"omit",cache:"no-store",
    headers:{"Content-Type":"application/json",Authorization:"Bearer "+bearer(token)},
    body:JSON.stringify({action:"logout"}),signal:AbortSignal.timeout(20000),
  });
  const result=await response.json();
  if(response.ok&&result&&typeof result==="object"&&!Array.isArray(result)&&Object.keys(result).length===0)return;
  if([400,401,403].includes(response.status)&&result?.error==="ログインまたは再招待が必要です")return;
  throw Error(retryMessage);
}
function clearSharedPreferences(){
  for(const storage of [localStorage,sessionStorage])
    for(const key of namesIn(storage))
      if(isSharedPreferenceKey(key)||["pos.approval","pos.until","pos.pick","pos.session","pos.remote"].includes(key))storage.removeItem(key);
  // Keep the explicit empty selection so a suspended tab's legacy
  // sessionStorage value cannot restore an old shared selection.
  localStorage.setItem("pos.remote","");
}
async function run(marker:LogoutMarker){
  const initialNames=await databaseNames();
  await withDrainLocks(remoteNames(initialNames),async()=>{
    assertMarker(marker);
    const currentNames=await databaseNames();
    const remotes=remoteNames(currentNames);
    if(remotes.some(name=>!initialNames.includes(name)))throw Error(checkMessage);
    await assertNoProtected(remotes);
    if(marker.phase!=="cleanup"){
      const token=await assertToken(marker);
      if(!token)throw new LogoutAccountChanged(accountMessage);
      // Tag known, previously unlabelled authenticated history while the
      // current token is still available. No guest row is destroyed.
      await markLegacyAuthenticatedHistory(token,currentNames);
      assertMarker(marker);
      marker={...marker,phase:"revoking",issue:undefined};writeLogout(marker);
      await revoke(token);
      // Server acknowledgement recorded before removing the credential.
      // A restart after this write resumes cleanup without another request.
      await assertToken(marker,true);
      marker={...marker,phase:"cleanup",issue:undefined};writeLogout(marker);
    }
    await assertToken(marker,true);
    if(native) await native.clearSession();
    localStorage.removeItem("pos.session");
    // Close the page's shared connection before deleting. Other same-origin
    // tabs receive the phase/epoch notification and Dexie's versionchange.
    const {db}=await import("./db");
    if(isRemoteDatabaseName(db.name))db.close();
    await assertNoProtected(remotes);
    for(const name of remotes){assertMarker(marker);if(localStorage.getItem("pos.session"))throw new LogoutAccountChanged(accountMessage);await deleteRemoteDatabase(name);}
    const remaining=remoteNames(await databaseNames());
    if(remaining.length)throw Error(retryMessage);
    await deleteAuthenticatedManualHistory(await databaseNames());
    // No new remote namespace may have appeared while history cleanup ran.
    if(remoteNames(await databaseNames()).length)throw Error(retryMessage);
    if(localStorage.getItem("pos.session"))throw new LogoutAccountChanged(accountMessage);
    clearSharedPreferences();
    assertMarker(marker);
    // Publish completion first, so every stale document stays blocked.
    localStorage.setItem(logoutEpochKey,crypto.randomUUID());
    localStorage.removeItem(logoutKey);
    authorizedReload(true);
  });
}
export async function sharedLogout(start=false){
  if(typeof navigator==="undefined"||!navigator.locks)throw Error(checkMessage);
  return navigator.locks.request(operationLock,{ifAvailable:true},async lock=>{
    if(!lock)return;
    let marker=readLogout();
    if(!marker){
      if(!start||logoutBlocked())return;
      const token=localStorage.getItem("pos.session");
      if(!token)throw Error("再ログインしてください");
      marker={id:crypto.randomUUID(),tokenHash:await sessionHash(token),phase:"checking"};
      if(localStorage.getItem("pos.session")!==token)throw new LogoutAccountChanged(accountMessage);
      writeLogout(marker);
    }
    try{await run(marker);}
    catch(error){
      const current=readLogout();
      if(current?.id!==marker.id)throw error;
      if(current.phase==="checking"){
        // Preflight did not revoke or destroy anything. Resume original UI.
        writeLogout(null);
        throw Error(error instanceof ProtectedLogout?protectedMessage:error instanceof LogoutAccountChanged?accountMessage:checkMessage);
      }
      writeLogout({...current,issue:error instanceof ProtectedLogout?"protected":error instanceof LogoutAccountChanged?"account":"retry"});
      throw Error(error instanceof ProtectedLogout?protectedMessage:error instanceof LogoutAccountChanged?accountMessage:retryMessage);
    }
  });
}

// Only a post-request safety stop with newly discovered protected data may
// leave the cleanup barrier. Re-enter the normal authorization flow without
// deleting the surviving stores/outbox. The original actor checks on login
// and sync still govern any retained protected data.
export async function recoverProtectedLogout(){
  if(!navigator.locks)throw Error(checkMessage);
  return navigator.locks.request(operationLock,{ifAvailable:true},async lock=>{
    if(!lock)return;
    const current=readLogout();
    if(!current||current.issue!=="protected"||current.phase==="checking")return;
    await assertToken(current,true);
    if(current.phase==="cleanup"){
      if(native) await native.clearSession();
      localStorage.removeItem("pos.session");
      localStorage.setItem("pos.remote","");
      sessionStorage.removeItem("pos.remote");
    }
    assertMarker(current);
    localStorage.setItem(logoutEpochKey,crypto.randomUUID());
    localStorage.removeItem(logoutKey);
    authorizedReload(true);
  });
}
