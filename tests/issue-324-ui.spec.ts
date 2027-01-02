import {selectRegisterPickerProduct} from "./support/register-picker";
import {test,expect} from "@playwright/test";
test("fixed illustrations and sheet keep compact layouts at phone sizes",async({page},info)=>{
  await page.addInitScript(()=>Object.defineProperty(navigator,"standalone",{value:true,configurable:true}));
  await page.goto("/");
  const b=(name:string)=>page.getByRole("button",{name,exact:true});
  await b("商品").click();
  const art=page.locator(".pos-empty-guide img");
  await expect(art).toBeVisible();
  await expect(art).toHaveAttribute("src",/^data:image\/svg\+xml/);
  await expect.poll(()=>art.evaluate((el:HTMLImageElement)=>el.complete&&el.naturalWidth>0)).toBe(true);
  await b("商品を登録").click();
  await expect(page.getByLabel("商品名",{exact:true})).toBeInViewport();
  await expect(page.getByLabel("価格（円）")).toBeInViewport();
  await page.screenshot({path:info.outputPath("product-form.png"),animations:"disabled"});
  await page.getByLabel("商品名",{exact:true}).fill("合成商品");
  await page.getByLabel("価格（円）").fill("200");await b("保存する").click();
  await expect(page.getByText("合成商品",{exact:true})).toBeVisible();
  await expect(page.locator(".product-code-chips")).toHaveCount(0);
  await b("設定").click();
  await expect(page.getByText("機種変更も安心",{exact:true})).toBeVisible();
  for(const [width,height] of [[320,568],[375,667],[390,844],[844,390]]){
    await page.setViewportSize({width,height});
    await page.locator(".shop-select").click();
    const dialog=page.getByRole("dialog",{name:"店舗を切り替える"});
    await expect(dialog).toBeVisible();
    const r=await dialog.boundingBox();expect(r!.x).toBeGreaterThanOrEqual(0);expect(r!.y).toBeGreaterThanOrEqual(0);
    await expect(dialog.getByRole("button",{name:"店舗管理",exact:true})).toBeVisible();
    await page.screenshot({path:info.outputPath("sheet-"+width+".png"),animations:"disabled"});
    await dialog.getByRole("button",{name:"閉じる",exact:true}).click();
    await expect(dialog).toBeHidden();
  }
});
test("sale history independent actions keep non-overlapping tap targets", async({page},info)=>{
  await page.goto("/");
  const b=(name:string)=>page.getByRole("button",{name,exact:true});
  await b("商品").click();await b("商品を登録").click();
  await page.getByLabel("商品名",{exact:true}).fill("合成商品");await page.getByLabel("価格（円）").fill("200");await b("保存する").click();
  await b("レジ").click();await b("商品一覧から追加").click();await selectRegisterPickerProduct(page,"合成商品");
  await b("会計へ進む").click();
  const reminder=page.getByRole("dialog",{name:"本日の営業開始"});
  await expect(reminder).toBeVisible();await reminder.getByRole("button",{name:"今回は使わない"}).click();
  await b("丁度").click();await b("会計を完了").click();
  await expect(page.getByText(/会計完了/).first()).toBeVisible();
  await b("売上").click();
  const sale=page.locator("details").filter({hasText:"¥200"}).first();
  await sale.locator("summary").click();
  const actions=page.locator(".sale-history-actions");
  await expect(actions).toBeVisible();
  for(const [width,height] of [[320,568],[375,667],[390,844],[844,390]]){
    await page.setViewportSize({width,height});
    await expect.poll(()=>actions.evaluate(el=>{
      const rects=Array.from(el.querySelectorAll(":scope > button"),button=>button.getBoundingClientRect());
      return rects.length>=2&&rects.every((r,i)=>r.height>=44&&r.width>=44&&(!i||r.top-rects[i-1].bottom>=10));
    })).toBe(true);
  }
  await page.setViewportSize({width:375,height:667});await expect(page.locator(".notification-toast")).toBeHidden();await actions.evaluate(el=>el.scrollIntoView({block:"center"}));
  await page.screenshot({path:info.outputPath("sale-history.png"),animations:"disabled"});
});
