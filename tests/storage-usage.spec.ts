import { expect, test, type Page } from "@playwright/test";
test.use({serviceWorkers:"block"});

async function fixture(page: Page, role: "owner" | "staff" | "cashier" = "owner", supported = true, mismatch = false, local = false, empty = false) {
  const stores = [{id: crypto.randomUUID(),name:"共有本店",role},{id:crypto.randomUUID(),name:"共有支店",role}];
  const calls: string[] = [];
  await page.addInitScript(({id,local})=>{
    Object.defineProperty(navigator,"standalone",{value:true});
    // Mock API requests must never escape through a service worker in WebKit.
    // The app\u2019s real offline precache is covered by its separate E2E suite.
    Object.defineProperty(navigator,"serviceWorker",{value:undefined});
    localStorage.setItem("pos.session","a".repeat(64));
    if (!localStorage.getItem("pos.remote")) localStorage.setItem("pos.remote",local ? "" : id);
  },{id:stores[0].id,local});
  const cors={"access-control-allow-origin":"http://localhost:3000","access-control-allow-headers":"Content-Type, Authorization","access-control-allow-methods":"POST, OPTIONS","access-control-max-age":"600"};
  await page.route("https://neglegere.com/api/pos",async route=>{
    if(route.request().method()==="OPTIONS") { await route.fulfill({status:204,headers:cors}); return; }
    const {action,store}=route.request().postDataJSON();
    let json:unknown;
    if(action==="account")json={owner:role==="owner",stores:empty?[]:stores,members:[],invitations:[],storageUsage:true,accountStorageUsage:supported};
    else if(action==="read")json={role,version:1,data:{products:[],productImages:[],categories:[],sales:[],saleItems:[],paymentQrs:[]}};
    else if(action==="accountStorageUsage"){
      calls.push(store === undefined ? "account" : store);
      json={stores:mismatch?[stores[0].id]:stores.map(s=>s.id).sort(),databaseBytes:800000,databaseAtLeast:false,imageBytes:100000000,imageAtLeast:true,measuredAt:"2026-12-26T00:00:00.000Z"};
    } else throw Error(action);
    await route.fulfill({json,headers:cors});
  });
  return {stores,calls};
}
test("共有店舗管理者の目安バーは設定画面だけに表示し、アカウント全体を取得",async ({page})=>{
  const {calls}=await fixture(page);
  await page.goto("/");
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  const card=page.locator(".shared-storage-usage");
  await expect(page.locator(".shop-select")).toContainText("共有本店");
  await expect(card).toHaveCount(0);
  expect(calls).toEqual([]);
  await button("設定").click();
  await expect(card).toBeVisible();
  const db=card.getByRole("progressbar",{name:"店舗データの使用状況"});
  const images=card.getByRole("progressbar",{name:"画像データの使用状況"});
  await expect(db).toHaveAttribute("aria-valuenow","80");
  await expect(images).toHaveAttribute("aria-valuenow","100");
  await expect(db).toHaveAttribute("aria-valuetext","使用量が目安に近づいています");
  await expect(images).toHaveAttribute("aria-valuetext","使用量が目安に達しています");
  expect(await card.innerText()).not.toMatch(/%|％|MB|D1|R2|\d/);
  await expect(db.locator(".storage-usage-fill")).toHaveCSS("background-color","rgb(217, 119, 6)");
  await expect(images).toHaveCSS("height","16px");
  for(const width of [320,375,390]){
    await page.setViewportSize({width,height:667});
    await card.scrollIntoViewIfNeeded();
    const [a,b]=await Promise.all([db.boundingBox(),images.boundingBox()]);
    expect(a&&b&&a.width>=200&&b.width>=200&&a.x>=0&&a.x+a.width<=width).toBeTruthy();
  }
  await page.emulateMedia({colorScheme:"dark"});
  await expect(db.locator(".storage-usage-fill")).toHaveCSS("background-color","rgb(246, 172, 81)");
  await button("レジ").click();await button("設定").click();
  await expect(db).toHaveAttribute("aria-valuenow","80");
  expect(calls).toEqual(["account"]);
  await page.locator(".shop-select").click();
  await button("共有支店 ・ 管理者").click();
  await expect(page.locator(".shop-select")).toContainText("共有支店");
  await button("設定").click();
  await expect(db).toHaveAttribute("aria-valuenow","80");
  await expect(images).toHaveAttribute("aria-valuenow","100");
  await expect(db).toHaveAttribute("aria-valuetext","使用量が目安に近づいています");
  expect(calls).toEqual(["account","account"]);
  await expect(db.locator(".storage-usage-fill")).toHaveCSS("background-color","rgb(246, 172, 81)");
  await page.context().setOffline(true);
  await expect(card.locator(".storage-usage-fill")).toHaveCount(0);
  expect(calls).toEqual(["account","account"]);
});
test("旧API、異なる所有店舗集合の応答、通信断では使用量を推測しない",async ({browser,baseURL})=>{
  for(const [supported,mismatch] of [[false,false],[true,true]]){
    const page=await browser.newPage({baseURL,serviceWorkers:"block",viewport:{width:390,height:844}});
    try{
      const {calls}=await fixture(page,"owner",supported,mismatch);
      await page.goto("/");
      await expect(page.locator(".shop-select")).toContainText("共有本店");
      await page.getByRole("button",{name:"設定",exact:true}).click();
      const card=page.locator(".shared-storage-usage");
      await expect(card.getByText("現在確認できません")).toHaveCount(2);
      await expect(card.locator(".storage-usage-fill")).toHaveCount(0);
      expect(calls.length).toBe(supported?1:0);
    }finally{await page.close();}
  }
});
test("スタッフ・レジのみ・端末内店舗に管理者向け使用量を表示しない",async ({browser,baseURL})=>{
  for(const role of ["staff","cashier"] as const){
    const page=await browser.newPage({baseURL,serviceWorkers:"block",viewport:{width:390,height:844}});
    try{
      const {calls}=await fixture(page,role);
      await page.goto("/");
      await page.getByRole("button",{name:"設定",exact:true}).click();
      await expect(page.locator(".shared-storage-usage")).toHaveCount(0);
      expect(calls).toEqual([]);
    }finally{await page.close();}
  }
  const page=await browser.newPage({baseURL,serviceWorkers:"block"});
  try{
    await page.goto("/");
    await page.getByRole("button",{name:"設定",exact:true}).click();
    await expect(page.locator(".shared-storage-usage")).toHaveCount(0);
  }finally{await page.close();}
});

test("ログイン中の所有者は端末内店舗でも全共有店舗の合計を確認でき、所有店舗のないアカウントは非表示",async ({browser,baseURL})=>{
  for(const empty of [false,true]){
    const page=await browser.newPage({baseURL,serviceWorkers:"block",viewport:{width:390,height:844}});
    try{
      const {calls}=await fixture(page,"owner",true,false,true,empty);
      await page.goto("/");
      await page.getByRole("button",{name:"設定",exact:true}).click();
      const card=page.locator(".shared-storage-usage");
      if(empty){
        await expect(card).toHaveCount(0);
        expect(calls).toEqual([]);
      }else{
        await expect(card.getByRole("progressbar",{name:"店舗データの使用状況"})).toHaveAttribute("aria-valuenow","80");
        expect(calls).toEqual(["account"]);
      }
    }finally{await page.close();}
  }
});
