import {test,expect,type Page} from "@playwright/test";
import {emptyStoreProfile} from "../lib/store-profile-model";

test.use({serviceWorkers:"block",viewport:{width:375,height:667}});
type P={id:string;name:string;price:number;stock:number|null;taxRate:number;category:string;createdAt:number;updatedAt:number;productNumber?:number};
async function fixture(page:Page){
  const context=page.context(),store={id:crypto.randomUUID(),name:"合成試験店舗",role:"owner"};
  const rows=new Map<string,P>();let version=1,profileReads=0,productWrites=0;
  let profileGate:Promise<void>|undefined;
  let lost:"before"|"after"|undefined;
  const sent:string[]=[];
  await context.route("https://neglegere.com/**",route=>route.abort());
  await page.addInitScript(id=>{localStorage.setItem("pos.remote",id);localStorage.setItem("pos.session","e".repeat(64));Object.defineProperty(navigator,"standalone",{get:()=>true});},store.id);
  await context.route("https://neglegere.com/api/pos",async route=>{
    if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers:{"access-control-allow-origin":"*","access-control-allow-headers":"authorization,content-type","access-control-allow-methods":"POST,OPTIONS"}});
    const {action,payload}=route.request().postDataJSON();const headers={"access-control-allow-origin":"*"};
    if(action==="account")return route.fulfill({headers,json:{owner:true,stores:[store],members:[],invitations:[],productDetails:true,storeProfiles:true,offlineCheckout:true,deltaSync:true}});
    if(action==="storeProfile"){
      profileReads++;await profileGate;
      return route.fulfill({headers,json:{name:store.name,revision:0,profile:emptyStoreProfile}});
    }
    if(action==="product"){
      productWrites++;sent.push(payload.item.id);
      const verdict=lost;lost=undefined;
      if(verdict==="before")return route.abort();
      if(!payload.edit&&rows.has(payload.item.id))return route.fulfill({headers,status:409,json:{error:"同じ商品コードが登録済みです"}});
      const p={...payload.item,updatedAt:Date.now()+1,productNumber:rows.get(payload.item.id)?.productNumber??rows.size+1};rows.set(p.id,p);version++;
      if(verdict==="after")return route.abort();
      return route.fulfill({headers,json:{}});
    }
    if(action==="read"){
      const cursor="v"+version,products=payload.cursor===cursor?[]:[...rows.values()];
      return route.fulfill({headers,json:{role:"owner",version,cursor,serverTime:Date.now(),...(payload.cursor?{delta:true}:{}),data:{products},deleted:{},offlineGrant:{actor:"synthetic-actor",issuedAt:Date.now(),expiresAt:Date.now()+600000,proofs:Object.fromEntries(products.map(p=>[p.id,"synthetic-proof"]))}}});
    }
    throw Error("Unexpected fixture action: "+action);
  });
  await page.goto("/");await expect(page.getByRole("button",{name:"QR・バーコードをスキャン"})).toBeEnabled({timeout:25000});
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  return {store,button,rows,sent,get profileReads(){return profileReads},get productWrites(){return productWrites},delayProfile(){let release!:()=>void;profileGate=new Promise<void>(r=>release=r);return ()=>{profileGate=undefined;release()};},lose(kind:"before"|"after"){lost=kind;},changeProduct(){const row=[...rows.values()][0];if(!row)throw Error("No product");rows.set(row.id,{...row,price:777,updatedAt:row.updatedAt+1});version++;}};
}

test("遷移前に店舗情報を準備、短時間はオーバーレイなし、遅延は旧画面上のみ、中止と他タブで失効",async({page})=>{
  test.setTimeout(60000);
  const f=await fixture(page);await f.button("設定").click();
  const row=page.getByRole("button",{name:"店舗情報",exact:true});await expect(row).toBeVisible();
  let release=f.delayProfile();await row.click();await expect.poll(()=>f.profileReads).toBe(1);
  await expect(page.locator(".navigation-preparation-overlay")).toBeVisible();
  await expect(page.getByText("店舗・アカウント",{exact:true})).toBeVisible();
  await expect(page.getByRole("heading",{name:"店舗情報",exact:true})).toHaveCount(0);
  const cancel=page.getByRole("button",{name:"中止",exact:true});
  await expect(cancel).toBeVisible();
  await expect(cancel.locator("svg")).toBeVisible();await expect(cancel).toHaveText("");
  const hit=(await cancel.boundingBox())!;expect(hit.width).toBeGreaterThanOrEqual(44);expect(hit.height).toBeGreaterThanOrEqual(44);
  await cancel.click();release();
  await expect(row).toBeVisible();await expect(page.getByRole("heading",{name:"店舗情報",exact:true})).toHaveCount(0);
  release=f.delayProfile();await row.click();await expect(page.locator(".navigation-preparation-overlay")).toBeVisible();
  await f.button("レジ").click();release();await expect(f.button("QR・バーコードをスキャン")).toBeVisible();
  await expect(page.getByRole("heading",{name:"店舗情報",exact:true})).toHaveCount(0);
  await f.button("設定").click();await page.evaluate(()=>{(window as unknown as {seen:boolean}).seen=false;new MutationObserver(()=>{if(document.querySelector(".navigation-preparation-overlay"))(window as unknown as {seen:boolean}).seen=true;}).observe(document.body,{childList:true,subtree:true});});
  await row.click();await expect(page.getByRole("heading",{name:"店舗情報",exact:true})).toBeVisible();
  await expect(page.getByLabel("店舗名")).toHaveValue(f.store.name);
  expect(await page.evaluate(()=>(window as unknown as {seen:boolean}).seen)).toBe(false);
  expect(f.profileReads).toBe(3);
});

