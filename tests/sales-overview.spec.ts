import { test, expect, type Page } from "@playwright/test";
import {skipOptionalCashOpening} from "./support/cash-opening";
test.beforeEach(async({page,context})=>{await skipOptionalCashOpening(page);context.on("page",p=>void skipOptionalCashOpening(p));});

const button=(page:Page,name:string)=>page.getByRole("button",{name,exact:true});
async function seed(page:Page) {
  await page.addInitScript(()=>Object.defineProperty(navigator,"standalone",{value:true}));
  await page.clock.setFixedTime(new Date("2026-12-28T15:15:00Z")); // 29日00:15 JST, but UTC browser sees 28日
  await page.goto("/");
  await expect(button(page,"商品一覧から追加")).toBeEnabled({timeout:20000});
  await page.evaluate(()=>new Promise<void>((resolve,reject)=>{
    const open=indexedDB.open("neglegere-pos"); open.onerror=()=>reject(open.error);
    open.onsuccess=()=>{
      const db=open.result,tx=db.transaction(["sales","saleItems","reportTotals","reportLedger"],"readwrite");
      // Synthetic native writes bypass application projection hooks.
      tx.objectStore("reportTotals").clear();tx.objectStore("reportLedger").clear();
      tx.oncomplete=()=>{db.close();resolve()}; tx.onabort=()=>reject(tx.error);
      for(const [id,date,total,voided] of [
        ["today","2026-12-28T15:00:00Z",600,false],
        ["yesterday","2026-12-28T14:59:59Z",400,false],
        ["old","2026-12-01T12:00:00Z",800,false],
        ["void","2026-12-28T15:00:00Z",1000,true],
      ] as const){
        const createdAt=Date.parse(date);
        tx.objectStore("sales").add({id,createdAt,updatedAt:createdAt,total,paid:total,discount:0,method:"現金",void:voided,
          ...(id==="old"?{refunds:[{id:"r",createdAt:Date.parse("2026-12-28T15:10:00Z"),returnDate:"2026-12-27",restock:false,lines:[{itemId:id+"-line",quantity:1,net:400}]}]}:{})});
        tx.objectStore("saleItems").add({id:id+"-line",saleId:id,productId:"P0000000000000001",name:"架空の商品",price:total/2,quantity:2,net:total,taxRate:0,tracked:false,createdAt,updatedAt:createdAt});
      }
    };
  }));
}
test.use({timezoneId:"UTC"});
test("SE相当の売上サマリーは日本時間・実売上・返品を表示し、詳細と帳票を維持する",async({page},testInfo)=>{
  test.setTimeout(90000);
  await page.setViewportSize({width:375,height:667});
  await seed(page);
  await button(page,"売上").click();
  const overview=page.locator(".sales-overview");
  await expect(overview.locator(".total")).toHaveText("¥600");
  await expect(overview).toContainText("1 件");
  await expect(page.locator(".sales-chart-column")).toHaveCount(7);
  await expect(page.locator(".sales-chart-column[data-today]")).toHaveCount(1);
  await expect(page.locator(".sales-day-row")).toHaveCount(3);
  await expect(page.locator(".sales-day-row")).toHaveText(["2026-12-29（今日）2 点¥600","2026-12-282 点¥400","2026-12-27-1 点¥-400"]);
  for (const width of [320,375,390,1280]){
    await page.setViewportSize({width,height:667});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  await page.setViewportSize({width:390,height:844});
  await page.screenshot({path:testInfo.outputPath("sales-overview-light-390.png")});
  await page.setViewportSize({width:375,height:667});
  await page.screenshot({path:testInfo.outputPath("sales-overview-light.png")});
  await page.evaluate(()=>{localStorage.setItem("pos.theme","dark");window.dispatchEvent(new Event("pageshow"));});
  await expect(page.locator("html")).toHaveAttribute("data-theme","dark");
  await page.screenshot({path:testInfo.outputPath("sales-overview-dark.png")});
  await button(page,"売上の詳細を見る").click();
  const modes=page.getByLabel("集計方法");
  await expect(modes.locator("option")).toHaveCount(5);
  for(const mode of ["月別","商品別","支払い別","税率別","日別"])await modes.selectOption(mode);
  await expect(page.getByRole("heading",{name:"売上履歴",exact:true})).toBeVisible();
  await expect(page.getByRole("heading",{name:"帳票出力"})).toBeVisible();
  await expect(page.getByRole("heading",{name:"税率別売上（取消を除く全期間）"})).toBeVisible();
  await button(page,"戻る").click();
  await expect(overview).toBeVisible();
  await page.clock.setFixedTime(new Date("2026-12-29T15:00:00Z"));
  await page.evaluate(()=>window.dispatchEvent(new Event("focus")));
  await expect(page.locator(".sales-day-row").first()).toContainText("2026-12-30（今日）");
  await expect(overview.locator(".total")).toHaveText("¥0");
  await page.evaluate(()=>{
    const id="71f7fa7d-acf1-49d9-9df6-c11ce54ba680";
    localStorage.setItem("neglegere-pos:shop:"+id,JSON.stringify({id,name:"別の架空店舗"}));
    localStorage.setItem("neglegere-pos:active",id);
  });
  await page.reload();
  await button(page,"売上").click();
  await expect(page.locator(".shop-select")).toContainText("別の架空店舗");
  await expect(overview.locator(".total")).toHaveText("¥0");
  await expect(page.locator(".sales-day-row").last()).toContainText("¥0");
});

test("未登録決済QRの既存LP見本は保存されず、登録・削除・お客様画面に流用されない",async({page},testInfo)=>{
  test.setTimeout(90000);
  await page.setViewportSize({width:375,height:667});
  await page.addInitScript(()=>Object.defineProperty(navigator,"standalone",{value:true}));
  await page.goto("/");
  await button(page,"設定").click();
  await button(page,"決済方法").click();
  const placeholder=page.locator(".payment-qr-placeholder");
  const sample=placeholder.locator("img");
  await expect(sample).toHaveAttribute("src","/lp/qr-payment-sample.webp");
  await expect(sample).toHaveCSS("opacity","0.35");
  await expect(placeholder).toContainText("PayPay");
  await expect(button(page,"決済方法を保存")).toBeDisabled();
  const rows=()=>page.evaluate(()=>new Promise<unknown[]>((resolve,reject)=>{
    const open=indexedDB.open("neglegere-pos");open.onerror=()=>reject(open.error);
    open.onsuccess=()=>{const request=open.result.transaction("paymentQrs","readonly").objectStore("paymentQrs").getAll();request.onsuccess=()=>{open.result.close();resolve(request.result)};request.onerror=()=>reject(request.error)};
  }));
  expect(await rows()).toHaveLength(0);
  await page.setViewportSize({width:390,height:844});
  await placeholder.scrollIntoViewIfNeeded();
  await page.screenshot({path:testInfo.outputPath("payment-placeholder-light-390.png")});
  await page.setViewportSize({width:375,height:667});
  await placeholder.scrollIntoViewIfNeeded();
  await page.screenshot({path:testInfo.outputPath("payment-placeholder-light.png")});
  await page.evaluate(()=>{localStorage.setItem("pos.theme","dark");window.dispatchEvent(new Event("pageshow"));});
  await expect(page.locator("html")).toHaveAttribute("data-theme","dark");
  await page.screenshot({path:testInfo.outputPath("payment-placeholder-dark.png")});
  const png=await page.evaluate(()=>{const c=document.createElement("canvas");c.width=c.height=24;const ctx=c.getContext("2d")!;ctx.fillStyle="red";ctx.fillRect(0,0,24,24);return c.toDataURL("image/png").split(",")[1]});
  await page.getByLabel("QRコード画像").setInputFiles({name:"fixture.png",mimeType:"image/png",buffer:Buffer.from(png,"base64")});
  await expect(placeholder).toHaveCount(0);
  await expect(page.locator(".payment-qr img")).toHaveAttribute("src",/^data:image\//);
  await button(page,"決済方法を保存").click();
  await expect(page.getByText("決済方法を保存しました")).toBeVisible();
  expect(JSON.stringify(await rows())).not.toContain("qr-payment-sample");
  expect(await rows()).toHaveLength(1);
  await button(page,"画像を外す").click();
  await expect(placeholder).toBeVisible();
  await button(page,"決済方法を保存").click();
  await expect.poll(async()=>(await rows()).length).toBe(0);
  await page.reload();
  await button(page,"設定").click();
  await button(page,"決済方法").click();
  await expect(placeholder).toBeVisible();
  await expect(button(page,"決済方法を保存")).toBeDisabled();
  await button(page,"戻る").click();
  await button(page,"商品").click();
  await button(page,"商品を登録").click();
  await page.getByLabel("商品名",{exact:true}).fill("架空商品");
  await page.getByLabel("価格（円）").fill("100");
  await button(page,"保存する").click();
  await button(page,"レジ").click();
  await page.getByRole("group",{name:"売れ筋商品"}).getByRole("button").first().click();
  await button(page,"会計へ進む").click();
  await expect(page.getByLabel("支払い方法").locator("option[value='QR決済']")).toHaveCount(0);
  await expect(page.getByLabel("支払い方法").locator("option[value='PayPay']")).toHaveCount(0);
  await page.getByLabel("支払い方法").selectOption("クレジットカード");
  await button(page,"お客さま向けに反転").click();
  const customer=page.getByRole("dialog",{name:"お客さま向け会計表示"});
  await expect(customer).toBeVisible();
  await expect(customer.locator("img[src*='qr-payment-sample']")).toHaveCount(0);
});

test("共有のレジのみは売上詳細も決済QR設定も開けない",async({page})=>{
 test.setTimeout(90000);
 const store={id:crypto.randomUUID(),name:"架空権限検証店舗",role:"cashier"};
 let writes=0;
 await page.addInitScript(id=>{localStorage.setItem("pos.remote",id);localStorage.setItem("pos.session","a".repeat(64))},store.id);
 await page.route("https://neglegere.com/api/pos",async route=>{
  if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers:{"access-control-allow-origin":"*","access-control-allow-headers":"authorization, content-type","access-control-allow-methods":"POST, OPTIONS"}});
  const{action,store:target}=route.request().postDataJSON();
  expect(target).toBe(store.id);
  let json:unknown={};
  if(action==="account")json={owner:false,stores:[store],members:[],invitations:[]};
  else if(action==="read")json={role:"cashier",version:1,data:{products:[{id:"P0000000000000001",productNumber:10001,name:"合成商品",price:100,stock:null,taxRate:0,category:"",createdAt:1,updatedAt:1}],sales:[],saleItems:[],categories:[],productImages:[],paymentQrs:[]}};
  else writes++;
  await route.fulfill({json,headers:{"access-control-allow-origin":"*"}});
 });
 await page.goto("/");
 await expect(page.locator(".shop-select")).toContainText(store.name,{timeout:20000});
 await expect(button(page,"売上")).toBeDisabled();
 await button(page,"設定").click();
 await expect(button(page,"決済方法")).toHaveCount(0);
 await expect(page.locator(".payment-qr-placeholder")).toHaveCount(0);
 expect(writes).toBe(0);
});

