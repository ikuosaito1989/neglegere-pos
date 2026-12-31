// GA4 page views only. Never pass user, store, transaction, product, input,
// invite, or URL parameters. This runs only on the production Japanese site,
// and preserves a previous explicit refusal.
const origin = "https://pos.neglegere.com";
const measurement = "G-H2R27FMRFM";
const choiceKey = "pos.analytics.choice.v1";
const legacyIdKey = "pos.analytics.client.v1";
const disabledKey = "ga-disable-"+measurement;
const titles: Record<string,string> = {
  "/":"neglegere ぽす | スマホレジ",
  "/lp":"無料POSレジなら neglegere ぽす｜スマホで会計・値札作成・売上管理",
  "/manual":"操作マニュアル | neglegere ぽす",
  "/help":"neglegere ぽす | スマホレジ",
  "/local-ai":"AIチャット | neglegere ぽす",
};
type TagWindow=Window & {dataLayer?:unknown[];gtag?:(...args:unknown[])=>void;[key:string]:unknown};
const tagWindow=()=>window as unknown as TagWindow;
let region:Promise<boolean>|undefined;
let installed=false;
let stopForDocument=false;
let lastPage:string|undefined;
let revision=0;

function optedOut(){
  try {
    return localStorage.getItem(choiceKey)==="deny" || navigator.doNotTrack==="1" ||
      (navigator as Navigator & {globalPrivacyControl?:boolean}).globalPrivacyControl===true;
  }catch{return true;}
}
function stop(){
  stopForDocument=true;
  tagWindow()[disabledKey]=true;
}
export function disableAnalytics(){
  stop();
  try{
    localStorage.setItem(choiceKey,"deny");localStorage.removeItem(legacyIdKey);
    sessionStorage.removeItem("pos.analytics.cta.v1");
    // GA cookies are restricted to this hostname and root path.
    for(const part of document.cookie.split(";")){
      const name=part.trim().split("=")[0];
      if(/^_ga(?:_[A-Z0-9]+)?$/.test(name)){
        document.cookie=name+"=; Max-Age=0; Path=/; Secure; SameSite=Lax";
      }
    }
    return localStorage.getItem(choiceKey)==="deny";
  }catch{return false;}
}
function safeReferrer(){
  if(!document.referrer)return true;
  try{
    const ref=new URL(document.referrer);
    // Do not load a tag with a potentially sensitive raw referrer.
    if(ref.search||ref.hash||ref.username||ref.password)return false;
    return ref.origin===origin?Object.hasOwn(titles,ref.pathname.replace(/\/$/,"")||"/"):ref.pathname==="/";
  }catch{return false;}
}
function eligible(){
  return !stopForDocument && navigator.onLine && !optedOut() &&
    window.location.origin===origin && !location.search && !location.hash && safeReferrer();
}
function regionAllowed(){
  // No telemetry is sent via this endpoint. It returns only a boolean for
  // Japan so users elsewhere are not tracked without the required consent.
  return region??=fetch("/api/analytics-region",{
    credentials:"omit",referrerPolicy:"no-referrer",cache:"no-store",
    signal:AbortSignal.timeout(4000),
  }).then(async r=>r.ok && (await r.json()).allowed===true).catch(()=>false);
}
function fixed(path:string){
  return {page_location:origin+path,page_title:titles[path],page_referrer:"",ignore_referrer:true};
}
function install(path:string){
  if(installed)return;
  installed=true;
  const w=tagWindow();
  w[disabledKey]=false;w.dataLayer=[];
  // Use the standard gtag.js snippet; no feature-level events or advertising.
  function gtag(...args:unknown[]){void args;w.dataLayer!.push(arguments);}
  w.gtag=gtag;
  gtag("consent","default",{ad_storage:"denied",ad_user_data:"denied",ad_personalization:"denied",analytics_storage:"granted"});
  gtag("js",new Date());
  gtag("set",{...fixed(path),allow_google_signals:false,allow_ad_personalization_signals:false,ads_data_redaction:true,url_passthrough:false});
  gtag("config",measurement,{
    ...fixed(path),send_page_view:true,allow_google_signals:false,
    allow_ad_personalization_signals:false, cookie_domain:"none",
    cookie_flags:"SameSite=Lax;Secure",
  });
  const script=document.createElement("script");
  script.async=true;script.referrerPolicy="no-referrer";
  script.src="https://www.googletagmanager.com/gtag/js?id="+measurement;
  document.head.append(script);
  addEventListener("offline",stop);
  window.addEventListener("storage",e=>{if(e.key===null||e.key===choiceKey){if(optedOut())stop();}});
  new MutationObserver(()=>{if(document.title!==titles[path])stop();}).observe(document.querySelector("title")!,{subtree:true,childList:true,characterData:true});
  addEventListener("hashchange",()=>{if(location.search||location.hash)stop();});
  addEventListener("popstate",()=>{if(!Object.hasOwn(titles,location.pathname.replace(/\/$/,"")||"/")||location.search||location.hash)stop();});
}
export async function analyticsSurface(path:string){
  if(typeof window==="undefined"||window.location.origin!==origin)return;
  const token=++revision;
  const page=path.replace(/\/$/,"")||"/";
  if(!Object.hasOwn(titles,page)||!eligible()){
    if(installed)stop();
    return;
  }
  if(lastPage===page)return;
  if(installed){stop();return;}
  if(document.title!==titles[page])return;
  if(!await regionAllowed()||token!==revision||!eligible())return;
  if((location.pathname.replace(/\/$/,"")||"/")!==page||lastPage===page||document.title!==titles[page])return;
  install(page);
  if(!eligible())return;
  lastPage=page;
  // The standard tag emits the initial page_view itself. No manual duplicate.
}
