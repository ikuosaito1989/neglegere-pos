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
