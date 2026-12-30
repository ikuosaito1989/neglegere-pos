import {test,expect} from "@playwright/test";
import {skipOptionalCashOpening} from "./support/cash-opening";
test.beforeEach(async({page,context})=>{await skipOptionalCashOpening(page);context.on("page",p=>void skipOptionalCashOpening(p));});

test("未登録商品は端末内で直接入力、再読み込み後も保持して会計し、マスタを増やさない",async({page,context})=>{
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  await page.goto("/");
  await page.evaluate(()=>navigator.serviceWorker.ready.then(()=>undefined));
  await button("レジ").click();
  await button("未登録商品を追加").click();
  const entry=page.getByRole("dialog",{name:"未登録商品を追加"});
  await entry.getByLabel("商品名").fill("手作りクッキー");
  await entry.getByLabel("単価（円）").fill("125");
  await entry.getByLabel("数量").fill("2");
  await entry.getByLabel("税込価格の税率").selectOption("8");
  await expect(entry).toContainText("250円");
  await context.setOffline(true);
  await entry.getByRole("button",{name:"カートに追加"}).click();
  await expect(page.getByRole("region",{name:"カート"})).toContainText("手作りクッキー");
  await expect(page.getByLabel("合計金額（円）")).toHaveValue("250");
  await page.reload();
  await button("レジ").click();
  await expect(page.getByLabel("合計金額（円）")).toHaveValue("250");
  await button("会計へ進む").click();
  await page.getByLabel("お預かり（円）").fill("300");
  await button("会計を完了").click();
  await expect(page.getByText(/会計完了/)).toBeVisible();
  await button("商品").click();
  await expect(page.getByRole("button",{name:/手作りクッキー/})).toHaveCount(0);
  await button("売上").click();
  await expect(page.getByText("¥250",{exact:true}).first()).toBeVisible();
});

test("未登録商品の共有会計は正規オンラインAPIだけに送信し、応答喪失から同じ会計IDで再試行する", async ({page,context})=>{
  const store={id:crypto.randomUUID(),name:"未登録共有店舗",role:"owner"};
  let checkoutCount=0;
  let saved: {id:string;paid:number;discount:number;method:string;lines:{id:string;price:number;quantity:number;taxRate:number;adHoc:{name:string}}[]} | undefined;
  await page.addInitScript(id=>{
    localStorage.setItem("pos.remote",id);
    localStorage.setItem("pos.session","f".repeat(64));
  },store.id);
  await page.route("https://neglegere.com/api/pos",async route=>{
    const {action,payload}=route.request().postDataJSON();
    const headers={"access-control-allow-origin":"*","access-control-allow-headers":"authorization, content-type","access-control-allow-methods":"POST, OPTIONS"};
    let json:unknown={};
    if(action==="account")json={owner:true,stores:[store],members:[],invitations:[],offlineCheckout:true,adHocCheckout:true};
    if(action==="read") {
      const issuedAt=Date.now();
      const sale=checkoutCount>=2 ? saved : undefined;
      json={role:store.role,version:sale?2:1,offlineGrant:{actor:"test-actor",issuedAt,expiresAt:issuedAt+600000,proofs:{}},data:{
        products:[],categories:[],productImages:[],paymentQrs:[],
        sales:sale?[{id:sale.id,createdAt:issuedAt,updatedAt:issuedAt,total:250,discount:0,paid:300,method:"現金",cashPayment:true,void:false}]:[],
        saleItems:sale?[{id:"line1",createdAt:issuedAt,updatedAt:issuedAt,saleId:sale.id,productId:sale.lines[0].id,adHoc:true,name:"共有臨時品",price:125,quantity:2,taxRate:8,tracked:false,net:250}]:[],
      }};
    }
    if(action==="checkout"){
      expect(payload.offline).toBeUndefined();
      expect(payload).toMatchObject({discount:0,paid:300,lines:[{price:125,quantity:2,taxRate:8,adHoc:{name:"共有臨時品"}}]});
      expect(payload.lines[0].id).toMatch(/^U[0-9A-F]{16}$/);
      checkoutCount++;
      if(!saved){saved=payload;return route.abort("failed");}
      expect(payload).toEqual(saved);
    }
    await route.fulfill({json,headers});
  });
  await page.goto("/");
  await expect(page.locator(".shop-select")).toContainText(store.name);
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  await button("レジ").click();
  await button("未登録商品を追加").click();
  const entry=page.getByRole("dialog",{name:"未登録商品を追加"});
  await entry.getByLabel("商品名").fill("共有臨時品");
  await entry.getByLabel("単価（円）").fill("125");
  await entry.getByLabel("数量").fill("2");
  await entry.getByLabel("税込価格の税率").selectOption("8");
  await entry.getByRole("button",{name:"カートに追加"}).click();
  await expect(page.getByLabel("合計金額（円）")).toHaveValue("250");
  await button("会計へ進む").click();
  await page.getByLabel("お預かり（円）").fill("300");
  await button("会計を完了").click();
  await expect(page.getByText("会計結果の確認が必要です")).toBeVisible();
  await expect.poll(()=>checkoutCount).toBe(1);
  await button("会計結果を確認").click();
  await expect.poll(()=>checkoutCount).toBe(2);
  await expect(page.getByText(/会計完了/)).toBeVisible();
  await button("商品").click();
  await expect(page.getByRole("button",{name:/共有臨時品/})).toHaveCount(0);
  await button("レジ").click();
  await context.setOffline(true);
  await expect(button("未登録商品を追加")).toBeDisabled();
});

test("iPhoneの小さい画面でも未登録商品モーダルはセンターに収まり入力・追加できる", async ({page}) => {
  await page.setViewportSize({width:375,height:627});
  await page.addInitScript(()=>Object.defineProperty(navigator,"standalone",{value:true,configurable:true}));
  await page.goto("/");
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  await button("レジ").click();
  await button("未登録商品を追加").click();
  const entry=page.getByRole("dialog",{name:"未登録商品を追加"});
  await expect(entry).toBeVisible();
  await expect.poll(async()=>entry.evaluate(el=>{
    const r=el.getBoundingClientRect(), css=getComputedStyle(el);
    return r.left>=15 && innerWidth-r.right>=15 && Math.abs(r.left-(innerWidth-r.right))<2
      && r.top>=10 && r.bottom<=innerHeight-10 && css.borderTopLeftRadius==="20px" && css.overflowY==="auto";
  })).toBe(true);
  await entry.getByLabel("単価（円）").fill("500");
  await entry.getByRole("button",{name:"カートに追加"}).click();
  await expect(entry).not.toBeVisible();
  await expect(page.getByLabel("合計金額（円）")).toHaveValue("500");
});
