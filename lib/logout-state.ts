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
export const logoutEpochChanged=()=>browser()&&localStorage.getItem(logoutEpochKey)!==epochAtLoad;
export const logoutRaw=()=>browser()?localStorage.getItem(logoutKey):null;
export function readLogout():LogoutMarker|null {
  const raw=logoutRaw();if(!raw)return null;
  const parsed=JSON.parse(raw) as LogoutMarker;
  if(!parsed||typeof parsed.id!=="string"||typeof parsed.tokenHash!=="string"||
     !["checking","revoking","cleanup"].includes(parsed.phase))throw Error("ログアウトの確認情報を読み込めませんでした");
  return parsed;
}
export function logoutBlocked(){return browser()&&(!!logoutRaw()||logoutEpochChanged());}
export function assertSharedAvailable(){if(logoutBlocked())throw Error(logoutMessage);}
export function writeLogout(marker:LogoutMarker|null) {
  if(marker)localStorage.setItem(logoutKey,JSON.stringify(marker));
  else localStorage.removeItem(logoutKey);
  window.dispatchEvent(new Event(logoutEvent));
}
export function logoutSnapshot(){try{return logoutEpochChanged()?"reload":logoutRaw()??"";}catch{return "unavailable";}}
export function subscribeLogout(change:()=>void){
  const onStorage=(e:StorageEvent)=>{if(!e.key||e.key===logoutKey||e.key===logoutEpochKey)change();};
  window.addEventListener("storage",onStorage);
  window.addEventListener(logoutEvent,change);
  window.addEventListener("pageshow",change);
  window.addEventListener("focus",change);
  document.addEventListener("visibilitychange",change);
  return()=>{window.removeEventListener("storage",onStorage);window.removeEventListener(logoutEvent,change);window.removeEventListener("pageshow",change);window.removeEventListener("focus",change);document.removeEventListener("visibilitychange",change);};
}
