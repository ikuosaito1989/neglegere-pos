import {test,expect,type BrowserContext,type Page} from "@playwright/test";
import {buildSync} from "esbuild";
const origin="https://pos.neglegere.com";
const bundle=buildSync({entryPoints:["lib/analytics.ts"],bundle:true,write:false,format:"iife",globalName:"testAnalytics",platform:"browser"}).outputFiles[0].text;
const fixture=`<!doctype html><meta charset="utf-8"><title></title><input value="SECRET_PRODUCT_NAME"><script>${bundle}
localStorage.setItem("test.secret","SECRET_STORE_ID");
document.title=location.pathname==="/lp"?"無料POSレジなら neglegere ぽす｜スマホで会計・値札作成・売上管理":"neglegere ぽす | スマホレジ";
void testAnalytics.analyticsSurface(location.pathname);
</script>`;
async function mock(context:BrowserContext,allowed=true){
 const requests:string[]=[];
 await context.route("**/*",async route=>{
   const url=route.request().url();requests.push(url);
   if(url===origin+"/api/analytics-region")return route.fulfill({json:{allowed}});
   if(url.startsWith("https://www.googletagmanager.com/gtag/js"))return route.fulfill({contentType:"text/javascript",body:"window.mockTagLoaded=true"});
   if(url.startsWith(origin)||url.startsWith("https://preview.example"))return route.fulfill({contentType:"text/html",body:fixture});
   return route.abort();
 });
 return requests;
}
async function records(page:Page){return await page.evaluate(()=>Array.from((window as unknown as {dataLayer?:IArguments[]}).dataLayer??[]).map(x=>Array.from(x)));}
test("Japanese PV only, fixed fields, no special interaction/duplicate events",async({page,context})=>{
 const requests=await mock(context);
 await page.goto(origin+"/lp");
 await expect.poll(()=>requests.filter(s=>s.includes("googletagmanager")).length).toBe(1);
 const rows=await records(page);
 expect(JSON.stringify(rows)).not.toContain("SECRET");
 expect(rows[0]).toEqual(["consent","default",{ad_storage:"denied",ad_user_data:"denied",ad_personalization:"denied",analytics_storage:"granted"}]);
 expect(rows.find(r=>r[0]==="config")?.[2]).toMatchObject({send_page_view:true,allow_google_signals:false,allow_ad_personalization_signals:false,page_referrer:"",page_location:origin+"/lp"});
 expect(rows.filter(r=>r[0]==="event")).toHaveLength(0);
 await page.evaluate(()=>{const api=(window as unknown as {testAnalytics:{analyticsSurface(p:string):Promise<void>}}).testAnalytics;void api.analyticsSurface("/lp");history.pushState({},"","/");void api.analyticsSurface("/");});
 await expect.poll(()=>page.evaluate(()=>Boolean((window as unknown as Record<string,unknown>)["ga-disable-G-H2R27FMRFM"]))).toBe(true);
 expect((await records(page)).filter(r=>r[0]==="config")).toHaveLength(1);
 expect(requests.filter(s=>s.includes("googletagmanager"))).toHaveLength(1);
});
test("non-JP and raw invite/search URLs, preview, legacy refusal do not load tag",async({page,context})=>{
 const requests=await mock(context,false);
 await page.goto(origin+"/lp");await expect.poll(()=>requests.includes(origin+"/api/analytics-region")).toBe(true);
 await page.waitForTimeout(100);expect(requests.some(r=>r.includes("googletagmanager"))).toBe(false);
 const n=requests.length;
 for(const url of [origin+"/?token=SECRET",origin+"/#SECRET",origin+"/invite",origin+"/analytics-opt-out","https://preview.example/"]){await page.goto(url);await page.waitForTimeout(100);}
 expect(requests.slice(n).some(r=>r.includes("googletagmanager")||r.endsWith("analytics-region"))).toBe(false);
 await page.goto(origin+"/analytics-opt-out");
 await page.evaluate(()=>localStorage.setItem("pos.analytics.choice.v1","deny"));
 await page.goto(origin+"/lp");await page.waitForTimeout(100);
 expect(requests.filter(r=>r.endsWith("analytics-region"))).toHaveLength(1);
});
test("previous refusal honored even Japanese; opt-out stops other tabs, removes host GA cookies",async({context,page})=>{
 const requests=await mock(context);
 await page.goto(origin+"/analytics-opt-out");await page.evaluate(()=>{localStorage.setItem("pos.analytics.choice.v1","deny")});
 await page.goto(origin+"/");await page.waitForTimeout(100);
 expect(requests.some(r=>r.includes("googletagmanager"))).toBe(false);
 await page.evaluate(()=>localStorage.removeItem("pos.analytics.choice.v1"));await page.reload();
 await expect.poll(()=>requests.some(r=>r.includes("googletagmanager"))).toBe(true);
 const other=await context.newPage();await other.goto(origin+"/analytics-opt-out");
 await other.evaluate(()=>{document.cookie="_ga=123; Path=/; Secure";(window as unknown as {testAnalytics:{disableAnalytics():boolean}}).testAnalytics.disableAnalytics();});
 await expect.poll(()=>page.evaluate(()=>Boolean((window as unknown as Record<string,unknown>)["ga-disable-G-H2R27FMRFM"]))).toBe(true);
 expect(await other.evaluate(()=>document.cookie)).not.toContain("_ga=");
 await page.reload();await page.waitForTimeout(100);
 expect(requests.filter(r=>r.includes("googletagmanager"))).toHaveLength(1);
});

test("LP and app settings contain no custom analytics permission screen",async({page,context})=>{
  // Local or preview test build only; never contact Google or production business endpoints.
  await context.route("https://www.googletagmanager.com/**",r=>r.abort());
  await context.route("https://**.google-analytics.com/**",r=>r.abort());
  await page.goto("/lp");
  await expect(page.getByRole("region",{name:"利用状況の計測"})).toHaveCount(0);
  await page.goto("/");
  await page.getByRole("button",{name:"設定",exact:true}).click();
  await expect(page.getByRole("main",{name:"設定"})).toBeVisible();
  await expect(page.getByText("利用状況の計測（任意）",{exact:true})).toHaveCount(0);
  await page.goto("/analytics-opt-out");
  await page.getByRole("button",{name:"アクセス解析を停止する",exact:true}).click();
  await expect(page.getByRole("status")).toHaveText("アクセス解析を停止しました。");
  expect(await page.evaluate(()=>localStorage.getItem("pos.analytics.choice.v1"))).toBe("deny");
});