for(const lost of ["before","after"] as const)test(`商品保存応答欠落 (${lost}) を同一IDで確認、再起動しても入力と未確定結果を保持`,async({page})=>{
  test.setTimeout(60000);
  const f=await fixture(page);await f.button("商品").click();await f.button("商品を登録").click();
  await page.getByLabel("商品名").fill("応答確認商品");await page.getByLabel("価格（円）").fill("150");
  f.lose(lost);await f.button("保存する").click();
  await expect(page.getByRole("dialog",{name:"操作の確認と回復"})).toContainText("商品を保存したか確認できませんでした",{timeout:25000});
  await expect.poll(()=>f.productWrites).toBe(1);
  await page.getByRole("dialog",{name:"操作の確認と回復"}).getByRole("button",{name:"戻る"}).click();
  await expect(page.getByLabel("商品名")).toHaveValue("応答確認商品");
  // Force cold restart, not a second create. IDB record is retained.
  await page.reload();await expect(f.button("商品保存結果を確認")).toBeVisible({timeout:25000});
  await f.button("商品保存結果を確認").click();
  await expect.poll(()=>page.evaluate(store=>new Promise<number>((resolve,reject)=>{const req=indexedDB.open("neglegere-pos-remote-"+store);req.onsuccess=()=>{const db=req.result,tx=db.transaction("pendingProductSaves"),count=tx.objectStore("pendingProductSaves").count();count.onsuccess=()=>resolve(count.result);count.onerror=()=>reject(count.error);tx.oncomplete=()=>db.close();};req.onerror=()=>reject(req.error);}),f.store.id),{timeout:20000}).toBe(0);
  await expect(f.button("商品保存結果を確認")).toHaveCount(0,{timeout:25000});
  expect(f.rows.size).toBe(1);expect(new Set(f.sent).size).toBe(1);expect(f.productWrites).toBe(lost==="before"?2:1);
  await expect(page.getByText("応答確認商品",{exact:true})).toBeVisible();
});


test("不明な商品保存後に別端末更新があれば再送せず、現在商品と保留入力を区別する",async({page})=>{
  test.setTimeout(60000);
  const f=await fixture(page);await f.button("商品").click();await f.button("商品を登録").click();
  await page.getByLabel("商品名").fill("競合確認商品");await page.getByLabel("価格（円）").fill("150");f.lose("after");await f.button("保存する").click();
  const recovery=page.getByRole("dialog",{name:"操作の確認と回復"});await expect(recovery).toBeVisible({timeout:25000});
  await recovery.getByRole("button",{name:"戻る"}).click();f.changeProduct();
  await page.reload();await expect(f.button("商品保存結果を確認")).toBeVisible({timeout:25000});await f.button("商品保存結果を確認").click();
  await expect(recovery).toBeVisible();await recovery.getByRole("button",{name:"戻る"}).click();expect(f.productWrites).toBe(1);
  const discard=f.button("現在の商品を確認して保留入力を破棄");await discard.click();
  await expect(page.getByText(/共有店舗の現在の商品：競合確認商品/)).toBeVisible();
  const confirm=page.getByRole("dialog").filter({hasText:"保留中の入力だけを破棄"});await expect(confirm).toBeVisible();
  await confirm.getByRole("button",{name:"続ける"}).click();
  await expect(f.button("商品保存結果を確認")).toHaveCount(0,{timeout:25000});expect(f.productWrites).toBe(1);expect([...f.rows.values()][0].price).toBe(777);
});
