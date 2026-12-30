import { test, expect, type Page, type Route } from "@playwright/test";

test.use({serviceWorkers:"block"});

const headers = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, content-type",
  "access-control-allow-methods": "POST, OPTIONS",
};
// Do not stall a healthy read long enough to trip the 5-second no-progress
// watchdog. Each timer starts when the route is actually requested.
const gate = (deadline=3500) => {
  let release!: () => void;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let done = false;
  const promise = new Promise<void>(resolve => { release = resolve; });
  const open = () => { done = true; if (timer) clearTimeout(timer); release(); };
  const wait = () => {
    if (!timer && !done) timer = setTimeout(open,deadline);
    return promise;
  };
  return {wait, open};
};
const waitState = (page: Page) => page.getByRole("progressbar", {name:"店舗データの取得進捗"});
const scanner = (page: Page) => page.getByRole("button",{name:"QR・バーコードをスキャン",exact:true});

async function seed(page: Page, id: string) {
  await page.setViewportSize({width:375,height:667});
  await page.addInitScript(store => {
    localStorage.setItem("pos.remote", store);
    localStorage.setItem("pos.session", "e".repeat(64));
    Object.defineProperty(navigator,"standalone",{get:()=>true});
  }, id);
}
const row = (i: number) => ({
  id: "P" + String(i+1).padStart(16,"0"), name: "合成商品" + i, productNumber:i+1,
  price:100, stock:10, taxRate:0, category:"", createdAt:1, updatedAt:1,
});

