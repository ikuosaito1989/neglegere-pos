import {selectRegisterPickerProduct} from "./support/register-picker";
import {test,expect,type Page} from "@playwright/test";
import QR from "qrcode";
import {skipOptionalCashOpening} from "./support/cash-opening";
// Keep the shared fixtures on the intercepted API, not a service worker.
test.use({serviceWorkers:"block"});
const button=(page:Page,name:string)=>page.getByRole("button",{name,exact:true});
const paymentMethod=(page:Page)=>page.getByRole("combobox",{name:"支払い方法",exact:true});
const complete=(page:Page)=>button(page,"会計を完了");
const scopePrefs=(page:Page)=>page.evaluate(()=>Object.entries(localStorage).filter(([key])=>key.startsWith("pos.lastPayment.")));
async function nextCheckout(page:Page){
  await expect(page.getByRole("status").filter({hasText:"会計完了"})).toBeVisible();
  await button(page,"次の会計へ").click();
}
async function addItem(page:Page,name:string){
  await button(page,"商品一覧から追加").click();
  await selectRegisterPickerProduct(page,name);
}
async function enterCheckout(page:Page,expected:string){
  // Observe only physically displayed payment forms on consecutive frames;
  // an inherited built-in must never flash an intermediate cash select.
  await page.evaluate(()=>{
    const frames:string[]=[];
    (window as unknown as {paymentFrames:string[];stopPaymentFrames:boolean}).paymentFrames=frames;
    (window as unknown as {stopPaymentFrames:boolean}).stopPaymentFrames=false;
    const sample=()=>{
      if((window as unknown as {stopPaymentFrames:boolean}).stopPaymentFrames)return;
      const select=document.querySelector<HTMLSelectElement>(".payment-screen select");
      if(select?.getBoundingClientRect().height)frames.push(select.value);
      requestAnimationFrame(sample);
    };requestAnimationFrame(sample);
  });
  await button(page,"会計へ進む").click();
  await expect(paymentMethod(page)).toBeVisible();
  await expect(paymentMethod(page)).toHaveValue(expected);
  await expect.poll(()=>page.evaluate(()=>(window as unknown as {paymentFrames:string[]}).paymentFrames.length)).toBeGreaterThan(1);
  const frames=await page.evaluate(()=>{
    (window as unknown as {stopPaymentFrames:boolean}).stopPaymentFrames=true;
    return (window as unknown as {paymentFrames:string[]}).paymentFrames;
  });
  expect(new Set(frames)).toEqual(new Set([expected]));
}

test("前回確定方法だけを次回に引継ぎ、選択だけや保留の再開は別扱い",async({page})=>{
  test.setTimeout(90000);
  await skipOptionalCashOpening(page);
  await page.goto("/");
  await button(page,"商品").click();
  await button(page,"商品を登録").click();
  await page.getByLabel("商品名",{exact:true}).fill("支払方法試験");
  await page.getByLabel("価格（円）").fill("100");
  await page.getByLabel("在庫数",{exact:true}).fill("20");
  await button(page,"保存する").click();
  await button(page,"レジ").click();
  await addItem(page,"支払方法試験");
  await enterCheckout(page,"現金");
  // A selected, but unfinished card payment is not remembered.
  await paymentMethod(page).selectOption("クレジットカード");
  expect(await scopePrefs(page)).toHaveLength(0);
  await button(page,"戻る").click();
  await enterCheckout(page,"クレジットカード");
  await paymentMethod(page).selectOption("現金");
  await page.getByLabel("お預かり（円）").fill("500");
  await expect(page.locator(".payment-change-row")).toContainText("¥400");
  await complete(page).click();
  await nextCheckout(page);
  await addItem(page,"支払方法試験");
  await enterCheckout(page,"現金");
  await expect(page.getByLabel("お預かり（円）")).toHaveValue("");
  await expect(complete(page)).toBeDisabled();
  await paymentMethod(page).selectOption("クレジットカード");
  await complete(page).click();
  await nextCheckout(page);
  await addItem(page,"支払方法試験");
  await enterCheckout(page,"クレジットカード");
  // An inherited card default alone is not unsaved payment input.
  await button(page,"設定").click();
  await expect(button(page,"決済方法")).toBeVisible();
  await expect(page.getByRole("button",{name:"破棄して戻る"})).toHaveCount(0);
  await button(page,"レジ").click();
  await enterCheckout(page,"クレジットカード");
  await button(page,"戻る").click();
  await button(page,"保留").click();
  await expect(page.getByText(/カートは空です/)).toBeVisible();
  // Complete a new transaction with a different method, then resume the held one.
  await addItem(page,"支払方法試験");
  await enterCheckout(page,"クレジットカード");
  await paymentMethod(page).selectOption("その他");
  await complete(page).click();
  await nextCheckout(page);
  await page.reload();
  await addItem(page,"支払方法試験");
  await enterCheckout(page,"その他");
  await button(page,"戻る").click();
  await button(page,"クリア").click();
  await page.getByRole("dialog",{name:"確認"}).getByRole("button",{name:"続ける"}).click();
  await expect(page.getByText(/カートは空です/)).toBeVisible();
  await page.getByRole("button",{name:/保留中の会計/}).click();
  await page.getByRole("dialog",{name:"保留中の会計"}).getByRole("button",{name:"再開",exact:true}).click();
  await enterCheckout(page,"現金");
  await expect(page.getByLabel("お預かり（円）")).toHaveValue("");
  // The most recent confirmed preference remains unchanged until a sale is completed.
  expect((await scopePrefs(page)).map(([,value])=>JSON.parse(value))).toEqual([{id:"その他"}]);
  await button(page,"丁度").click();await complete(page).click();await nextCheckout(page);
  await addItem(page,"支払方法試験");await enterCheckout(page,"現金");
});

