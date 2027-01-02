import {selectRegisterPickerProduct} from "./support/register-picker";
import { test, expect } from "@playwright/test";

test("共有店舗のレジのみ権限でも登録済み決済QRだけ会計画面に表示する",async({page})=>{
  const store={id:crypto.randomUUID(),name:"架空決済店舗",role:"cashier"};
  const product={id:"P0000000000000001",productNumber:1,name:"合成決済商品",price:500,stock:null,taxRate:0,category:"",createdAt:1,updatedAt:1};
  const payment={id:"PayPay",name:"合成の決済方法",src:"data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAACAAIDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD3+iiigD//2Q==",createdAt:1,updatedAt:1};
  let writes=0;
  await page.addInitScript(id=>{localStorage.setItem("pos.remote",id);localStorage.setItem("pos.session","a".repeat(64))},store.id);
  await page.route("**/*",route=>{
    const url=route.request().url(),host=new URL(url).hostname;
    if(host==="127.0.0.1"||host==="localhost")return route.continue();
    if(url!=="https://neglegere.com/api/pos")return route.abort();
    const headers={"access-control-allow-origin":"*","access-control-allow-headers":"authorization, content-type","access-control-allow-methods":"POST, OPTIONS"};
    if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers});
    const {action,store:target}=route.request().postDataJSON();
    expect(target).toBe(store.id);
    let json:unknown={};
    if(action==="account")json={owner:false,name:"合成スタッフ",stores:[store],members:[],invitations:[]};
    else if(action==="read")json={role:"cashier",version:1,data:{products:[product],sales:[],saleItems:[],categories:[],productImages:[],paymentQrs:[payment]}};
    else writes++;
    return route.fulfill({json,headers});
  });
  await page.goto("/");
  await expect(page.locator(".shop-select")).toContainText(store.name,{timeout:20000});
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  await expect(button("売上")).toBeDisabled();
  await button("商品一覧から追加").click();
  await selectRegisterPickerProduct(page,product.name);
  await button("会計へ進む").click();
  const method=page.getByLabel("支払い方法");
  await expect(method).toBeVisible();
  expect(await method.locator("option").allTextContents()).toEqual(["現金",payment.name,"クレジットカード","その他"]);
  await method.selectOption("PayPay");
  await expect(page.getByAltText(payment.name+"の決済QRコード")).toBeHidden();
  await button("お客さま向けに反転").click();
  const customer=page.getByRole("dialog",{name:"お客さま向け会計表示"});
  await expect(customer.getByAltText(payment.name+"の決済QRコード")).toBeVisible();
  // A non-payable synthetic image, and there was no request to modify D1.
  await expect.poll(()=>customer.locator("img").evaluate((img:HTMLImageElement)=>img.naturalWidth)).toBe(2);
  await customer.getByRole("button",{name:"戻る"}).click();
  await method.selectOption("現金");
  await expect(button("会計を完了")).toBeDisabled();
  await button("設定").click();
  await expect(button("決済方法")).toHaveCount(0);
  expect(writes).toBe(0);
});
