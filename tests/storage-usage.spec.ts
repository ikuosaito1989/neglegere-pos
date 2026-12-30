import { expect, test, type Page } from "@playwright/test";
test.use({serviceWorkers:"block"});

async function fixture(page: Page, role: "owner" | "staff" | "cashier" = "owner", supported = true, mismatch = false, local = false, empty = false, helpSupported = true) {
  const stores = [{id: crypto.randomUUID(),name:"共有本店",role},{id:crypto.randomUUID(),name:"共有支店",role}];
  const calls: string[] = [];
  const helpCalls: string[] = [];
  const firstStaff = crypto.randomUUID(), secondStaff = crypto.randomUUID();
  const members = empty ? [] : [
    {staff:firstStaff,store:stores[0].id,role:"staff",name:"一人目"},
    {staff:firstStaff,store:stores[1].id,role:"cashier",name:"一人目"},
    {staff:secondStaff,store:stores[1].id,role:"cashier",name:"二人目"},
    {staff:crypto.randomUUID(),store:crypto.randomUUID(),role:"staff",name:"別店舗"},
  ];
  let usage: unknown = {staffCount:empty?0:2,used:empty?4:23,limit:empty?10:310,remaining:empty?6:287};
  const setUsage=(value:unknown)=>{usage=value;};
  let storage={databaseBytes:empty?20000:800000,databaseAtLeast:false,imageBytes:100000000,imageAtLeast:true};
  const setStorage=(value:Partial<typeof storage>)=>{storage={...storage,...value};};
  await page.addInitScript(({id,local})=>{
    Object.defineProperty(navigator,"standalone",{value:true});
    // Mock API requests must never escape through a service worker in WebKit.
    // The app\u2019s real offline precache is covered by its separate E2E suite.
    Object.defineProperty(navigator,"serviceWorker",{value:undefined});
    localStorage.setItem("pos.session","a".repeat(64));
    if (!localStorage.getItem("pos.remote")) localStorage.setItem("pos.remote",local ? "" : id);
  },{id:stores[0].id,local});
  const cors={"access-control-allow-origin":"*","access-control-allow-headers":"Content-Type, Authorization","access-control-allow-methods":"POST, OPTIONS","access-control-max-age":"600"};
  await page.context().route("https://neglegere.com/api/pos",async route=>{
    if(route.request().method()==="OPTIONS") { await route.fulfill({status:204,headers:cors}); return; }
    const {action,store}=route.request().postDataJSON();
    let json:unknown;
    if(action==="account")json={owner:role==="owner",stores:empty?[]:stores,members:role==="owner"?members:[],invitations:[{id:"pending",targets:"{}",expires:Date.now()+1000,revoked:0,consumed:0}],storageUsage:true,accountStorageUsage:supported,accountHelpUsage:helpSupported};
    else if(action==="read")json={role,version:1,data:{products:[],productImages:[],categories:[],sales:[],saleItems:[],paymentQrs:[]}};
    else if(action==="accountStorageUsage"){
      calls.push(store === undefined ? "account" : store);
      json={stores:empty?[]:mismatch?[stores[0].id]:stores.map(s=>s.id).sort(),...storage,measuredAt:"2026-12-26T00:00:00.000Z"};
    } else if(action==="accountHelpUsage"){
      helpCalls.push(store === undefined ? "account" : store);
      expect(route.request().headers()["authorization"]).toBe("Bearer "+"a".repeat(64));
      json={usage};
    } else throw Error(action);
    await route.fulfill({json,headers:cors});
  });
  return {stores,calls,helpCalls,setUsage,setStorage};
}
test("共有店舗管理者の目安バーは設定画面だけに表示し、アカウント全体を取得",async ({page},info)=>{
  const {calls,helpCalls,setUsage}=await fixture(page);
  await page.goto("/");
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  const card=page.locator(".shared-storage-usage");
  await expect(page.locator(".shop-select")).toContainText("共有本店");
  await expect(card).toHaveCount(0);
  expect(calls).toEqual([]);
  await button("設定").click();
  const dataGroup = page.getByRole("group", {name:"データ管理",exact:true});
  await expect(dataGroup.getByRole("button",{name:"ご利用状況",exact:true})).toBeVisible();
  await expect(page.getByRole("group",{name:"店舗・アカウント",exact:true}).getByRole("button",{name:"スタッフ・招待"})).toBeVisible();
  await expect(card).toHaveCount(0);
  expect(calls).toEqual([]);
  await button("ご利用状況").click();
  await expect(card).toBeVisible();
  const db=card.getByRole("progressbar",{name:"店舗データの使用状況"});
  const images=card.getByRole("progressbar",{name:"画像データの使用状況"});
  await expect(db).toHaveAttribute("aria-valuenow","80");
  await expect(images).toHaveAttribute("aria-valuenow","100");
  await expect(db).toHaveAttribute("aria-valuetext","使用率 80%、使用量が目安に近づいています");
  await expect(images).toHaveAttribute("aria-valuetext","使用率 100%以上、使用量が目安に達しています");
  await expect(card.getByRole("heading",{name:"ご利用状況"})).toBeVisible();
  const stores = card.getByRole("progressbar",{name:"共有店舗の使用状況"});
  const staff = card.getByRole("progressbar",{name:"共有スタッフの使用状況"});
  await expect(card.getByRole("progressbar")).toHaveCount(5);
  await expect(stores).toHaveAttribute("aria-valuenow","100");
  await expect(staff).toHaveAttribute("aria-valuenow","100");
  await expect(stores.locator("xpath=..").locator(".storage-usage-count")).toHaveText("使用率 200%");
  await expect(staff.locator("xpath=..").locator(".storage-usage-count")).toHaveText("使用率 100%");
  await expect(db.locator("xpath=..").locator(".storage-usage-count")).toHaveText("使用率 80%");
  await expect(images.locator("xpath=..").locator(".storage-usage-count")).toHaveText("使用率 100%以上");
  const ai=card.getByRole("progressbar",{name:"AIチャット（本日）の使用状況"});
  await expect(ai).toHaveAttribute("aria-valuenow","7.4");
  await expect(ai.locator("xpath=..")).not.toHaveAttribute("data-warning","");
  await expect(ai.locator("xpath=..").locator(".storage-usage-count")).toHaveText("使用率 7.4%");
  await expect(card.getByText("現在使えるAIの回数：310問／日（残り287問）",{exact:true})).toBeVisible();
  expect(helpCalls).toEqual(["account"]);
  await page.setViewportSize({width:375,height:667});
  await card.screenshot({path:info.outputPath("account-usage-375.png"),animations:"disabled"});
  setUsage({staffCount:2,used:31,limit:30,remaining:0});
  await page.evaluate(()=>window.dispatchEvent(new Event("pos:help-usage-changed")));
  await expect(ai.locator("xpath=..").locator(".storage-usage-count")).toHaveText("使用率 103.3%");
  await expect(card.getByText("現在使えるAIの回数：30問／日（残り0問）",{exact:true})).toBeVisible();
  await expect(ai).toHaveAttribute("aria-valuenow","100");
  await expect(ai.locator("xpath=..").getByText("使える質問回数に達しています")).toBeVisible();
  expect(helpCalls).toEqual(["account","account"]);
  await expect(db.locator(".storage-usage-fill")).toHaveCSS("background-color","rgb(169, 64, 49)");
  await expect(images).toHaveCSS("height","16px");
  for(const width of [320,375,390]){
    await page.setViewportSize({width,height:667});
    await card.scrollIntoViewIfNeeded();
    for(const bar of await card.getByRole("progressbar").all()){
      const a=await bar.boundingBox();
      expect(a&&a.width>=200&&a.x>=0&&a.x+a.width<=width).toBeTruthy();
    }
  }
  await page.emulateMedia({colorScheme:"dark"});
  await expect(db.locator(".storage-usage-fill")).toHaveCSS("background-color","rgb(244, 211, 148)");
  await button("レジ").click();await button("設定").click();await button("ご利用状況").click();
  await expect(db).toHaveAttribute("aria-valuenow","80");
  expect(calls).toEqual(["account"]);
  await page.locator(".shop-select").click();
  await Promise.all([page.waitForNavigation(), button("共有支店 ・ 管理者").click()]);
  await expect(page.locator(".shop-select")).toContainText("共有支店",{timeout:30000});
  await button("設定").click();
  await button("ご利用状況").click();
  await expect(db).toHaveAttribute("aria-valuenow","80");
  await expect(images).toHaveAttribute("aria-valuenow","100");
  await expect(db).toHaveAttribute("aria-valuetext","使用率 80%、使用量が目安に近づいています");
  expect(calls).toEqual(["account","account"]);
  await expect(db.locator(".storage-usage-fill")).toHaveCSS("background-color","rgb(244, 211, 148)");
  await page.context().setOffline(true);
  // This fixture deliberately has no authorized offline grant. The shared
  // scope must fail closed instead of leaving the previous usage numbers
  // visible; the separate unknown-data tests cover the five em-dash rows.
  // The 5s no-progress recovery timer and the assertion must not expire
  // at the same instant on a busy CI runner. First verify the old data is
  // hidden, then allow the connection watchdog to report the recovery UI.
  await expect(card).toHaveCount(0);
  await expect(page.getByRole("alert").filter({hasText:"共有店舗に接続できませんでした"})).toBeVisible({timeout:15000});
  await expect(card.locator(".storage-usage-fill")).toHaveCount(0);
  expect(calls).toEqual(["account","account"]);
});
test("旧API、異なる所有店舗集合の応答、通信断では使用量を推測しない",async ({browser,baseURL})=>{
  for(const [supported,mismatch] of [[false,false],[true,true]]){
    const page=await browser.newPage({baseURL,serviceWorkers:"block",viewport:{width:390,height:844}});
    try{
      const {calls,helpCalls}=await fixture(page,"owner",supported,mismatch,false,false,false);
      await page.goto("/");
      await expect(page.locator(".shop-select")).toContainText("共有本店");
      await page.getByRole("button",{name:"設定",exact:true}).click();
      await page.getByRole("button",{name:"ご利用状況",exact:true}).click();
      const card=page.locator(".shared-storage-usage");
      await expect(card.getByText("現在確認できません")).toHaveCount(3);
      expect(helpCalls).toHaveLength(0);
      await expect(card.locator(".storage-usage-fill")).toHaveCount(2);
      expect(calls.length).toBe(supported?1:0);
    }finally{await page.close();}
  }
});
test("スタッフ・レジのみ・端末内店舗に管理者向け使用量を表示しない",async ({browser,baseURL})=>{
  for(const role of ["staff","cashier"] as const){
    const page=await browser.newPage({baseURL,serviceWorkers:"block",viewport:{width:390,height:844}});
    try{
      const {calls,helpCalls}=await fixture(page,role);
      await page.goto("/");
      await page.getByRole("button",{name:"設定",exact:true}).click();
      await expect(page.locator(".shared-storage-usage")).toHaveCount(0);
      await expect(page.getByRole("group",{name:"レジ・決済",exact:true})).toHaveCount(0);
      await expect(page.getByRole("group",{name:"端末・画面",exact:true}).getByRole("button",{name:"画面テーマ",exact:true})).toBeVisible();
      await expect(page.getByRole("group",{name:"データ管理",exact:true})).toHaveCount(0);
      expect(calls).toEqual([]);
      expect(helpCalls).toEqual([]);
    }finally{await page.close();}
  }
  const page=await browser.newPage({baseURL,serviceWorkers:"block"});
  try{
    await page.goto("/");
    await page.getByRole("button",{name:"設定",exact:true}).click();
    await expect(page.locator(".shared-storage-usage")).toHaveCount(0);
  }finally{await page.close();}
});