test("決済QRは同じ表示名でも個別IDを記憶し、設定変更や削除後は明示選択する",async({page})=>{
  test.setTimeout(90000);
  await skipOptionalCashOpening(page);
  await page.goto("/");
  await button(page,"商品").click();await button(page,"商品を登録").click();
  await page.getByLabel("商品名",{exact:true}).fill("QR引継ぎ試験");
  await page.getByLabel("価格（円）").fill("100");
  await page.getByLabel("在庫数",{exact:true}).fill("10");
  await button(page,"保存する").click();
  await button(page,"設定").click();await button(page,"決済方法").click();
  const upload=async(method:string)=>{
    await page.getByRole("combobox",{name:"決済方法",exact:true}).selectOption(method);
    await page.getByLabel("表示名").fill("同じ表示名");
    await page.getByLabel("QRコード画像").setInputFiles({name:"test-only.png",mimeType:"image/png",buffer:await QR.toBuffer("SYNTHETIC "+method)});
    await button(page,"決済方法を保存").click();
    await expect(page.getByText("決済方法を保存しました")).toBeVisible();
  };
  await upload("PayPay");
  await upload("楽天ペイ");
  await button(page,"レジ").click();
  await addItem(page,"QR引継ぎ試験");
  await enterCheckout(page,"現金");
  await paymentMethod(page).selectOption("PayPay");
  await complete(page).click();await nextCheckout(page);
  await addItem(page,"QR引継ぎ試験");await enterCheckout(page,"PayPay");
  await paymentMethod(page).selectOption("楽天ペイ");
  await complete(page).click();await nextCheckout(page);
  await page.reload();
  await addItem(page,"QR引継ぎ試験");await enterCheckout(page,"楽天ペイ");
  await button(page,"お客さま向けに反転").click();
  await expect(page.getByRole("dialog",{name:"お客さま向け会計表示"}).getByAltText("同じ表示名の決済QRコード")).toBeVisible();
  const customer=page.getByRole("dialog",{name:"お客さま向け会計表示"});
  await customer.getByRole("button",{name:"戻る"}).click();
  await expect(customer).toBeHidden();
  await button(page,"戻る").click();
  // Test re-opening the persisted cart after changing its QR configuration.
  // The existing pos.spec cross-document QR test separately covers live
  // updates while the payment/customer view is open.
  await button(page,"設定").click();await button(page,"決済方法").click();
  await page.getByRole("combobox",{name:"決済方法",exact:true}).selectOption("楽天ペイ");
  await page.getByLabel("表示名").fill("変更した表示名");
  await button(page,"決済方法を保存").click();
  await expect(page.getByText("決済方法を保存しました")).toBeVisible();
  await button(page,"レジ").click();
  await enterCheckout(page,"");
  await expect(complete(page)).toBeDisabled();
  await expect(button(page,"お客さま向けに反転")).toBeDisabled();
  await expect(page.getByText("決済QRの設定が変わりました。お支払い方法を選び直してください。")).toBeVisible();
  await paymentMethod(page).selectOption("楽天ペイ");
  await complete(page).click();await nextCheckout(page);
  await button(page,"設定").click();await button(page,"決済方法").click();
  await page.getByRole("combobox",{name:"決済方法",exact:true}).selectOption("楽天ペイ");
  await button(page,"画像を外す").click();await button(page,"決済方法を保存").click();
  await button(page,"レジ").click();
  await addItem(page,"QR引継ぎ試験");await enterCheckout(page,"");
  await expect(complete(page)).toBeDisabled();
  await paymentMethod(page).selectOption("PayPay");
  await expect(complete(page)).toBeEnabled();
  const prefs=await scopePrefs(page);
  expect(prefs).toHaveLength(1);
  expect(JSON.parse(prefs[0][1])).toMatchObject({id:"楽天ペイ",qrFingerprint:expect.stringMatching(/^[a-f0-9]{64}$/)});
  expect(prefs[0][1]).not.toContain("data:image");
});

