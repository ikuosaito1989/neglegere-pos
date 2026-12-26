import { expect,test } from "@playwright/test";
import QR from "qrcode";
test("capture real POS features with synthetic sample data",async({page},info)=>{
 await page.setViewportSize({width:390,height:844});
 await page.goto("/");
 const b=(name:string)=>page.getByRole("button",{name,exact:true});
 const snap=async(name:string)=>page.screenshot({path:info.outputPath(name+".jpg"),type:"jpeg",quality:87,animations:"disabled"});
 const add=async(name:string,price:number,tax:string,emoji:string)=>{
  await b("商品を登録").click();await page.getByLabel("商品名").fill(name);await page.getByLabel("価格（円）").fill(String(price));
  await page.getByLabel("税率（内税）").selectOption(tax);await page.getByLabel("在庫数").fill("10");
  await b("画像を追加").click();await b("絵文字を使う").click();await b(emoji).click();await b("保存する").click();
 };
 await b("商品").click();await add("焼き菓子",300,"8","🍪");await add("プレゼント",500,"10","🎁");
 await b("商品を登録").click();await page.getByLabel("商品名").fill("手作りクッキー");await page.getByLabel("価格（円）").fill("250");
 const photo=await page.evaluate(()=>{
  const c=document.createElement("canvas");c.width=480;c.height=480;const x=c.getContext("2d")!;
  x.fillStyle="#e9d6ba";x.fillRect(0,0,480,480);
  x.fillStyle="#fff9e9";x.shadowColor="#6d533841";x.shadowBlur=20;x.beginPath();x.arc(240,240,190,0,Math.PI*2);x.fill();x.shadowBlur=0;
  const circles=[[185,180],[290,202],[224,307]];
  for(const [a,b] of circles){const g=x.createRadialGradient(a-18,b-20,0,a,b,78);g.addColorStop(0,"#efd29a");g.addColorStop(1,"#b47b3b");x.fillStyle=g;x.beginPath();x.arc(a,b,76,0,Math.PI*2);x.fill();for(let i=0;i<6;i++){x.fillStyle="#714528";x.beginPath();x.arc(a+Math.cos(i*1.9)*45,b+Math.sin(i*2.3)*43,8+i%3,0,Math.PI*2);x.fill()}}
  return c.toDataURL("image/png").split(",")[1];
 });
 await page.getByLabel("商品写真",{exact:true}).setInputFiles({name:"sample.png",mimeType:"image/png",buffer:Buffer.from(photo,"base64")});
 await expect(b("背景を変更")).toBeEnabled();await expect(page.getByText("商品を保存しました",{exact:true})).toBeHidden({timeout:8000});await page.evaluate(()=>{(document.activeElement as HTMLElement|null)?.blur()});await page.locator(".product-image-card").evaluate(el=>el.scrollIntoView({block:"center"}));await snap("product-photo");
 await b("画像を変更").click();await b("絵文字を使う").click();await expect(b("🍪")).toBeVisible();await snap("product-emoji");
 await b("🍪").click();await page.getByLabel("税率（内税）").selectOption("0");expect(await page.getByLabel("税率（内税）").locator("option").evaluateAll(options=>options.map(o=>(o as HTMLOptionElement).value))).toEqual(expect.arrayContaining(["0","10","8"]));await expect(page.getByLabel("税率（内税）").locator('option[value="1"]')).toBeDisabled();
 await page.getByLabel("税率（内税）").evaluate(el=>el.scrollIntoView({block:"center"}));await snap("product-tax");await b("保存する").click();
 await page.getByRole("combobox",{name:"並べ替え"}).selectOption("price-asc");await expect(page.getByRole("searchbox")).toBeVisible();await expect(page.getByText("商品を保存しました",{exact:true})).toBeHidden({timeout:8000});await page.getByRole("searchbox").scrollIntoViewIfNeeded();await snap("product-search");
 await b("設定").click();await page.getByLabel("QRコード画像").setInputFiles({name:"demo.png",mimeType:"image/png",buffer:await QR.toBuffer("POS demonstration: not a payment code")});
 await b("決済方法を保存").click();await expect(page.getByText("決済方法を保存しました")).toBeVisible();await expect(page.getByText("決済方法を保存しました")).toBeHidden({timeout:8000});
 await b("レジ").click();await b("商品一覧から追加").click();await page.getByText("焼き菓子",{exact:true}).click();await b("会計へ進む").click();
 await expect(page.getByText("焼き菓子 を追加しました",{exact:true})).toBeHidden({timeout:8000});await b("領収書の見本を見る").click();await expect(page.getByRole("dialog",{name:"領収書の見本"})).toContainText("¥300");await snap("receipt-demo");
 await b("閉じる").click();await page.getByLabel("支払い方法").selectOption("PayPay");await expect(page.getByRole("img",{name:"PayPayの決済QRコード"})).toBeVisible();await page.getByRole("img",{name:"PayPayの決済QRコード"}).evaluate(el=>el.scrollIntoView({block:"center"}));await snap("payment-qr-demo");
});
