import {test,expect,type Page} from "@playwright/test";
import {emptyStoreProfile,type StoreProfileRecord} from "../lib/store-profile-model";
import type {PaymentQr} from "../lib/db";
import QR from "qrcode";

test.use({viewport:{width:375,height:667},serviceWorkers:"block",reducedMotion:"reduce"});
async function fixture(page:Page){
  const store={id:crypto.randomUUID(),name:"架空店舗",role:"owner"},token="a".repeat(64);
  let profile:StoreProfileRecord={name:store.name,revision:1,profile:emptyStoreProfile};
  let payment:PaymentQr|null=null,version=1,profileWrites=0,paymentWrites=0,lost:"before"|"after"|undefined;
  const context=page.context();
  await context.route("https://neglegere.com/**",route=>route.abort());
  await context.route("https://opendata.neglegere.com/**",route=>route.abort());
  await page.addInitScript(({id,token})=>{if(!localStorage.getItem("pos.remote"))localStorage.setItem("pos.remote",id);if(!localStorage.getItem("pos.session"))localStorage.setItem("pos.session",token);Object.defineProperty(navigator,"standalone",{value:true});},{id:store.id,token});
  await context.route("https://neglegere.com/api/pos",async route=>{
    if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers:{"access-control-allow-origin":"*","access-control-allow-headers":"authorization,content-type","access-control-allow-methods":"POST,OPTIONS"}});
    const {action,payload}=route.request().postDataJSON(),headers={"access-control-allow-origin":"*"};
    if(action==="account")return route.fulfill({headers,json:{owner:true,stores:[{...store,name:profile.name}],members:[],invitations:[],storeProfiles:true,offlineCheckout:true,deltaSync:true}});
    if(action==="read")return route.fulfill({headers,json:{role:"owner",version,cursor:"v"+version,serverTime:Date.now(),...(payload?.cursor?{delta:true}:{}),data:{products:[],categories:[],sales:[],saleItems:[],paymentQrs:payment?[payment]:[]},deleted:{},offlineGrant:{actor:route.request().headers().authorization==="Bearer "+token?"owner-a":"owner-b",issuedAt:Date.now(),expiresAt:Date.now()+600000,proofs:{}}}});
    if(action==="storeProfile"){
      if(payload.op==="get")return route.fulfill({headers,json:profile});
      profileWrites++;
      const mode=lost;lost=undefined;if(mode==="before")return route.abort();
      if(payload.revision!==profile.revision)return route.fulfill({headers,status:409,json:{error:"店舗情報が更新されています。閉じて開き直してください"}});
      profile={name:payload.name,revision:profile.revision+1,profile:payload.profile};
      if(mode==="after")return route.abort();
      return route.fulfill({headers,json:profile});
    }
    if(action==="payment"){
      paymentWrites++;const mode=lost;lost=undefined;if(mode==="before")return route.abort();
      payment=payload.value;version++;
      if(mode==="after")return route.abort();
      return route.fulfill({headers,json:{}});
    }
    throw Error("Unexpected API action "+action);
  });
  await page.goto("/");
  const b=(name:string)=>page.getByRole("button",{name,exact:true});
  await expect(b("QR・バーコードをスキャン")).toBeEnabled({timeout:25000});
  const open=async(method:string)=>{if(!await b(method).isVisible())await b("設定").click();await b(method).click();};
  const pending=()=>page.evaluate(id=>new Promise<number>((resolve,reject)=>{const req=indexedDB.open("neglegere-pos-remote-"+id);req.onerror=()=>reject(req.error);req.onsuccess=()=>{const db=req.result,tx=db.transaction("pendingSettingsSaves"),r=tx.objectStore("pendingSettingsSaves").count();r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);tx.oncomplete=()=>db.close();};}),store.id);
  return {b,open,pending,get profile(){return profile},get payment(){return payment},get profileWrites(){return profileWrites},get paymentWrites(){return paymentWrites},lose(m:"before"|"after"){lost=m},changeOther(){profile={...profile,name:"別端末更新",revision:profile.revision+1};},changeOtherPayment(value:PaymentQr){payment=value;version++;}};
}
const dialog=(page:Page)=>page.getByRole("dialog",{name:"操作の確認と回復"});
for(const loss of ["before","after"] as const)test("店舗情報の応答欠落 "+loss+" は入力保持・確定照合・同一revisionのみ再送",async({page})=>{
  const f=await fixture(page);await f.open("店舗情報");
  const name=page.getByLabel("店舗名",{exact:true}),phone=page.getByLabel("電話番号");
  await name.fill("保存確認テスト");await phone.fill("0450000000");
  f.lose(loss);await f.b("保存する").click();
  await expect(dialog(page)).toContainText("保存結果を確認できませんでした",{timeout:25000});
  expect(f.profileWrites).toBe(1);expect(await f.pending()).toBe(1);
  await dialog(page).getByRole("button",{name:"戻る",exact:true}).click();
  await expect(name).toHaveValue("保存確認テスト");
  await page.reload();await expect(page.locator(".shop-select")).toContainText("管理者",{timeout:25000});await f.open("店舗情報");
  await expect(name).toHaveValue("保存確認テスト");await expect(phone).toHaveValue("0450000000");
  await f.b("保存結果を確認する").click();
  if(loss==="before"){
    await expect(page.getByText(/現在の店舗情報に変更は確認できません/)).toBeVisible();
    expect(f.profileWrites).toBe(1);await f.b("保存する").click();
  }
  await expect.poll(f.pending,{timeout:25000}).toBe(0);
  expect(f.profile.name).toBe("保存確認テスト");expect(f.profile.profile.phone).toBe("0450000000");
  expect(f.profileWrites).toBe(loss==="after"?1:2);
});
for(const loss of ["before","after"] as const)test("決済QRの応答欠落 "+loss+" は画像保持・再同期照合・自動再送なし",async({page})=>{
  const f=await fixture(page);await f.open("決済方法");
  const name=page.getByLabel("表示名",{exact:true});
  await name.fill("合成決済");
  await page.locator('input[type=file]').setInputFiles({name:"qr-synthetic.png",mimeType:"image/png",buffer:await QR.toBuffer("synthetic not payment")});
  await expect(page.getByRole("img",{name:"合成決済の決済QRコード"})).toBeVisible();
  const src=await page.getByRole("img",{name:"合成決済の決済QRコード"}).getAttribute("src");
  f.lose(loss);await f.b("決済方法を保存").click();
  await expect(dialog(page)).toContainText("保存結果を確認できませんでした",{timeout:25000});
  expect(f.paymentWrites).toBe(1);expect(await f.pending()).toBe(1);
  await dialog(page).getByRole("button",{name:"戻る",exact:true}).click();
  await page.reload();await expect(page.locator(".shop-select")).toContainText("管理者",{timeout:25000});await f.open("決済方法");
  await expect(name).toHaveValue("合成決済");await expect(page.getByRole("img",{name:"合成決済の決済QRコード"})).toHaveAttribute("src",src!);
  await f.b("保存結果を確認する").click();
  if(loss==="before"){
    await expect(page.getByText(/現在の決済設定に変更は確認できません/)).toBeVisible();
    expect(f.paymentWrites).toBe(1);await f.b("決済方法を保存").click();
  }
  await expect.poll(f.pending,{timeout:25000}).toBe(0);
  expect(f.payment?.name).toBe("合成決済");expect(f.payment?.src).toBe(src);expect(f.paymentWrites).toBe(loss==="after"?1:2);
});
test("店舗情報の別端末revision競合は未確認の入力を残し再送しない",async({page})=>{
  const f=await fixture(page);await f.open("店舗情報");await page.getByLabel("店舗名",{exact:true}).fill("未確定入力");
  f.lose("before");await f.b("保存する").click();await expect(dialog(page)).toBeVisible();
  f.changeOther();
  await dialog(page).getByRole("button",{name:"もう一度確認する"}).click();
  await expect(dialog(page)).toContainText("別の端末で設定が変更されたため");
  expect(f.profileWrites).toBe(1);expect(f.profile.name).toBe("別端末更新");expect(await f.pending()).toBe(1);
  await dialog(page).getByRole("button",{name:"戻る",exact:true}).click();
  await expect(page.getByRole("heading",{name:"現在の店舗情報（サーバー）"})).toBeVisible();
  await f.b("現在の設定を残し保留入力を破棄").click();
  await page.getByRole("dialog",{name:"確認",exact:true}).getByRole("button",{name:"続ける"}).click();
  await expect.poll(f.pending).toBe(0);await expect(page.getByLabel("店舗名",{exact:true})).toHaveValue("別端末更新");
  expect(f.profileWrites).toBe(1);
});