test("全同期10,221行：商品10,000件以外の行も計上、取得→確認→保存・画像本体は別",async({page,context},testInfo)=>{
  test.setTimeout(180000);
  const store = {id:crypto.randomUUID(),name:"合成進捗テスト店舗",role:"owner"};
  await seed(page,store.id);
  const unknown=gate(), delayedPage=gate(), otherCollections=gate(), validation=gate(), image=gate(12000);
  const products = Array.from({length:10000},(_,i)=>row(i));
  const refs = [{id:products[0].id,createdAt:1,updatedAt:1}];
  const collections:Record<string,object[]> = {
    products, categories:[{id:"category",name:"合成カテゴリ",createdAt:1,updatedAt:1}],
    sales:[{id:"sale",createdAt:1,updatedAt:1,total:100,discount:0,paid:100,method:"現金",void:false}],
    saleItems:Array.from({length:214},(_,i)=>({id:"item"+i,saleId:"sale",productId:products[i].id,name:"合成明細"+i,price:100,quantity:1,net:100,taxRate:0})),
    productImages:refs, paymentQrs:[{id:"qr",name:"合成決済",src:"data:image/jpeg;base64,AA==",createdAt:1,updatedAt:1}],
    cashSessions:[{id:"cash",openedAt:1,openingCash:0,createdAt:1,updatedAt:1}],
    cashMovements:[{id:"move1",sessionId:"cash",createdAt:1,updatedAt:1,amount:1},{id:"move2",sessionId:"cash",createdAt:1,updatedAt:1,amount:2}],
  };
  expect(Object.values(collections).flat().length).toBe(10221);
  const summary={role:store.role,version:1,serverTime:Date.now(),cursor:"v1"};
  let completeCalls=0, imageCalls=0, productCalls=0, deltaCalls=0, imageCompleted=false;
  await context.route("https://neglegere.com/api/pos",async(route:Route)=>{
    if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers});
    const {action,payload,store:selected}=route.request().postDataJSON();
    expect(selected).toBe(store.id);
    let json:unknown;
    if(action==="account")json={owner:true,deltaSync:true,stores:[store],members:[],invitations:[]};
    else if(action==="productImage"){
      imageCalls++;await image.wait();imageCompleted=true;
      json={...refs[0],src:"data:image/jpeg;base64,AA=="};
    }else if(action==="read" && payload.snapshot?.complete){
      completeCalls++;await validation.wait();json={...summary,data:{}};
    }else if(action==="read" && payload.snapshot){
      const {collection,offset}=payload.snapshot;
      expect(collections[collection]).toBeDefined();
      if(collection==="products"){productCalls++;if(offset===0)await delayedPage.wait();}
      else await otherCollections.wait();
      const rows=collections[collection].slice(offset,offset+500);
      json={...summary,data:collection==="productImages"?{}:{[collection]:rows},...(collection==="productImages"?{productImageRefs:rows}:{})};
    }else if(action==="read" && payload.cursor){deltaCalls++;json={...summary,delta:true,data:{},deleted:{},productImageRefs:[]};}
    else if(action==="read"){
      await unknown.wait();
      json={...summary,data:{},snapshotPlan:{token:"plan",pageSize:500,collections:Object.fromEntries(Object.entries(collections).map(([key,rows])=>[key,rows.length]))}};
    }else throw Error("unexpected action "+action);
    await route.fulfill({json,headers});
  });
  try{
    await page.goto("/");
    const progress=waitState(page);
    await expect(progress).toBeVisible();
    await expect(page.getByText("同期対象を確認中…",{exact:true})).toBeVisible();
    await expect(progress).not.toHaveAttribute("aria-valuenow",/.+/);
    unknown.open();
    await expect.poll(()=>productCalls).toBe(4);
    await expect(page.getByText("14.6%",{exact:true})).toBeVisible(); // 1,500 validated rows, fourth request blocked
    await expect(progress).toHaveAttribute("aria-valuenow","14.6");
    delayedPage.open();
    await expect.poll(()=>productCalls,{timeout:60000}).toBe(20);
    await expect(page.getByText("97.8%",{exact:true})).toBeVisible({timeout:60000});
    await expect(progress).toHaveAttribute("aria-valuemax","100");
    if(process.env.PROGRESS_SCREENSHOT)await page.screenshot({path:testInfo.outputPath("shared-sync-97-8.png")});
    await expect(scanner(page)).toBeDisabled();
    otherCollections.open();
    await expect.poll(()=>completeCalls,{timeout:30000}).toBe(1);
    await expect(page.getByText("整合性を確認中…",{exact:true})).toBeVisible();
    await expect(progress).not.toHaveAttribute("aria-valuenow",/.+/);
    await expect(page.getByText("100.0%",{exact:true})).toHaveCount(0);
    // Keep the products transaction open, allowing the saving phase to be observed.
    await page.evaluate(store => new Promise<void>((resolve,reject)=>{
      const request=indexedDB.open("neglegere-pos-remote-"+store);
      request.onerror=()=>reject(request.error);
      request.onsuccess=()=>{
        const db=request.result,tx=db.transaction("products","readwrite");
        const state={release:false};
        window.setTimeout(()=>{state.release=true;},3500);
        Object.defineProperty(window,"releaseSyncSave",{value:()=>{state.release=true;},configurable:true});
        const keep=()=>{if(state.release)return;const r=tx.objectStore("products").get("synthetic-lock");r.onsuccess=keep;};
        tx.oncomplete=()=>db.close();tx.onerror=()=>db.close();keep();resolve();
      };
    }),store.id);
    validation.open();
    await expect(page.getByText("端末に保存中…",{exact:true})).toBeVisible();
    await expect(scanner(page)).toBeDisabled();
    await page.evaluate(()=>{(window as unknown as {releaseSyncSave:()=>void}).releaseSyncSave();});
    await expect(scanner(page)).toBeEnabled({timeout:60000});
    await expect(page.getByText("店舗のデータを更新中",{exact:true})).toHaveCount(0);
    await expect.poll(()=>imageCalls).toBe(1);
    expect(imageCompleted).toBe(false);
    // Image download is separate after the authoritative catalog has committed.
    image.open();
    await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent("pageshow",{persisted:true})));
    await expect.poll(()=>deltaCalls,{timeout:20000}).toBeGreaterThan(0);
    await expect(page.getByText("店舗のデータを更新中",{exact:true})).toHaveCount(0);
  }finally{
    unknown.open();delayedPage.open();otherCollections.open();validation.open();image.open();
    await page.evaluate(()=>{(window as unknown as {releaseSyncSave?:()=>void}).releaseSyncSave?.();}).catch(()=>{});
  }
});

for (const count of [0,1]) test(`全同期${count}行：0件・少数でも確認前に100%を出さない`,async({page,context})=>{
  const store={id:crypto.randomUUID(),name:"合成少数店舗",role:"owner"};
  await seed(page,store.id);
  const pageGate=gate(),completeGate=gate();
  let complete=0;
  const summary={role:store.role,version:1,serverTime:Date.now(),cursor:"v1"};
  await context.route("https://neglegere.com/api/pos",async route=>{
    if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers});
    const {action,payload}=route.request().postDataJSON();
    let json:unknown;
    if(action==="account")json={owner:true,deltaSync:true,stores:[store],members:[],invitations:[]};
    else if(action==="read" && payload.snapshot?.complete){complete++;await completeGate.wait();json={...summary,data:{}};}
    else if(action==="read" && payload.snapshot){await pageGate.wait();json={...summary,data:{products:[row(0)]}};}
    else if(action==="read")json={...summary,data:{},snapshotPlan:{token:"plan",pageSize:500,collections:{products:count}}};
    else throw Error("unexpected action "+action);
    await route.fulfill({json,headers});
  });
  try{
    await page.goto("/");
    if(count){
      await expect(page.getByText("0.0%",{exact:true})).toBeVisible();
      pageGate.open();
    }
    await expect.poll(()=>complete).toBe(1);
    await expect(page.getByText(count?"整合性を確認中…":"同期対象なし・整合性を確認中…",{exact:true})).toBeVisible();
    await expect(waitState(page)).not.toHaveAttribute("aria-valuenow",/.+/);
    await expect(scanner(page)).toBeDisabled();
    await expect(page.getByText("100.0%",{exact:true})).toHaveCount(0);
    completeGate.open();
    await expect(scanner(page)).toBeEnabled();
  }finally{pageGate.open();completeGate.open();}
});