test("共有店舗の端末保存済みオフライン会計を引継ぎ、別利用者や端末には漏らさない",async({page,context,browser})=>{
  test.setTimeout(90000);
  const store={id:crypto.randomUUID(),name:"合成スタッフ店舗",role:"cashier"};
  const product={id:"P1234567890ABCDEF",productNumber:1,name:"合成支払商品",price:100,taxRate:0,stock:10,category:"",createdAt:1,updatedAt:1};
  const saved=new Map<string,{method:string;paid:number;cashPayment:boolean;offline?:unknown}>();
  let reachable=true;
  const headers={"access-control-allow-origin":"*","access-control-allow-headers":"authorization, content-type","access-control-allow-methods":"POST, OPTIONS"};
  const mock=async(p:Page)=>{
    await p.addInitScript(id=>{
      localStorage.setItem("pos.remote",id);
      if(!localStorage.getItem("pos.session"))localStorage.setItem("pos.session","a".repeat(64));
    },store.id);
    await p.route("**/*",async route=>{
      const url=route.request().url();
      if(["localhost","127.0.0.1"].includes(new URL(url).hostname))return route.continue();
      if(url!=="https://neglegere.com/api/pos")return route.abort();
      if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers});
      if(!reachable)return route.abort("failed");
      const {action,payload,store:target}=route.request().postDataJSON();
      expect(target).toBe(store.id);
      const actor=route.request().headers()["authorization"]?.endsWith("a".repeat(64))?"actor-a":"actor-b";
      let json:unknown={};
      if(action==="account")json={owner:false,offlineCheckout:true,name:"合成スタッフ",stores:[store],members:[],invitations:[]};
      if(action==="read"){
        const now=Date.now();
        json={role:store.role,version:1+saved.size,offlineGrant:{actor,issuedAt:now,expiresAt:now+600000,proofs:{[product.id]:"signed"}},data:{products:[{...product,stock:10-saved.size}],sales:[],saleItems:[],categories:[],productImages:[],paymentQrs:[]}};
      }
      if(action==="checkout"){
        if(!saved.has(payload.id))saved.set(payload.id,payload);
      }
      await route.fulfill({json,headers});
    });
  };
  await mock(page);await page.goto("/");
  await expect(page.locator(".shop-select")).toContainText(store.name);
  await addItem(page,product.name);await enterCheckout(page,"現金");
  await paymentMethod(page).selectOption("クレジットカード");
  await complete(page).click();await nextCheckout(page);
  expect([...saved.values()].map(s=>s.method)).toEqual(["クレジットカード"]);
  reachable=false;
  await page.reload();
  await expect(page.getByText("オフライン（会計のみ）")).toBeVisible();
  await addItem(page,product.name);await enterCheckout(page,"クレジットカード");
  await paymentMethod(page).selectOption("その他");
  await complete(page).click();await nextCheckout(page);
  await expect(page.getByText("クラウド保存待ちの会計 1 件",{exact:true})).toBeVisible();
  expect([...saved.values()].map(s=>s.method)).toEqual(["クレジットカード"]);
  const stored=await scopePrefs(page);
  expect(stored.map(([,value])=>JSON.parse(value))).toEqual([{id:"その他"}]);
  expect(stored[0][0]).not.toContain("a".repeat(64));
  await page.reload();
  await addItem(page,product.name);await enterCheckout(page,"その他");
  await button(page,"戻る").click();
  await button(page,"クリア").click();
  await page.getByRole("dialog",{name:"確認"}).getByRole("button",{name:"続ける"}).click();
  reachable=true;
  await button(page,"クラウド保存を確認").click();
  await expect.poll(()=>saved.size).toBe(2);
  await expect(page.getByText("オフライン（会計のみ）")).toHaveCount(0);
  expect([...saved.values()].map(s=>s.method)).toEqual(["クレジットカード","その他"]);
  await page.evaluate(()=>localStorage.setItem("pos.session","b".repeat(64)));
  await page.reload();
  await addItem(page,product.name);await enterCheckout(page,"現金");
  await expect(complete(page)).toBeDisabled();
  // A separate browser/profile has no device-local payment preference.
  const other=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:"block"});
  try{
    const p=await other.newPage();await mock(p);
    await p.goto("/");await expect(p.locator(".shop-select")).toContainText(store.name);
    await addItem(p,product.name);await enterCheckout(p,"現金");
    expect(await scopePrefs(p)).toHaveLength(0);
  }finally{await other.close();}
});
