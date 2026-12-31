import { expect,test,type Page,type TestInfo } from "@playwright/test";
import QR from "qrcode";
import type {Product} from "../lib/db";
import type {InventoryChangeInput} from "../lib/inventory";

test.use({serviceWorkers:"block"});

const button=(page:Page,name:string)=>page.getByRole("button",{name,exact:true});
async function products(page:Page){
  await page.goto("/");
  await expect(button(page,"QR・バーコードをスキャン")).toBeEnabled({timeout:30000});
  await button(page,"商品").click();
  await expect(button(page,"在庫管理")).toBeVisible();
}
async function register(page:Page,name:string,stock:number|null,threshold?:number){
  await button(page,"商品を登録").first().click();
  await page.getByLabel("商品名",{exact:true}).fill(name);
  await page.getByLabel("価格（円）").fill("500");
  if(stock===null)await page.getByLabel("在庫を管理しない").check();
  else{
    await page.getByLabel("在庫数").fill(String(stock));
    if(threshold!==undefined)await page.getByLabel("通知する数（点）").fill(String(threshold));
  }
  await button(page,"保存する").click();
  await expect(page.getByText(name,{exact:true})).toBeVisible();
}
async function screenshot(page:Page,info:TestInfo,name:string){
  if(!process.env.POS_CAPTURE_MANUAL)return;
  await page.evaluate(()=>{
    (document.activeElement as HTMLElement|null)?.blur();
    window.scrollTo(0,0);document.querySelector("main")?.scrollTo(0,0);
  });
  await expect(page.locator(".notification-toast")).toHaveCount(0);
  const viewport=page.viewportSize();
  if(viewport)await page.setViewportSize({width:375,height:844});
  await page.screenshot({path:info.outputPath(name),animations:"disabled"});
  if(viewport)await page.setViewportSize(viewport);
}
async function assertNoOverflow(page:Page){
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(await page.evaluate(()=>innerWidth));
}
test("低在庫の設定・警告・既存の絞り込み、0と空欄・管理なしを区別",async({page},info)=>{
  await page.setViewportSize({width:375,height:667});
  await page.addInitScript(()=>Object.defineProperty(navigator,"standalone",{value:true,configurable:true}));
  await products(page);
  await register(page,"ハンドクリーム",3,5);
  await register(page,"靴下",0,0);
  await register(page,"未設定の商品",0);
  await register(page,"在庫管理なしの商品",null);
  const warning=page.getByRole("button",{name:/在庫が少ない商品があります/});
  await expect(warning).toContainText("2件");
  await warning.click();
  await expect(page.getByText("ハンドクリーム",{exact:true})).toBeVisible();
  await expect(page.getByText("靴下",{exact:true})).toBeVisible();
  await expect(page.getByText("未設定の商品",{exact:true})).toHaveCount(0);
  await screenshot(page,info,"inventory-low-stock.png");
  for(const width of [320,375,390,1366]){
    await page.setViewportSize({width,height:667});
    await assertNoOverflow(page);
  }
  await page.setViewportSize({width:375,height:667});
  await page.getByRole("button",{name:/ハンドクリーム/}).click();
  const threshold=page.getByLabel("通知する数（点）");
  await expect(threshold).toHaveValue("5");
  if(process.env.POS_CAPTURE_MANUAL){
    await page.setViewportSize({width:375,height:844});
    await threshold.evaluate(el=>el.scrollIntoView({block:"center",behavior:"instant"}));
    await page.screenshot({path:info.outputPath("inventory-notification-field.png"),animations:"disabled"});
    await page.setViewportSize({width:375,height:667});
  }
  await threshold.fill("");
  await button(page,"保存する").click();
  await expect(warning).toContainText("1件");
  await expect(page.getByText("ハンドクリーム",{exact:true})).toHaveCount(0);
  await button(page,"絞り込み・並び替え").click();
  const filter=page.getByRole("dialog",{name:"絞り込み・並び替え"});
  await expect(filter.getByRole("button",{name:"在庫が少ない"})).toHaveAttribute("aria-pressed","true");
  await filter.getByRole("button",{name:"在庫なし",exact:true}).click();
  await filter.getByRole("button",{name:/件の商品を表示/}).click();
  await expect(page.getByText("未設定の商品",{exact:true})).toBeVisible();
  await expect(page.getByText("靴下",{exact:true})).toBeVisible();
  await expect(page.getByText("在庫管理なしの商品",{exact:true})).toHaveCount(0);
});
test("棚卸し下書き復元から差分確定、未確認を維持、入荷・調整履歴",async({page},info)=>{
  await page.setViewportSize({width:375,height:667});
  await page.addInitScript(()=>Object.defineProperty(navigator,"standalone",{value:true,configurable:true}));
  await products(page);
  await register(page,"Tシャツ",12);
  await register(page,"マグカップ",8);
  await register(page,"ポーチ",6);
  await button(page,"在庫管理").click();
  await page.getByLabel("Tシャツの実際の数").fill("10");
  await page.getByLabel("マグカップの実際の数").fill("10");
  await expect(button(page,"内容を確認する")).toBeEnabled();
  await expect(page.getByText("確認済み 2 / 3 商品")).toBeVisible();
  await expect(page.getByLabel("ポーチの実際の数")).toHaveValue("");
  await screenshot(page,info,"inventory-stocktake.png");
  await page.emulateMedia({colorScheme:"dark"});
  for(const width of [320,390,1366]){
    await page.setViewportSize({width,height:667});
    await assertNoOverflow(page);
    await expect(button(page,"内容を確認する")).toBeVisible();
  }
  await page.emulateMedia({colorScheme:"light"});
  await page.setViewportSize({width:375,height:667});
  await page.reload();await expect(button(page,"在庫管理")).toBeEnabled({timeout:30000});await button(page,"在庫管理").click();
  await expect(page.getByLabel("Tシャツの実際の数")).toHaveValue("10");
  await expect(page.getByLabel("マグカップの実際の数")).toHaveValue("10");
  await button(page,"内容を確認する").click();
  await expect(page.getByRole("heading",{name:"在庫変更の確認"})).toBeVisible();
  await expect(page.getByText("変更 2件 ・ 未確認 1件は変更しません")).toBeVisible();
  await button(page,"在庫を確定する").click();
  await expect(page.getByText("確認済み 0 / 3 商品")).toBeVisible();
  await expect(page.locator(".inventory-count-row").filter({hasText:"ポーチ"})).toContainText("6");
  await expect(page.locator(".inventory-count-row").filter({hasText:"Tシャツ"})).toContainText("10");
  await button(page,"入荷・調整").click();
  await page.getByRole("button",{name:/Tシャツ/}).click();
  await page.getByLabel("変更する数量").fill("3");
  await screenshot(page,info,"inventory-adjustment.png");
  await button(page,"内容を確認する").click();
  await button(page,"在庫を確定する").click();
  await expect(page.getByRole("heading",{name:"在庫管理"})).toBeVisible();
  await button(page,"変更履歴").click();
  const history=page.locator(".inventory-history-row");
  await expect(history.first()).toContainText("入荷");
  await expect(history.first()).toContainText("変更前 10");
  await expect(history.first()).toContainText("変更後 13");
  await expect(history.first()).toContainText("+3");
  await screenshot(page,info,"inventory-history.png");
  await history.first().getByRole("button",{name:"この商品の履歴を見る"}).click();
  await expect(page.getByText("Tシャツの履歴")).toBeVisible();
  await expect(history.filter({hasText:"マグカップ"})).toHaveCount(0);
});

