import {selectRegisterPickerProduct} from "./support/register-picker";
import {test,expect,type Page} from "@playwright/test";
import {skipOptionalCashOpening} from "./support/cash-opening";
import {assertVisualContinuity,startVisualContinuity,visualFrames,visualStep} from "./support/visual-continuity";

test.use({serviceWorkers:"block"});
const id="P9999000000000001";
const name="合成連続画面商品";
const b=(page:Page,name:string)=>page.getByRole("button",{name,exact:true});
async function readyLocal(page:Page,dark:boolean,reduced:boolean){
  await page.route("**/*",route=>["localhost","127.0.0.1"].includes(new URL(route.request().url()).hostname)?route.continue():route.abort());
  await page.addInitScript(dark=>{
    Object.defineProperty(navigator,"standalone",{value:true,configurable:true});
    localStorage.setItem("pos.theme",dark?"dark":"light");
  },dark);
  await page.emulateMedia({colorScheme:dark?"dark":"light",reducedMotion:reduced?"reduce":"no-preference"});
  await skipOptionalCashOpening(page);
  await page.goto("/");
  await expect(b(page,"商品一覧から追加")).toBeEnabled({timeout:20000});
  await page.evaluate(({id,name})=>new Promise<void>((resolve,reject)=>{
    const req=indexedDB.open("neglegere-pos");
    req.onerror=()=>reject(req.error);
    req.onsuccess=()=>{
      const db=req.result,tx=db.transaction("products","readwrite"),now=Date.now();
      tx.objectStore("products").put({id,name,price:200,stock:8,taxRate:0,category:"合成",productNumber:1,createdAt:now,updatedAt:now});
      tx.oncomplete=()=>{db.close();resolve()};tx.onabort=()=>{db.close();reject(tx.error)};
    };
  }),{id,name});
  await page.reload();
  await expect(b(page,"商品一覧から追加")).toBeEnabled({timeout:20000});
  await expect(page.locator("html")).toHaveAttribute("data-theme",dark?"dark":"light");
  await visualFrames(page);
}
const cases=[
  {width:320,height:568,dark:false,reduced:false,flow:"edit"},
  {width:375,height:667,dark:true,reduced:false,flow:"checkout"},
  {width:390,height:844,dark:true,reduced:true,flow:"print"},
  {width:844,height:390,dark:false,reduced:false,flow:"settings"},
] as const;
for(const c of cases)test(`連続フレームの画面面不透明・中間空白なし ${c.width}×${c.height} ${c.dark?"dark":"light"} ${c.flow}`,async({page})=>{
  test.setTimeout(90000);
  await page.setViewportSize({width:c.width,height:c.height});
  await readyLocal(page,c.dark,c.reduced);
  await startVisualContinuity(page,{forbid:["商品保存結果の確認が必要です","操作を完了できませんでした"]});
  const steps:string[]=[];
  const action=async (label:string,run:()=>Promise<void>)=>{
    steps.push(label);await visualStep(page,label);await run();await visualFrames(page);
  };
  if(c.flow==="edit"){
    await action("product-tab",async()=>{await b(page,"商品").click();await expect(page.getByText(name,{exact:true})).toBeVisible();});
    await action("edit-forward",async()=>{await page.getByText(name,{exact:true}).click();await expect(page.getByRole("heading",{name:"商品を編集"})).toBeVisible();});
    await action("edit-back",async()=>{await b(page,"戻る").click();await expect(page.getByText(name,{exact:true})).toBeVisible();});
    await action("edit-save",async()=>{
      await page.getByText(name,{exact:true}).click();await page.getByLabel("価格（円）").fill("210");
      await b(page,"保存する").click();await expect(page.getByText(name,{exact:true})).toBeVisible();
      await expect(page.getByRole("status").filter({hasText:"商品を保存しました"})).toBeVisible();
    });
  }else if(c.flow==="checkout"){
    await action("pick",async()=>{await b(page,"商品一覧から追加").click();await selectRegisterPickerProduct(page,name);await expect(b(page,"会計へ進む")).toBeVisible();});
    await action("checkout-forward",async()=>{await b(page,"会計へ進む").click();await expect(page.getByRole("heading",{name:"お支払い"})).toBeVisible();});
    await action("checkout-complete",async()=>{
      await b(page,"丁度").click();await b(page,"会計を完了").click();await expect(page.getByText(/会計完了/).first()).toBeVisible();
    });
    await action("reports-tab",async()=>{await b(page,"売上").click();await expect(page.getByRole("heading",{name:/^(本日の売上|売上集計)$/})).toBeVisible();});
  }else if(c.flow==="print"){
    await action("print-tab",async()=>{await b(page,"バーコード").click();await expect(b(page,"印刷する商品を選ぶ")).toBeVisible();});
    const picker=page.getByRole("dialog",{name:"印刷する商品"});
    await action("print-choose",async()=>{await b(page,"印刷する商品を選ぶ").click();await expect(picker).toBeVisible();});
    await action("print-confirm",async()=>{await picker.getByRole("button",{name:"決定",exact:true}).click();await expect(picker).not.toBeVisible();});
    await action("product-tab",async()=>{await b(page,"商品").click();await expect(page.getByText(name,{exact:true})).toBeVisible();});
  }else{
    await action("settings-tab",async()=>{await b(page,"設定").click();await expect(b(page,"画面テーマ")).toBeVisible();});
    await action("theme-forward",async()=>{await b(page,"画面テーマ").click();await expect(page.getByRole("heading",{name:"画面テーマ"})).toBeVisible();});
    await action("theme-back",async()=>{await b(page,"戻る").click();await expect(b(page,"バックアップ")).toBeVisible();});
    await action("backup-forward",async()=>{await b(page,"バックアップ").click();await expect(page.getByRole("heading",{name:"バックアップ"})).toBeVisible();});
    await action("backup-back",async()=>{await b(page,"戻る").click();await expect(b(page,"バックアップ")).toBeVisible();});
    await action("register-tab",async()=>{await b(page,"レジ").click();await expect(b(page,"商品一覧から追加")).toBeEnabled();});
  }
  await assertVisualContinuity(page,steps);
});

