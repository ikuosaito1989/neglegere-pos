import {test,expect, type BrowserContext, type Page} from "@playwright/test";
import {readFileSync} from "node:fs";
import {buildSync} from "esbuild";
import {analyticsEvents} from "../lib/analytics";

const appOrigin="https://pos.neglegere.com";
const frameHtml=readFileSync("public/analytics-frame.html","utf8");
const bundle=buildSync({entryPoints:["lib/analytics.ts"],bundle:true,write:false,format:"iife",globalName:"testAnalytics",platform:"browser"}).outputFiles[0].text;
const fixture=`<!doctype html><title>SECRET_DYNAMIC_TITLE</title><input value="SECRET_PRODUCT_NAME"><script>${bundle}
  localStorage.setItem("test.secret","SECRET_STORE_ID");
  testAnalytics.analyticsSurface(location.pathname);
  testAnalytics.analyticsTab(2);
  window.messages=[];
  window.addEventListener("message",e=>window.messages.push(e.data));
</script>`;
async function mock(context:BrowserContext){
  const requests:string[]=[];
  // Every request is intercepted. No real GA4 sends, including unexpected endpoints.
  await context.route("**/*",async route=>{
    const url=route.request().url();requests.push(url);
    if(url.endsWith("/analytics-frame.html"))return route.fulfill({contentType:"text/html",body:frameHtml});
    if(url.startsWith("https://www.googletagmanager.com/gtag/js")){
      return route.fulfill({contentType:"text/javascript",body:`
        window.isolated={origin:window.origin,referrer:document.referrer,storage:false,parent:false};
        try{localStorage.getItem("test.secret");window.isolated.storage=true}catch{}
        try{parent.document.title;window.isolated.parent=true}catch{}
        fetch("https://pos.neglegere.com/forbidden-analytics-probe").catch(()=>{});
      `});
    }
    if(url.startsWith(appOrigin)||url.startsWith("https://preview.example"))return route.fulfill({contentType:"text/html",body:fixture});
    return route.abort();
  });
  return requests;
}
function frame(page:Page){return page.frames().find(f=>f.url().endsWith("/analytics-frame.html"));}
async function records(page:Page){
  return await frame(page)!.evaluate(()=>Array.from((window as unknown as {dataLayer:IArguments[]}).dataLayer).map(x=>Array.from(x)));
}
async function consent(page:Page,value:"allow"|"deny"){
  await page.evaluate(v=>(window as unknown as {testAnalytics:{setAnalyticsChoice(v:string):void}}).testAnalytics.setAnalyticsChoice(v),value);
}
test("GA4 basic consent, sandbox, fixed events, no secrets, revoke and offline",async({page,context})=>{
  const requests=await mock(context);
  await page.goto(appOrigin+"/?token=SECRET_INVITE#SECRET_QR");
  expect(frame(page)).toBeUndefined();
  await consent(page,"deny");
  expect(requests.some(u=>u.includes("googletagmanager"))).toBe(false);
  await consent(page,"allow");
  await expect.poll(()=>requests.some(u=>u.includes("googletagmanager"))).toBe(true);
  await expect.poll(()=>frame(page)?.evaluate(()=>Boolean((window as unknown as {isolated?:unknown}).isolated))).toBe(true);
  const isolated=await frame(page)!.evaluate(()=>(window as unknown as {isolated:unknown}).isolated);
  expect(isolated).toEqual({origin:"null",referrer:"",storage:false,parent:false});
  expect(requests.some(u=>u.includes("forbidden-analytics-probe"))).toBe(false);
  expect(await page.locator("iframe").getAttribute("sandbox")).toBe("allow-scripts");
  expect(await page.locator("iframe").getAttribute("referrerpolicy")).toBe("no-referrer");
  await page.evaluate(names=>{
    const a=(window as unknown as {testAnalytics:{trackAnalytics(n:string):void;analyticsTab(n:number):void}}).testAnalytics;
    a.analyticsTab(2);a.analyticsTab(0);a.analyticsTab(0);
    for(const n of names)a.trackAnalytics(n);
    a.trackAnalytics("SECRET_RAW_INPUT");
    // Extra arguments are ignored, not serialized.
    (a.trackAnalytics as (...args:unknown[])=>void)("product_search",{text:"SECRET_QUERY"});
    const f=document.querySelector("iframe")!;
    f.contentWindow?.postMessage({kind:"pos-ga-event",name:"product_search",surface:"app",extra:"SECRET_DIRECT"},"*");
  },analyticsEvents.filter(e=>!["tab_register","tab_products"].includes(e)));
  await expect.poll(async()=>JSON.stringify(await records(page))).toContain("ai_offline_used");
  const rows=await records(page), serialized=JSON.stringify(rows);
  expect(serialized).not.toContain("SECRET");
  expect(rows[0]).toEqual(["consent","default",{ad_storage:"denied",ad_user_data:"denied",ad_personalization:"denied",analytics_storage:"denied"}]);
  expect(rows[1]).toEqual(["consent","update",{ad_storage:"denied",ad_user_data:"denied",ad_personalization:"denied",analytics_storage:"granted"}]);
  expect(rows.find(r=>r[0]==="config")?.[2]).toMatchObject({send_page_view:false,allow_google_signals:false,allow_ad_personalization_signals:false,page_referrer:"",page_location:appOrigin+"/"});
  expect(rows.filter(r=>r[0]==="event"&&r[1]==="tab_register")).toHaveLength(1);
  expect(rows.filter(r=>r[0]==="event"&&r[1]==="tab_products")).toHaveLength(1);
  for(const name of analyticsEvents)expect(rows.some(row=>row[0]==="event"&&row[1]===name)).toBe(true);
  for(const row of rows.filter(r=>r[0]==="event")){
    expect([...analyticsEvents,"page_view"]).toContain(row[1]);
    expect(Object.keys(row[2] as object).sort()).toEqual(["page_location","page_referrer","page_title","send_to"]);
    expect((row[2] as {page_referrer:string}).page_referrer).toBe("");
  }
  await context.setOffline(true);
  await expect.poll(()=>frame(page)).toBeUndefined();
  await page.evaluate(()=>(window as unknown as {testAnalytics:{trackAnalytics(n:string):void}}).testAnalytics.trackAnalytics("checkout_saved"));
  await context.setOffline(false);
  await expect.poll(()=>Boolean(frame(page))).toBe(true);
  await expect.poll(async()=>{try{return JSON.stringify(await records(page));}catch{return "";}}).toContain("config");
  expect(JSON.stringify(await records(page))).not.toContain("checkout_saved");
  await consent(page,"deny");
  await expect.poll(()=>frame(page)).toBeUndefined();
  expect(await page.evaluate(()=>localStorage.getItem("pos.analytics.client.v1"))).toBeNull();
  const count=requests.length;
  await page.evaluate(()=>(window as unknown as {testAnalytics:{trackAnalytics(n:string):void}}).testAnalytics.trackAnalytics("checkout_saved"));
  await page.waitForTimeout(100);
  expect(requests).toHaveLength(count);
});
test("preview and a directly opened frame never load Google; cross-tab withdrawal stops",async({page,context})=>{
  const requests=await mock(context);
  await page.goto("https://preview.example/");
  await consent(page,"allow");
  expect(frame(page)).toBeUndefined();
  await page.goto(appOrigin+"/analytics-frame.html");
  expect(requests.some(u=>u.includes("googletagmanager"))).toBe(false);
  await page.goto(appOrigin+"/lp");
  await consent(page,"allow");
  await expect.poll(()=>requests.some(u=>u.includes("googletagmanager"))).toBe(true);
  const other=await context.newPage();
  await other.goto(appOrigin+"/");
  await expect.poll(()=>Boolean(frame(other))).toBe(true);
  await consent(other,"deny");
  await expect.poll(()=>frame(page)).toBeUndefined();
  expect(frame(other)).toBeUndefined();
});