test("棚卸しの競合は確定せず数え直しを要求、商品番号・QR選択はカートに触れない",async({page})=>{
  await page.addInitScript(()=>{
    Object.defineProperty(HTMLElement.prototype,"requestFullscreen",{value:undefined});
    navigator.mediaDevices.getUserMedia=async()=>{
      const c=document.createElement("canvas");c.width=480;c.height=360;
      const ctx=c.getContext("2d")!;const stream=c.captureStream(15);
      const timer=setInterval(()=>{if(!stream.active)clearInterval(timer);ctx.fillStyle="white";ctx.fillRect(0,0,c.width,c.height);},60);
      return stream;
    };
  });
  await products(page);
  await register(page,"番号の商品",0,0);
  await register(page,"QRの商品",2);
  await button(page,"在庫管理").click();
  await button(page,"バーコードを読む").click();
  await page.getByLabel("商品番号",{exact:true}).fill("001");
  await expect(page.locator(".scanner.active")).toHaveCount(0);
  await expect(page.getByLabel("番号の商品の実際の数")).toBeVisible();
  await page.getByLabel("番号の商品の実際の数").fill("0");
  await expect(button(page,"内容を確認する")).toBeEnabled();
  await page.getByLabel("在庫商品検索").fill("");
  await button(page,"完了").click();
  await button(page,"バーコードを読む").click();
  const productId=await page.evaluate(()=>new Promise<string>((resolve,reject)=>{
    const req=indexedDB.open("neglegere-pos");req.onerror=()=>reject(req.error);
    req.onsuccess=()=>{
      const tx=req.result.transaction("products");const items=tx.objectStore("products").getAll();
      items.onsuccess=()=>{const p=items.result.find(p=>p.name==="QRの商品");if(!p)reject(Error("missing product"));else resolve(p.id);};
      tx.oncomplete=()=>req.result.close();
    };
  }));
  const png=await QR.toBuffer(productId);
  await page.locator(".scanner.active input[type=file]").setInputFiles({name:"code.png",mimeType:"image/png",buffer:png});
  await expect(page.locator(".scanner.active")).toHaveCount(0);
  await expect(page.getByLabel("QRの商品の実際の数")).toBeVisible();
  await page.getByLabel("QRの商品の実際の数").fill("3");
  await expect(button(page,"内容を確認する")).toBeEnabled();
  // Simulate a different authorized write after the count was saved; reload
  // is needed because raw IndexedDB fixture writes do not emit Dexie changes.
  await page.evaluate(()=>new Promise<void>((resolve,reject)=>{
    const req=indexedDB.open("neglegere-pos");req.onerror=()=>reject(req.error);
    req.onsuccess=()=>{
      const tx=req.result.transaction("products","readwrite");const table=tx.objectStore("products");const items=table.getAll();
      items.onsuccess=()=>{const p=items.result.find(p=>p.name==="QRの商品");table.put({...p,stock:4,updatedAt:p.updatedAt+100});};
      tx.oncomplete=()=>{req.result.close();resolve();};tx.onabort=()=>reject(tx.error);
    };
  }));
  await page.reload();await expect(button(page,"在庫管理")).toBeEnabled({timeout:30000});await button(page,"在庫管理").click();
  await expect(page.getByText("1件の登録在庫が変更されました")).toBeVisible();
  await expect(button(page,"内容を確認する")).toBeDisabled();
  await button(page,"QRの商品の確認を解除").click();
  await expect(page.getByLabel("QRの商品の実際の数")).toHaveValue("");
  await page.getByLabel("QRの商品の実際の数").fill("4");
  await expect(button(page,"内容を確認する")).toBeEnabled();
  await button(page,"レジ").click();
  await expect(page.getByRole("button",{name:"会計へ進む"})).toBeDisabled();
  await expect(page.getByRole("region",{name:"カート"})).toContainText("0 点");
});