test("別アカウントへ未確定店舗情報を表示しない",async({page})=>{
  const f=await fixture(page);await f.open("店舗情報");await page.getByLabel("店舗名",{exact:true}).fill("旧アカウントのみ");
  f.lose("before");await f.b("保存する").click();await expect(dialog(page)).toBeVisible();await dialog(page).getByRole("button",{name:"戻る",exact:true}).click();
  await page.evaluate(()=>localStorage.setItem("pos.session","b".repeat(64)));await page.reload();
  await expect(page.locator(".shop-select")).toContainText("管理者",{timeout:25000});await f.open("店舗情報");
  await expect(page.getByLabel("店舗名",{exact:true})).toHaveValue("架空店舗");await expect(f.b("保存結果を確認する")).toHaveCount(0);
  expect(await f.pending()).toBe(1);expect(f.profileWrites).toBe(1);
});
test("決済QRの第三者変更を保護し明示確認で保留入力だけを破棄する",async({page})=>{
  const f=await fixture(page);await f.open("決済方法");
  await page.getByLabel("表示名",{exact:true}).fill("保留の決済");
  await page.locator('input[type=file]').setInputFiles({name:"qr-synthetic.png",mimeType:"image/png",buffer:await QR.toBuffer("synthetic only")});
  const img=page.getByRole("img",{name:"保留の決済の決済QRコード"});await expect(img).toBeVisible();
  const src=(await img.getAttribute("src"))!;
  f.lose("before");await f.b("決済方法を保存").click();await expect(dialog(page)).toBeVisible();
  f.changeOtherPayment({id:"PayPay",name:"別端末の決済",src,createdAt:Date.now(),updatedAt:Date.now()});
  await dialog(page).getByRole("button",{name:"もう一度確認する"}).click();
  await expect(dialog(page)).toContainText("別の端末で設定が変更されたため");
  expect(f.paymentWrites).toBe(1);expect(await f.pending()).toBe(1);
  await dialog(page).getByRole("button",{name:"戻る",exact:true}).click();
  await expect(page.getByRole("heading",{name:"現在の決済設定（サーバー）"})).toBeVisible();
  await expect(page.getByRole("img",{name:"別端末の決済の決済QRコード"})).toBeVisible();
  await f.b("現在の設定を残し保留入力を破棄").click();
  await page.getByRole("dialog",{name:"確認",exact:true}).getByRole("button",{name:"続ける"}).click();
  await expect.poll(f.pending).toBe(0);expect(f.paymentWrites).toBe(1);expect(f.payment?.name).toBe("別端末の決済");
});
