// This is deliberately not a general-purpose analytics API. All messages are
// fixed names and never receive business values, DOM text or arbitrary params.
export const analyticsEvents = [
  "lp_view","lp_start","lp_manual_open","lp_video_play","lp_video_open","app_view",
  "tab_products","tab_labels","tab_register","tab_sales","tab_settings","manual_open",
  "product_create_open","product_create_saved","product_edit_saved","product_search",
  "scan_matched","scan_unregistered","checkout_saved","receipt_created","labels_created",
  "report_exported","ai_cloud_used","ai_offline_used","ai_open",
] as const;
export type AnalyticsEvent = typeof analyticsEvents[number];
type Choice = "allow" | "deny" | "";
type Surface = "lp" | "app" | "manual";
const origin = "https://pos.neglegere.com";
const choiceKey = "pos.analytics.choice.v1";
const idKey = "pos.analytics.client.v1";
const ctaKey = "pos.analytics.cta.v1";
const events = new Set<string>(analyticsEvents);
const listeners = new Set<() => void>();
let frame: HTMLIFrameElement | undefined;
let ready = false;
let started = false;
let surface: Surface | undefined;
let lastTab: AnalyticsEvent | undefined;
let client: string | undefined;
let queue: {name:AnalyticsEvent;surface:Surface;until:number}[] = [];
let choice:Choice = "";

export function analyticsProduction() {
  return typeof window !== "undefined" && window.location.origin === origin;
}
function readChoice():Choice {
  try {
    const value = localStorage.getItem(choiceKey);
    return value === "allow" || value === "deny" ? value : "";
  } catch { return ""; }
}
function publish() { for(const listener of listeners) listener(); }
export function analyticsChoice() {return choice;}
export function subscribeAnalytics(listener:()=>void){listeners.add(listener);return ()=>{listeners.delete(listener);};}
function eligible(){return analyticsProduction() && choice === "allow" && readChoice() === "allow" && navigator.onLine && Boolean(surface);}
function stop(){
  try{frame?.remove();}catch{} frame=undefined;ready=false;queue=[];client=undefined;
}
function anonymousClient(){
  try {
    const existing=localStorage.getItem(idKey);
    if(existing && /^\d{1,10}\.\d{10}$/.test(existing))return existing;
    const value=String(crypto.getRandomValues(new Uint32Array(1))[0])+"."+Math.floor(Date.now()/1000);
    localStorage.setItem(idKey,value);return value;
  }catch{return undefined;}
}
function deliver(name:AnalyticsEvent,s:Surface){
  if(!eligible()||!frame||!ready||!client)return;
  try{frame.contentWindow?.postMessage({kind:"pos-ga-event",name,surface:s},"*");}
  catch{/* telemetry never changes an operation's outcome */}
}
function ensureFrame(){
  if(!eligible()||frame)return;
  client=anonymousClient();if(!client)return;
  const node=document.createElement("iframe");
  node.setAttribute("sandbox","allow-scripts");
  node.referrerPolicy="no-referrer";node.src="/analytics-frame.html";
  node.hidden=true;node.title="利用状況の計測";node.setAttribute("aria-hidden","true");
  frame=node;document.body.append(node);
}
function message(event:MessageEvent){
  if(!frame||event.source!==frame.contentWindow||event.origin!=="null"||!eligible()||!client)return;
  if(event.data==="pos-ga-ready"&&!ready){
    try{frame.contentWindow?.postMessage({kind:"pos-ga-init",client,surface},"*");}
    catch{return;}
    ready=true;const pending=queue;queue=[];
    for(const item of pending)if(item.until>Date.now())deliver(item.name,item.surface);
  }
}
function view(){
  if(!surface)return;
  trackAnalytics(surface==="lp"?"lp_view":surface==="manual"?"manual_open":"app_view");
  if(surface==="app"&&lastTab)trackAnalytics(lastTab);
}
function syncChoice(){
  const next=readChoice();
  if(next===choice)return;
  choice=next;if(next!=="allow"){stop();try{localStorage.removeItem(idKey);sessionStorage.removeItem(ctaKey);}catch{}}
  else {ensureFrame();view();}
  publish();
}
export function setAnalyticsChoice(next:"allow"|"deny"){
  if(!analyticsProduction())return;
  try {
    localStorage.setItem(choiceKey,next);
    if(next==="deny"){localStorage.removeItem(idKey);sessionStorage.removeItem(ctaKey);}
  } catch { // A blocked persistence store must fail closed.
    choice="";stop();publish();return;
  }
  syncChoice();
}
export function initializeAnalytics(){
  if(!analyticsProduction()||started)return;
  started=true;choice=readChoice();publish();
  window.addEventListener("message",message);
  window.addEventListener("offline",()=>{stop();try{sessionStorage.removeItem(ctaKey);}catch{}});
  window.addEventListener("online",ensureFrame);
  window.addEventListener("storage",event=>{
    if(event.key===null||event.key===choiceKey){syncChoice();}
  });
  ensureFrame();
}
export function analyticsSurface(path:string){
  if(!analyticsProduction())return;
  initializeAnalytics();
  const next=path==="/lp"||path==="/lp/"?"lp":path==="/manual"||path==="/manual/"?"manual":path==="/"||path==="/help"||path==="/help/"||path==="/local-ai"||path==="/local-ai/"?"app":undefined;
  if(next===surface)return;
  surface=next;if(!surface){stop();return;}
  ensureFrame();view();
  if(path==="/help"||path==="/help/"||path==="/local-ai"||path==="/local-ai/")trackAnalytics("ai_open");
  // A full LP→app navigation must not block on analytics. Only this one fixed
  // conversion hint is briefly held in session storage, never any URL or text.
  if(surface==="app"){
    try{
      const when=Number(sessionStorage.getItem(ctaKey));sessionStorage.removeItem(ctaKey);
      if(eligible()&&when>0&&Date.now()-when<10000)enqueue("lp_start","lp");
    }catch{}
  }
}
function enqueue(name:AnalyticsEvent,s:Surface){
  if(!eligible())return;
  if(!frame)return;
  if(ready)deliver(name,s);
  else if(queue.length<32)queue.push({name,surface:s,until:Date.now()+10000});
}
export function trackAnalytics(name:AnalyticsEvent){
  try{if(!analyticsProduction()||!events.has(name)||!eligible()||!surface)return;enqueue(name,surface);}catch{}
}
export function analyticsTab(index:number){
  const tabs=["tab_products","tab_labels","tab_register","tab_sales","tab_settings"] as const;
  const next=tabs[index];if(!next||next===lastTab)return;
  lastTab=next;if(surface==="app")trackAnalytics(next);
}
export function analyticsStart(){
  if(!eligible()||surface!=="lp")return;
  try{sessionStorage.setItem(ctaKey,String(Date.now()));}
  catch{trackAnalytics("lp_start");}
}
