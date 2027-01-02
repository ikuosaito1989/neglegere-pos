import { test, expect } from "@playwright/test";

test.use({serviceWorkers:"block"});
for(const width of [320,390])test(`マニュアル画像の読取待ちの寸法とエラー・動きの設定 ${width}`, async({page})=>{
  await page.setViewportSize({width,height:667});
  await page.emulateMedia({reducedMotion:"reduce"});
  let release!:()=>void;const wait=new Promise<void>(r=>release=r);
  await page.route("**/manual-shots/register-current.webp", async route=>{await wait;await route.continue();});
  try {
    await page.goto("/manual#article=first-sale",{waitUntil:"domcontentloaded"});
    const image=page.locator('img[src="/manual-shots/register-current.webp"]');
    await image.scrollIntoViewIfNeeded();
    await expect(image).toHaveAttribute("data-skeleton-image","loading");
    await expect(image).toHaveCSS("animation-name","none");
    const before=(await image.boundingBox())!;expect(before.width).toBeGreaterThan(0);expect(before.height).toBeGreaterThan(0);
    release();await expect(image).toHaveAttribute("data-skeleton-image","ready");
    const after=(await image.boundingBox())!;
    expect(Math.abs(after.width-before.width)).toBeLessThan(2);expect(Math.abs(after.height-before.height)).toBeLessThan(2);
    await page.unroute("**/manual-shots/register-current.webp");
    await page.route("**/manual-shots/register-current.webp",route=>route.abort());
    await page.reload({waitUntil:"domcontentloaded"});await image.scrollIntoViewIfNeeded();
    await expect(image).toHaveAttribute("data-skeleton-image","error");
    await expect(image).not.toHaveAttribute("aria-busy","true");
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }finally{release();}
});

test("確認済み空の商品・レジ・売上画面はスケルトンで隠さない",async({page})=>{
 await page.goto("/");
 const guide=page.getByRole("dialog",{name:"はじめてガイド"});
 if(await guide.isVisible())await guide.getByRole("button",{name:"スキップ"}).click();
 const b=(name:string)=>page.getByRole("button",{name,exact:true});
 await expect(b("商品一覧から追加")).toBeEnabled();
 await b("商品").click();await expect(b("商品を登録")).toBeVisible();
 await expect(page.locator("main [data-skeleton-region]")).toHaveCount(0);
 await b("レジ").click();await expect(b("商品一覧から追加")).toBeEnabled();
 await expect(page.locator("main [data-skeleton-region]")).toHaveCount(0);
 await b("売上").click();await expect(page.getByText("売上はここで確認できます")).toBeVisible();
 await expect(page.locator("main [data-skeleton-region]")).toHaveCount(0);
});
