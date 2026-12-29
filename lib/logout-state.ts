// Persistent, origin-wide logout barrier. The marker contains no session,
// customer or product data. The epoch prevents an old document from
// resuming shared access even after another tab has finished cleanup.
export const logoutKey="pos.sharedLogout";
export const logoutEpochKey="pos.sharedLogoutEpoch";
export const logoutEvent="pos:shared-logout";
export const logoutApiLock="pos-shared-api-flight";
export const logoutMessage="ログアウト処理中です。処理が完了するまでお待ちください。";
export type LogoutPhase="checking"|"revoking"|"cleanup";
export type LogoutMarker={id:string;tokenHash:string;phase:LogoutPhase;issue?:"retry"|"protected"|"account"};
const browser=()=>typeof window!=="undefined";
const epochAtLoad=browser()?localStorage.getItem(logoutEpochKey):null;
const markerAtLoad=browser()?localStorage.getItem(logoutKey):null;
export const logoutEpochChanged=()=>browser()&&localStorage.getItem(logoutEpochKey)!==epochAtLoad;
export const logoutRaw=()=>browser()?localStorage.getItem(logoutKey):null;
export function readLogout():LogoutMarker|null {
  const raw=logoutRaw();if(!raw)return null;
  const parsed=JSON.parse(raw) as LogoutMarker;
  if(!parsed||typeof parsed.id!=="string"||typeof parsed.tokenHash!=="string"||
     !["checking","revoking","cleanup"].includes(parsed.phase))throw Error("ログアウトの確認情報を読み込めませんでした");
  return parsed;
}
const documentNeedsReload=()=>logoutEpochChanged()||(!!markerAtLoad&&!logoutRaw());
export function logoutBlocked(){return browser()&&(!!logoutRaw()||documentNeedsReload());}
export function assertSharedAvailable(){if(logoutBlocked())throw Error(logoutMessage);}
export function writeLogout(marker:LogoutMarker|null) {
  if(marker)localStorage.setItem(logoutKey,JSON.stringify(marker));
  else localStorage.removeItem(logoutKey);
  window.dispatchEvent(new Event(logoutEvent));
}
export function logoutSnapshot(){try{return documentNeedsReload()?"reload":logoutRaw()??"";}catch{return "unavailable";}}
function clearStaleTabSelection(force=false){
  // sessionStorage is per document/tab. A completed logout must also scrub
  // the suspended tab's legacy selector and credential copies before reload.
  if(!force&&!logoutEpochChanged())return;
  for(const key of Array.from({length:sessionStorage.length},(_,i)=>sessionStorage.key(i))){
    if(key&&(["pos.remote","pos.session","pos.approval","pos.until","pos.pick"].includes(key)||
      key.startsWith("pos.receiptIssuer.neglegere-pos-remote-")||
      key.startsWith("pos.sharedScopeBlocked:")||key.startsWith("pos.sharedConfirmedRole:")))sessionStorage.removeItem(key);
  }
}
// If a suspended tab was reloaded without delivering the epoch event,
// canonical localStorage selection still wins; scrub its legacy copies.
if(browser()&&epochAtLoad&&localStorage.getItem("pos.remote")!==null){
  try{clearStaleTabSelection(true);}catch{/* Canonical selection is still authoritative. */}
}
export function subscribeLogout(change:()=>void){
  const update=()=>{try{clearStaleTabSelection();}catch{/* The epoch still prevents stale access. */}change();};
  const onStorage=(e:StorageEvent)=>{if(!e.key||e.key===logoutKey||e.key===logoutEpochKey)update();};
  window.addEventListener("storage",onStorage);
  window.addEventListener(logoutEvent,update);
  window.addEventListener("pageshow",update);
  window.addEventListener("focus",update);
  document.addEventListener("visibilitychange",update);
  return()=>{window.removeEventListener("storage",onStorage);window.removeEventListener(logoutEvent,update);window.removeEventListener("pageshow",update);window.removeEventListener("focus",update);document.removeEventListener("visibilitychange",update);};
}