test("共有管理者の合成売上画面の実例：集計・レジ締めを維持する",async({browser},testInfo)=>{
 test.setTimeout(90000);
 const store={id:crypto.randomUUID(),name:"こもれび菓子店",role:"owner"};
 const context=await browser.newContext({viewport:{width:390,height:844},deviceScaleFactor:2,isMobile:true,hasTouch:true,timezoneId:"Asia/Tokyo"});
 const page=await context.newPage();
 await page.clock.setFixedTime(new Date("2026-12-29T07:00:00Z"));
 const totals=[1150,2560,1750,5800,3800,2560,6520];
 const sales=totals.flatMap((total,i)=>{
  const createdAt=Date.parse("2026-12-"+String(23+i)+"T10:00:00+09:00");
  return (i===6?[3000,3520]:[total]).map((amount,n)=>({id:"demo"+i+"-"+n,createdAt:createdAt+n*1000,updatedAt:createdAt+n*1000,total:amount,paid:amount,discount:0,method:"現金",void:false}));
 });
 const items=sales.map(s=>({id:s.id+"-line",saleId:s.id,productId:"P0000000000000001",name:"サンプル焼き菓子",price:s.total,quantity:1,net:s.total,taxRate:8,tracked:false,createdAt:s.createdAt,updatedAt:s.updatedAt}));
 let writes=0;
 await page.addInitScript(id=>{localStorage.setItem("pos.remote",id);localStorage.setItem("pos.session","a".repeat(64));localStorage.setItem("pos.theme","light");Object.defineProperty(navigator,"standalone",{value:true})},store.id);
 await page.route("**/*",route=>{
  const host=new URL(route.request().url()).hostname;
  if(host==="127.0.0.1"||host==="localhost")return route.continue();
  if(route.request().url()!=="https://neglegere.com/api/pos")return route.abort();
  if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers:{"access-control-allow-origin":"*","access-control-allow-headers":"authorization, content-type","access-control-allow-methods":"POST, OPTIONS"}});
  const{action,store:target}=route.request().postDataJSON();expect(target).toBe(store.id);
  let json:unknown={};
  if(action==="account")json={owner:true,stores:[store],members:[],invitations:[],cashClosing:true};
  else if(action==="read")json={role:"owner",version:1,data:{products:[],sales,saleItems:items,categories:[],productImages:[],paymentQrs:[],cashSessions:[]}};
  else writes++;
  return route.fulfill({json,headers:{"access-control-allow-origin":"*"}});
 });
 try{
  await page.goto(process.env.POS_URL||"http://localhost:3000");
  await expect(page.locator(".shop-select")).toContainText(store.name,{timeout:20000});
  await button(page,"売上").click();
  await expect(page.locator(".sales-overview .total")).toHaveText("¥6,520");
  await expect(page.locator(".sales-overview")).toContainText("2 件");
  await expect(page.locator(".sales-overview").getByRole("button",{name:/レジ締め/})).toBeVisible();
  await page.locator("nav").evaluate(async nav=>{await Promise.all(nav.getAnimations({subtree:true}).filter(a=>a.effect?.getTiming().iterations!==Infinity).map(a=>a.finished.catch(()=>undefined)));});
  await page.screenshot({animations:"disabled",path:testInfo.outputPath("sales-team-390.png")});
  await page.locator(".sales-overview").screenshot({animations:"disabled",path:testInfo.outputPath("sales-manual-card.png")});
  await page.setViewportSize({width:375,height:667});
  await page.evaluate(()=>window.scrollTo(0,0));
  await page.screenshot({animations:"disabled",path:testInfo.outputPath("sales-team-375.png")});
  await button(page,"売上の詳細を見る").click();
  await expect(page.getByLabel("集計方法")).toBeVisible();
  expect(writes).toBe(0);
 }finally{await context.close();}
});