test("ログイン中の所有者は端末内店舗でも全共有店舗の合計を確認でき、所有店舗のない管理者もAI枠を確認できる",async ({browser,baseURL})=>{
  for(const empty of [false,true]){
    const page=await browser.newPage({baseURL,serviceWorkers:"block",viewport:{width:390,height:844}});
    try{
      const {calls,helpCalls}=await fixture(page,"owner",true,false,true,empty);
      await page.goto("/");
      await page.getByRole("button",{name:"設定",exact:true}).click();
      await page.getByRole("button",{name:"ご利用状況",exact:true}).click();
      const card=page.locator(".shared-storage-usage");
      if(empty){
        await expect(card).toBeVisible();
        await expect(card.getByRole("progressbar",{name:"共有店舗の使用状況"}).locator("xpath=..").locator(".storage-usage-count")).toHaveText("使用率 0%");
        await expect(card.getByRole("progressbar",{name:"共有スタッフの使用状況"}).locator("xpath=..").locator(".storage-usage-count")).toHaveText("使用率 0%");
        await expect(card.getByRole("progressbar",{name:"共有店舗の使用状況"})).toHaveAttribute("aria-valuenow","0");
        await expect(card.getByRole("progressbar",{name:"共有スタッフの使用状況"})).toHaveAttribute("aria-valuenow","0");
        await expect(card.locator(".storage-usage-actual-limit")).toHaveCount(0);
        await expect(card.getByRole("progressbar",{name:"店舗データの使用状況"})).toHaveAttribute("aria-valuenow","2");
        await expect(card.getByRole("progressbar",{name:"AIチャット（本日）の使用状況"}).locator("xpath=..").locator(".storage-usage-count")).toHaveText("使用率 40%");
        expect(calls).toEqual(["account"]);
        expect(helpCalls).toEqual(["account"]);
      }else{
        await expect(card.getByRole("progressbar",{name:"店舗データの使用状況"})).toHaveAttribute("aria-valuenow","80");
        expect(calls).toEqual(["account"]);
      }
    }finally{await page.close();}
  }
});