async function sharedFixture(page:Page,role:"owner"|"staff"|"cashier"="owner",capability=true){
  const store={id:crypto.randomUUID(),name:"合成在庫店舗",role};
  const now=Date.now()-2000;
  let product:Product={id:"P0000000000000001",name:"共有試験品",productNumber:1,price:100,stock:10,taxRate:0,category:"",createdAt:now,updatedAt:now,lowStockThreshold:3};
  let version=1, lose=false, conflict=false;
  const writes:{operationId:string;lines:InventoryChangeInput[]}[]=[];
  const receipts=new Map<string,{operationId:string;version:number;products:Product[]}>();
  await page.context().route("https://neglegere.com/**",route=>route.abort());
  await page.context().route("https://neglegere.com/api/pos",async route=>{
    const headers={"access-control-allow-origin":"*","access-control-allow-headers":"authorization,content-type","access-control-allow-methods":"POST,OPTIONS"};
    if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers});
    const {action,payload}=route.request().postDataJSON();
    if(action==="account")return route.fulfill({headers,json:{owner:role==="owner",stores:[store],members:[],invitations:[],productDetails:true,productScanCodes:true,offlineCheckout:true,deltaSync:true,...(capability?{inventoryManagement:true}:{})}});
    if(action==="read"){
      const cursor="v"+version, rows=payload?.cursor===cursor?[]:[product];
      return route.fulfill({headers,json:{role,version,cursor,serverTime:Date.now(),...(payload?.cursor?{delta:true}:{}),
        data:{products:rows},deleted:{},offlineGrant:{actor:"synthetic-actor",issuedAt:Date.now(),expiresAt:Date.now()+600000,proofs:{[product.id]:"synthetic-proof"}}}});
    }
    if(action==="inventoryAdjust"){
      writes.push(structuredClone(payload));
      const prior=receipts.get(payload.operationId);
      if(prior)return route.fulfill({headers,json:prior});
      if(conflict){
        conflict=false;product={...product,stock:7,updatedAt:product.updatedAt+100};version++;
        return route.fulfill({headers,status:400,json:{error:"在庫が更新されています。再読み込みして確認してください"}});
      }
      expect(payload.lines[0].expectedStock).toBe(product.stock);
      product={...product,stock:payload.lines[0].stock,updatedAt:product.updatedAt+100};version++;
      const receipt={operationId:payload.operationId,version,products:[product]};
      receipts.set(payload.operationId,receipt);
      if(lose){lose=false;return route.abort();}
      return route.fulfill({headers,json:receipt});
    }
    if(action==="inventoryHistory")return route.fulfill({headers,json:{movements:[],version}});
    throw Error("Unexpected synthetic action: "+action);
  });
  await page.addInitScript(id=>{
    localStorage.setItem("pos.remote",id);localStorage.setItem("pos.session","e".repeat(64));
    Object.defineProperty(navigator,"standalone",{get:()=>true});
  },store.id);
  await page.goto("/");
  await expect(button(page,"QR・バーコードをスキャン")).toBeEnabled({timeout:30000});
  return {writes,lose:()=>{lose=true;},conflict:()=>{conflict=true;},get product(){return product;}};
}
test("共有在庫の応答喪失は同じID・同じ内容で照合、別操作や二重反映なし",async({page})=>{
  const f=await sharedFixture(page);
  await button(page,"商品").click();await button(page,"在庫管理").click();
  await page.getByLabel("共有試験品の実際の数").fill("8");
  await button(page,"内容を確認する").click();
  f.lose();await button(page,"在庫を確定する").click();
  await expect(page.getByText("在庫の保存結果が未確定です",{exact:true})).toBeVisible({timeout:30000});
  await expect(page.getByLabel("共有試験品の実際の数")).toHaveCount(0);
  expect(f.product.stock).toBe(8);
  expect(f.writes).toHaveLength(1);
  await button(page,"在庫の保存結果を確認").click();
  await expect(page.getByText("確認済み 0 / 1 商品")).toBeVisible({timeout:30000});
  expect(f.writes).toHaveLength(2);
  expect(f.writes[1]).toEqual(f.writes[0]);
  expect(f.product.stock).toBe(8);
});
test("共有在庫の競合は確定拒否・元の入力を保持して数え直し",async({page})=>{
  const f=await sharedFixture(page,"staff");
  await button(page,"商品").click();await button(page,"在庫管理").click();
  await page.getByLabel("共有試験品の実際の数").fill("8");
  await button(page,"内容を確認する").click();f.conflict();
  await button(page,"在庫を確定する").click();
  await expect(page.getByText("1件の登録在庫が変更されました")).toBeVisible({timeout:30000});
  await expect(button(page,"内容を確認する")).toBeDisabled();
  expect(f.product.stock).toBe(7);
  await expect(page.getByRole("dialog",{name:"操作の確認と回復"})).toHaveCount(0);
  await button(page,"共有試験品の確認を解除").click();
  await page.getByLabel("共有試験品の実際の数").fill("7");
  await button(page,"内容を確認する").click();
  await button(page,"在庫を確定する").click();
  await expect(page.getByText("確認済み 0 / 1 商品")).toBeVisible({timeout:30000});
  expect(f.writes[1].operationId).not.toBe(f.writes[0].operationId);
  expect(f.product.stock).toBe(7);
});
for(const [role,capability] of [["owner",false],["cashier",true]] as const){
  test(`共有店舗の権限確認：${role}・対応 ${capability}`,async({page})=>{
    await sharedFixture(page,role,capability);
    if(role==="cashier")await expect(button(page,"商品")).toBeDisabled();
    else {await button(page,"商品").click();await expect(page.getByText("共有試験品",{exact:true})).toBeVisible();}
    await expect(button(page,"在庫管理")).toHaveCount(0);
  });
}
