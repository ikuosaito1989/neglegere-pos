import {selectRegisterPickerProduct} from "./support/register-picker";
import { test, expect, type BrowserContext, type Page } from "@playwright/test";
import {skipOptionalCashOpening} from "./support/cash-opening";
test.beforeEach(async({page,context})=>{await skipOptionalCashOpening(page);context.on("page",p=>void skipOptionalCashOpening(p));});

test.use({ viewport: {width:375,height:667}, deviceScaleFactor:2, isMobile:true, hasTouch:true, serviceWorkers:"block" });
const button=(page:Page,name:string)=>page.getByRole("button",{name,exact:true});
const scan=(page:Page)=>button(page,"QR・バーコードをスキャン");
const idbError=/UnknownError|AbortError|Attempt to get count|Bearer|synthetic-secret/i;
type Snapshot={cursor:string;revision:string;shop:{role:string}};
async function rows<T>(page:Page,store:string,table:string):Promise<T[]> {
  return page.evaluate(({store,table})=>new Promise<T[]>((resolve,reject)=>{
    const request=indexedDB.open("neglegere-pos-remote-"+store);
    request.onerror=()=>reject(request.error);
    request.onsuccess=()=>{
      const db=request.result;
      const transaction=db.transaction(table,"readonly");
      const result=transaction.objectStore(table).getAll();
      result.onsuccess=()=>resolve(result.result);
      result.onerror=()=>reject(result.error);
      transaction.oncomplete=()=>db.close();
      transaction.onabort=()=>db.close();
    };
  }),{store,table});
}
async function signalResume(page:Page) {
  await page.bringToFront();
  await page.evaluate(()=>{
    // These synthetic notices represent the browser's lifecycle. They do not
    // claim to simulate iOS process termination or OS return snapshots.
    window.dispatchEvent(new PageTransitionEvent("pagehide",{persisted:true}));
    window.dispatchEvent(new PageTransitionEvent("pageshow",{persisted:true}));
    document.dispatchEvent(new Event("visibilitychange"));
  });
}
async function fixture(context:BrowserContext,noLocks:boolean) {
  const store={id:crypto.randomUUID(),name:"合成店舗",role:"owner"};
  const product={id:"P0000000000000001",name:"合成商品",price:100,productNumber:10001,taxRate:10,stock:4,category:"",createdAt:1,updatedAt:1};
  const issuedAt=Date.now(),grant={actor:"synthetic-actor",issuedAt,expiresAt:issuedAt+600000,proofs:{[product.id]:"synthetic-proof"}};
  let version=1,reachable=true,denied=false,failedResponse=false;
  let full=0,delta=0,accounts=0,concurrent=0,maxConcurrent=0;
  let gate:Promise<void>|undefined;
  const checkouts=new Map<string,unknown>();
  const attempts:string[]=[];
  await context.addInitScript(({id,noLocks})=>{
    localStorage.setItem("pos.remote",id);
    if(!localStorage.getItem("pos.session"))localStorage.setItem("pos.session","a".repeat(64));
    Object.defineProperty(navigator,"standalone",{configurable:true,value:true});
    if(noLocks)Object.defineProperty(navigator,"locks",{configurable:true,value:undefined});
  },{id:store.id,noLocks});
  await context.route("**/*",route=>{
    const url=new URL(route.request().url());
    if(url.hostname==="localhost"||url.hostname==="127.0.0.1")return route.continue();
    return route.abort();
  });
  await context.route("https://neglegere.com/api/pos",async route=>{
    const headers={"access-control-allow-origin":"*","access-control-allow-headers":"authorization, content-type","access-control-allow-methods":"POST, OPTIONS"};
    if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers});
    if(!reachable)return route.abort("failed");
    const {action,payload,store:target}=route.request().postDataJSON();
    expect(target).toBe(store.id);
    let json:unknown={};
    if(action==="account"){
      accounts++;
      if(denied)return route.fulfill({status:403,headers,json:{error:"UnknownError: Attempt to get count from database without an in-progress transaction synthetic-secret"}});
      json={owner:store.role==="owner",deltaSync:true,offlineCheckout:true,stores:[store],members:[],invitations:[]};
    }else if(action==="read"){
      const current={...product,price:version===1?100:120,updatedAt:version,stock:product.stock-checkouts.size};
      const existingSale={id:"synthetic-sale",createdAt:issuedAt,updatedAt:issuedAt,paid:100,total:100,discount:0,method:"現金",void:false};
      const sales=store.role==="owner"?[existingSale]:[];
      const summary={role:store.role,version,cursor:"v"+version,serverTime:Date.now(),offlineGrant:grant,productImageRefs:[]};
      if(payload.cursor){
        delta++;concurrent++;maxConcurrent=Math.max(maxConcurrent,concurrent);
        try{
          if(gate)await gate;
          const changed=payload.cursor!==summary.cursor;
          json={...summary,delta:true,deleted:{},data:changed?{products:[current]}:{}};
        }finally{concurrent--;}
      }else{
        full++;
        json={...summary,data:{products:[current],sales,saleItems:[],categories:[],productImages:[],paymentQrs:[]}};
      }
    }else if(action==="checkout"){
      attempts.push(payload.id);
      const previous=checkouts.get(payload.id);
      const {offline:_offline,...business}=payload;
      if(previous)expect(business).toEqual(previous);
      else {checkouts.set(payload.id,business);version++;}
      if(failedResponse){failedResponse=false;reachable=false;return route.abort("failed");}
    }else throw Error("Unexpected synthetic API action "+action);
    return route.fulfill({json,headers});
  });
  return {store,product,
    stats:()=>({full,delta,accounts,concurrent,maxConcurrent,uniqueCheckouts:checkouts.size,attempts:[...attempts]}),
    change(){version++;},
    setRole(role:string){store.role=role;version++;},
    deny(){denied=true;},
    setReachable(value:boolean){reachable=value;},
    loseResponse(){failedResponse=true;},
    setGate(value:Promise<void>|undefined){gate=value;},
  };
}
test("共有の別タブ同時復帰で古いカーソルを消さず、通信断に誤分類しない",async({page,context})=>{
  test.setTimeout(120000);
  const f=await fixture(context,true);
  await page.goto("/");
  await expect(scan(page)).toBeEnabled({timeout:30000});
  await expect.poll(async()=>(await rows<Snapshot>(page,f.store.id,"sharedSync"))[0]?.cursor).toBe("v1");
  const other=await context.newPage();
  await other.goto("/");
  await expect(scan(other)).toBeEnabled({timeout:30000});
  await expect.poll(()=>f.stats().delta).toBeGreaterThan(0);
  const originally=f.stats().full;
  expect(originally).toBe(1);
  await expect.poll(()=>f.stats().concurrent).toBe(0);
  for(const tab of [page,other]) await tab.evaluate(()=>{
    const seen:{offline:boolean}={offline:false};
    Object.defineProperty(window,"__resumeSeen",{value:seen,configurable:true});
    const sample=()=>{if(document.querySelector(".shared-sync-notice")?.textContent?.includes("オフライン（会計のみ）"))seen.offline=true;};
    new MutationObserver(sample).observe(document.body,{subtree:true,childList:true,characterData:true});
    sample();
  });
  f.change();
  const gate=Promise.withResolvers<void>();
  f.setGate(gate.promise);
  const first=signalResume(page),second=signalResume(other);
  try{
    await Promise.all([first,second]);
    await expect.poll(()=>f.stats().concurrent).toBeGreaterThanOrEqual(2);
  }finally{f.setGate(undefined);gate.resolve();}
  await expect.poll(async()=>(await rows<Snapshot>(other,f.store.id,"sharedSync"))[0]?.cursor).toBe("v2");
  await signalResume(page);
  await signalResume(other);
  for(const tab of [page,other]){
    await expect(scan(tab)).toBeEnabled();
    await expect(tab.getByText("オフライン（会計のみ）",{exact:true})).toHaveCount(0);
    await expect(tab.locator(".initial-sync-overlay")).toHaveCount(0);
    await expect(tab.locator("body")).not.toContainText(idbError);
    expect(await tab.evaluate(()=>(window as unknown as {__resumeSeen:{offline:boolean}}).__resumeSeen.offline)).toBe(false);
  }
  expect(f.stats().full).toBe(originally);
  expect(f.stats().maxConcurrent).toBeGreaterThanOrEqual(2);
  const snap=(await rows<Snapshot>(other,f.store.id,"sharedSync"))[0];
  expect(snap.cursor).toBe("v2");
  expect((await rows<{price:number}>(other,f.store.id,"products"))[0].price).toBe(120);
  // Real page navigation and history return keep a completed cursor. Whether
  // the browser restored BFCache or reloaded is intentionally not assumed.
  const beforeHistory=f.stats().delta;
  await other.goto("/manual");
  await other.goBack();
  await expect(scan(other)).toBeEnabled();
  await expect.poll(()=>f.stats().delta).toBeGreaterThan(beforeHistory);
  expect(f.stats().full).toBe(originally);
  // Permission changes must not be masked by the retained cursor.
  f.setRole("cashier");
  await signalResume(other);
  await expect(button(other,"売上")).toBeDisabled();
  await expect.poll(async()=>(await rows<Snapshot>(other,f.store.id,"sharedSync"))[0]?.shop.role).toBe("cashier");
  expect(await rows(other,f.store.id,"sales")).toHaveLength(0);
  await signalResume(page);
  await expect(button(page,"売上")).toBeDisabled();
  await expect.poll(()=>f.stats().concurrent).toBe(0);
  const afterRole=f.stats().full,afterRoleDelta=f.stats().delta;
  expect(afterRole).toBeGreaterThan(originally);
  await signalResume(page);
  await signalResume(other);
  await expect(scan(other)).toBeEnabled();
  await expect.poll(()=>f.stats().delta).toBeGreaterThan(afterRoleDelta);
  expect(f.stats().full).toBe(afterRole);
  // A real 403 response with a deliberately unsafe message must deny access,
  // not fall back to the cached owner view or leak raw technical details.
  f.deny();
  await signalResume(other);
  await expect(button(other,"もう一度読み込む")).toBeVisible();
  await expect(scan(other)).toHaveCount(0);
  await expect(other.locator("body")).not.toContainText(idbError);
  await expect(button(page,"もう一度読み込む")).toBeVisible();
  await expect(scan(page)).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText(idbError);
  await expect(other.locator('section p[role="alert"]').first()).toContainText(/[ぁ-んァ-ヶ一-龠]/);
  console.log("cross-tab lifecycle",f.stats());
});
test("通信切断・未同期会計の実操作と別タブ復帰は冪等、完了後は差分に戻る",async({page,context})=>{
  test.setTimeout(120000);
  const f=await fixture(context,false);
  await page.goto("/");
  await expect(scan(page)).toBeEnabled({timeout:30000});
  const other=await context.newPage();
  await other.goto("/");
  await expect(scan(other)).toBeEnabled({timeout:30000});
  expect(f.stats().full).toBe(1);
  f.loseResponse();
  await button(page,"商品一覧から追加").click();
  await selectRegisterPickerProduct(page,f.product.name);
  await button(page,"会計へ進む").click();
  await page.getByLabel("お預かり（円）").fill("100");
  await button(page,"会計を完了").click();
  await expect(page.getByText("クラウド保存待ちの会計 1 件",{exact:true}).filter({visible:true})).toBeVisible();
  const pending=(await rows<{id:string}>(page,f.store.id,"pendingSales"))[0];
  expect(pending.id).toBe(f.stats().attempts[0]);
  expect(f.stats().uniqueCheckouts).toBe(1);
  await context.setOffline(true);
  await expect(button(page,"売上")).toBeDisabled();
  await expect(page.getByText("オフライン（会計のみ）",{exact:true})).toBeVisible();
  expect((await rows(page,f.store.id,"pendingSales")).length).toBe(1);
  // Re-creation while the API is still unavailable; app assets remain local.
  await context.setOffline(false);
  await other.reload();
  await expect(other.getByText("クラウド保存待ちの会計 1 件",{exact:true})).toBeVisible();
  expect(f.stats().uniqueCheckouts).toBe(1);
  f.setReachable(true);
  await Promise.all([signalResume(page),signalResume(other)]);
  await expect.poll(async()=>(await rows(other,f.store.id,"pendingSales")).length).toBe(0);
  await expect.poll(()=>f.stats().attempts.length).toBeGreaterThan(1);
  expect(new Set(f.stats().attempts)).toEqual(new Set([pending.id]));
  expect(f.stats().uniqueCheckouts).toBe(1);
  await expect(button(other,"売上")).toBeEnabled();
  await expect(scan(other)).toBeEnabled();
  // The response-loss replay may legitimately require full reconciliation.
  // Check that subsequent ordinary resumes use only the durable cursor.
  await signalResume(page);
  await signalResume(other);
  await expect.poll(async()=>(await rows<Snapshot>(other,f.store.id,"sharedSync"))[0]?.cursor).toBe("v2");
  await expect(other.getByText("オフライン（会計のみ）",{exact:true})).toHaveCount(0);
  await expect(page.getByText("オフライン（会計のみ）",{exact:true})).toHaveCount(0);
  const settledFull=f.stats().full,settledDelta=f.stats().delta;
  await signalResume(other);
  await expect.poll(()=>f.stats().delta).toBeGreaterThan(settledDelta);
  expect(f.stats().full).toBe(settledFull);
  expect(f.stats().uniqueCheckouts).toBe(1);
  await expect(other.locator("body")).not.toContainText(idbError);
  console.log("multi-tab pending replay",f.stats());
});