test("初回同期中の権限変更・通信失敗後の再試行：旧進捗や商品を残さない",async({page,context})=>{
  test.setTimeout(60000);
  const store={id:crypto.randomUUID(),name:"合成権限進捗店舗",role:"owner"};
  await seed(page,store.id);
  const roleChange=gate(), protectNewPlan=gate(), failNewPage=gate(), retryPage=gate();
  let plans=0,completed=0;
  const oldRows=Array.from({length:1000},(_,i)=>({...row(i),name:"旧権限商品"+i}));
  const newRow={...row(2000),name:"現在の権限の商品"};
  await context.route("https://neglegere.com/api/pos",async route=>{
    if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers});
    const {action,payload}=route.request().postDataJSON();
    const summary=()=>({role:store.role,version:store.role==="owner"?1:2,serverTime:Date.now(),cursor:"v"+(store.role==="owner"?1:2)});
    let json:unknown;
    if(action==="account")json={owner:store.role==="owner",deltaSync:true,stores:[store],members:[],invitations:[]};
    else if(action==="read"&&payload.snapshot?.complete){completed++;json={...summary(),data:{}};}
    else if(action==="read"&&payload.snapshot?.token==="old"){
      const offset=payload.snapshot.offset;
      if(offset===500){await roleChange.wait();store.role="cashier";}
      json={...summary(),data:{products:oldRows.slice(offset,offset+500)}};
    }else if(action==="read"&&payload.snapshot){
      if(plans===2){await failNewPage.wait();return route.abort("failed");}
      await retryPage.wait();json={...summary(),data:{products:[newRow]}};
    }else if(action==="read"){
      plans++;
      if(plans===2)await protectNewPlan.wait();
      json={...summary(),data:{},snapshotPlan:{token:store.role==="owner"?"old":"new",pageSize:500,collections:{products:store.role==="owner"?1000:1}}};
    }else throw Error("unexpected action "+action);
    await route.fulfill({json,headers});
  });
  try{
    await page.goto("/");
    await expect(page.getByText("50.0%",{exact:true})).toBeVisible();
    roleChange.open();
    await expect.poll(()=>plans).toBe(2);
    await expect(page.getByText("同期対象を確認中…",{exact:true})).toBeVisible();
    await expect(page.getByText("50.0%",{exact:true})).toHaveCount(0);
    await expect(scanner(page)).toBeDisabled();
    protectNewPlan.open();
    await expect(page.getByText("0.0%",{exact:true})).toBeVisible();
    failNewPage.open();
    const retry=page.getByRole("button",{name:"もう一度読み込む",exact:true});
    await expect(retry).toBeVisible();
    await expect(page.getByText("店舗のデータを更新中",{exact:true})).toHaveCount(0);
    await retry.click();
    await expect.poll(()=>plans).toBe(3);
    await expect(page.getByText("0.0%",{exact:true})).toBeVisible();
    await expect(page.getByText("50.0%",{exact:true})).toHaveCount(0);
    retryPage.open();
    await expect(scanner(page)).toBeEnabled({timeout:30000});
    expect(completed).toBe(1);
    const persisted=await page.evaluate(id=>new Promise<{names:string[];role?:string}>((resolve,reject)=>{
      const req=indexedDB.open("neglegere-pos-remote-"+id);
      req.onerror=()=>reject(req.error);
      req.onsuccess=()=>{
        const db=req.result,tx=db.transaction(["products","sharedSync"]);
        const rows=tx.objectStore("products").getAll(),snap=tx.objectStore("sharedSync").get("snapshot");
        tx.oncomplete=()=>{resolve({names:rows.result.map(p=>p.name),role:snap.result?.shop.role});db.close();};
        tx.onerror=()=>{reject(tx.error);db.close();};
      };
    }),store.id);
    expect(persisted).toEqual({names:[newRow.name],role:"cashier"});
  }finally{roleChange.open();protectNewPlan.open();failNewPage.open();retryPage.open();}
});