test("共有の商品更新：結果確認を誤表示せず待機から確定済み一覧へ",async({page,context})=>{
  test.setTimeout(90000);
  await page.setViewportSize({width:375,height:667});
  const store={id:crypto.randomUUID(),name:"合成連続画面店舗",role:"owner"};
  const stamp=Date.now()-1000;
  const rows=new Map(Array.from({length:100},(_,i)=>{
    const key="P"+String(i+1).padStart(16,"0");
    return [key,{id:key,name:i===0?name:"合成その他"+(i+1),price:200,stock:8 as number|null,taxRate:0,category:"合成",productNumber:i+1,createdAt:stamp-i,updatedAt:stamp-i}] as const;
  }));
  const target="P0000000000000001";
  let version=1,writes=0;
  let release!:()=>void;const writeGate=new Promise<void>(resolve=>{release=resolve;});
  const headers={"access-control-allow-origin":"*","access-control-allow-headers":"authorization,content-type","access-control-allow-methods":"POST,OPTIONS"};
  await context.route("**/*",route=>["localhost","127.0.0.1"].includes(new URL(route.request().url()).hostname)?route.continue():route.abort());
  await page.addInitScript(id=>{
    localStorage.setItem("pos.remote",id);localStorage.setItem("pos.session","e".repeat(64));
    Object.defineProperty(navigator,"standalone",{value:true,configurable:true});
  },store.id);
  await page.emulateMedia({colorScheme:"light",reducedMotion:"no-preference"});
  await context.route("https://neglegere.com/api/pos",async route=>{
    if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers});
    const {action,payload}=route.request().postDataJSON();
    if(action==="account")return route.fulfill({headers,json:{owner:true,stores:[store],members:[],invitations:[],productDetails:true,offlineCheckout:true,deltaSync:true}});
    if(action==="read"){
      const cursor="v"+version,products=payload?.cursor===cursor?[]:[...rows.values()];
      return route.fulfill({headers,json:{role:"owner",version,cursor,serverTime:Date.now(),...(payload?.cursor?{delta:true}:{}),data:{products},deleted:{},offlineGrant:{actor:"synthetic-actor",issuedAt:Date.now(),expiresAt:Date.now()+600000,proofs:Object.fromEntries(products.map(p=>[p.id,"synthetic-proof"]))}}});
    }
    if(action==="product"){
      writes++;
      expect(payload.edit).toBe(true);expect(payload.item.id).toBe(target);expect(payload.item.stock).toBeNull();
      await writeGate;
      const product={...payload.item,updatedAt:Date.now()+1,productNumber:rows.get(target)!.productNumber};rows.set(target,product);version++;
      return route.fulfill({headers,json:{product,image:null,version}});
    }
    throw Error("Unexpected fixture action: "+action);
  });
  try{
    await page.goto("/");
    await expect(b(page,"QR・バーコードをスキャン")).toBeEnabled({timeout:25000});
    await b(page,"商品").click();await expect(page.getByText(name,{exact:true})).toBeVisible();
    await visualFrames(page);
    await startVisualContinuity(page,{forbid:["商品保存結果の確認が必要です","操作を完了できませんでした","商品を保存したか確認できませんでした"]});
    await visualStep(page,"shared-edit");
    await page.getByText(name,{exact:true}).click();
    await expect(page.getByRole("heading",{name:"商品を編集"})).toBeVisible();
    await page.getByText("在庫を管理しない",{exact:true}).click();await visualFrames(page);
    await visualStep(page,"shared-save");
    await b(page,"保存する").click();
    await expect.poll(()=>writes).toBe(1);
    await expect(page.locator(".loading-overlay[data-loading]")).toContainText("商品を保存中…");
    await expect(page.getByRole("heading",{name:"商品保存結果の確認が必要です"})).toHaveCount(0);
    release();
    await expect(page.getByRole("status").filter({hasText:"商品を保存しました"})).toBeVisible({timeout:15000});
    await expect(page.getByText(name,{exact:true})).toBeVisible();
    await expect(page.getByRole("heading",{name:"商品保存結果の確認が必要です"})).toHaveCount(0);
    // Check durable state and result, not just a success toast.
    const stored=await page.evaluate(({store,target})=>new Promise<{stock:number|null|undefined;pending:number}>((resolve,reject)=>{
      const req=indexedDB.open("neglegere-pos-remote-"+store);
      req.onerror=()=>reject(req.error);
      req.onsuccess=()=>{
        const db=req.result,tx=db.transaction(["products","pendingProductSaves"]);
        const item=tx.objectStore("products").get(target),pending=tx.objectStore("pendingProductSaves").count();
        tx.oncomplete=()=>{db.close();resolve({stock:item.result?.stock,pending:pending.result})};tx.onabort=()=>{db.close();reject(tx.error)};
      };
    }),{store:store.id,target});
    expect(stored).toEqual({stock:null,pending:0});expect(writes).toBe(1);
    await assertVisualContinuity(page,["shared-edit","shared-save"]);
  }finally{release();}
});