test("AI使用量の不正・未取得応答で0問と誤表示しない",async ({page})=>{
  const {setUsage}=await fixture(page);
  setUsage({staffCount:2,used:9,limit:30,remaining:23});
  await page.goto("/");
  await page.getByRole("button",{name:"設定",exact:true}).click();
  await page.getByRole("button",{name:"ご利用状況",exact:true}).click();
  const card=page.locator(".shared-storage-usage");
  const ai=card.getByRole("progressbar",{name:"AIチャット（本日）の使用状況"});
  await expect(ai).toHaveAttribute("data-unknown","");
  await expect(ai.locator("xpath=..").getByText("現在確認できません")).toBeVisible();
  await expect(ai.locator("xpath=..").locator(".storage-usage-count")).toHaveText("使用率 —");
});

test("使用率の正確な0・ごく少量・下限・超過・日付変更でも利用上限を変更しない",async({browser,baseURL})=>{
  for(const sample of [
    {databaseBytes:1,databaseAtLeast:false,imageBytes:1,imageAtLeast:true,db:"使用率 0.1%未満",image:"使用率 0.000001%以上"},
    {databaseBytes:0,databaseAtLeast:false,imageBytes:125000000,imageAtLeast:true,db:"使用率 0%",image:"使用率 125%以上"},
  ]){
    const page=await browser.newPage({baseURL,serviceWorkers:"block",viewport:{width:320,height:667}});
    try{
      await page.clock.setFixedTime(new Date("2026-12-29T23:59:57+09:00"));
      const {setUsage,setStorage,helpCalls}=await fixture(page);
      setStorage({databaseBytes:sample.databaseBytes,databaseAtLeast:sample.databaseAtLeast,imageBytes:sample.imageBytes,imageAtLeast:sample.imageAtLeast});
      setUsage({staffCount:2,used:8,limit:10,remaining:2});
      await page.goto("/");
      await expect(page.locator(".shop-select")).toContainText("共有本店");
      await page.getByRole("button",{name:"設定",exact:true}).click();
      await page.getByRole("button",{name:"ご利用状況",exact:true}).click();
      const card=page.locator(".shared-storage-usage");
      const row=(label:string)=>card.getByRole("progressbar",{name:label+"の使用状況"}).locator("xpath=..");
      await expect(row("店舗データ").locator(".storage-usage-count")).toHaveText(sample.db);
      await expect(row("画像データ").locator(".storage-usage-count")).toHaveText(sample.image);
      await expect(row("AIチャット（本日）").locator(".storage-usage-count")).toHaveText("使用率 80%");
      await expect(row("AIチャット（本日）")).toHaveAttribute("data-warning","");
      // Use the current real API's new balance after its JST day boundary.
      setUsage({staffCount:2,used:0,limit:10,remaining:10});
      await page.clock.setFixedTime(new Date("2026-12-30T00:00:01+09:00"));
      await expect(row("AIチャット（本日）").locator(".storage-usage-count")).toHaveText("使用率 0%",{timeout:12000});
      expect(helpCalls.length).toBeGreaterThanOrEqual(2);
      await expect(row("AIチャット（本日）")).not.toHaveAttribute("data-warning","");
      for(const label of await card.locator(".storage-usage-label").all()){
        expect(await label.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
      }
      if(sample.imageBytes>100000000)await expect(row("画像データ").getByRole("progressbar")).toHaveAttribute("aria-valuenow","100");
    }finally{await page.close();}
  }
});
