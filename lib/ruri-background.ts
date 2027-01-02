import {RuriClient,ruriManualWorking} from "./manual-ruri-client";
import {RURI_ASSETS,RURI_AUTO_ATTEMPT,RURI_AUTO_DISABLED,RURI_READY,RURI_REVISION,ruriAssetsCached,ruriReady,subscribeRuriBackgroundStop} from "./manual-ruri-model";

let preparation:Promise<boolean>|undefined;
// Only public pinned assets may be downloaded. No store or question enters
// this path. Save-data/slow network, low memory/quota and unsupported APIs
// fall back to ordinary search without a blocking UI.
async function allowed(){
 if(ruriManualWorking()||document.hidden||!navigator.onLine||typeof Worker==="undefined"||typeof WebAssembly==="undefined")return false;
 const nav=navigator as Navigator&{deviceMemory?:number;connection?:{saveData?:boolean;effectiveType?:string}};
 if(nav.deviceMemory!==undefined&&nav.deviceMemory<2||nav.connection?.saveData||["slow-2g","2g"].includes(nav.connection?.effectiveType??""))return false;
 if(navigator.storage?.estimate){
  const estimate=await navigator.storage.estimate().catch(()=>undefined);
  const bytes=RURI_ASSETS.reduce((n,a)=>n+a.bytes,0);
  if(estimate?.quota!==undefined&&estimate.usage!==undefined&&estimate.quota-estimate.usage<bytes*2)return false;
 }
 return true;
}
export function ensureAutomaticRuri():Promise<boolean>{
 if(preparation)return preparation;
 preparation=(async()=>{
  try{
   if(await ruriReady())return true;
   if(localStorage.getItem(RURI_AUTO_DISABLED)||localStorage.getItem(RURI_AUTO_ATTEMPT)===RURI_REVISION||!await allowed())return false;
   const prepare=async()=>{
    if(await ruriReady())return true;
    if(localStorage.getItem(RURI_AUTO_DISABLED)||localStorage.getItem(RURI_AUTO_ATTEMPT)===RURI_REVISION||ruriManualWorking()||document.hidden||!navigator.onLine)return false;
    // Write the attempt before starting; a killed app, quota failure, or
    // cancelled download cannot repeatedly fetch 60MB on each launch.
    localStorage.setItem(RURI_AUTO_ATTEMPT,RURI_REVISION);
    const client=new RuriClient("background");let stopped=false;
    const stop=()=>{stopped=true;client.close();};
    const unsubscribe=subscribeRuriBackgroundStop(stop);
    const stored=(event:StorageEvent)=>{if(event.key===RURI_AUTO_DISABLED||event.key===RURI_AUTO_ATTEMPT&&event.newValue!==RURI_REVISION)stop();};
    const visibility=()=>{if(document.hidden)stop();};
    window.addEventListener("storage",stored);window.addEventListener("pagehide",stop);document.addEventListener("visibilitychange",visibility);
    try{
     await client.request({operation:"load",download:true});
     if(stopped||localStorage.getItem(RURI_AUTO_DISABLED)||!await ruriAssetsCached())return false;
     if(stopped||localStorage.getItem(RURI_AUTO_DISABLED))return false;
     localStorage.setItem(RURI_READY,RURI_REVISION);window.dispatchEvent(new Event("pos-ruri-ready"));
     return true;
    }finally{stop();unsubscribe();window.removeEventListener("storage",stored);window.removeEventListener("pagehide",stop);document.removeEventListener("visibilitychange",visibility);}
   };
   // Web Locks avoid repeated cross-tab reads and downloads when supported.
   // WKWebView/custom origins may not provide locks, where only the durable
   // attempt marker and in-page promise are used.
   if(navigator.locks?.request)return await navigator.locks.request("pos-ruri-auto-"+RURI_REVISION,{ifAvailable:true},lock=>lock?prepare():false);
   return await prepare();
  }catch{return false;}
 })().finally(()=>{preparation=undefined;});
 return preparation;
}
