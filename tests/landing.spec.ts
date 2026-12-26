import { expect, test } from "@playwright/test";

test("LPの5つの価値、画像、リンク、SEOとレスポンシブ表示",async ({page})=>{
  await page.goto("/lp/");
  await expect(page.getByRole("heading",{level:1})).toContainText("スマホひとつで、今日からお店。");
  await expect(page).toHaveTitle("neglegere ぽす | 無料のスマホレジ");
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href","https://pos.neglegere.com/lp");
  await expect(page.locator('meta[name="viewport"]')).toHaveAttribute("content",/maximum-scale=5/);
  for(const heading of ["読み取って、すぐ会計。","値札まで、つくれる。","誰でも迷わず使える。","ひとりでも、みんなでも。"]){
    await expect(page.getByRole("heading",{name:heading})).toBeVisible();
  }
  await expect(page.locator(".lp-free")).toContainText("¥0");
  await expect(page.locator(".lp-free")).toContainText("ぽすの基本機能は無料");
  for (const width of [320,375,390,768,1440]) {
    await page.setViewportSize({width,height:900});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+1);
    await expect(page.getByRole("heading",{level:1})).toBeVisible();
    const cta=page.getByRole("link",{name:"無料ではじめる",exact:true}).first();
    await expect(cta).toHaveAttribute("href","/");
    const box=await cta.boundingBox();
    expect(box?.height).toBeGreaterThanOrEqual(44);
  }
  for(const img of await page.locator(".pos-lp img").all()){
    await img.scrollIntoViewIfNeeded();
    await expect(img).toBeVisible();
    await expect.poll(()=>img.evaluate((el:HTMLImageElement)=>el.complete&&el.naturalWidth>0)).toBe(true);
  }
  const faq=page.getByText("アカウント登録は必要ですか？",{exact:true});
  await faq.click();
  await expect(page.getByText(/ひとりで端末内の店舗を使う場合/)).toBeVisible();
  await faq.click();
  await expect(page.getByText(/ひとりで端末内の店舗を使う場合/)).not.toBeVisible();
  await page.emulateMedia({colorScheme:"dark"});
  await expect(page.locator(".pos-lp")).toHaveCSS("background-color","rgb(250, 248, 243)");
  await page.getByRole("link",{name:"無料ではじめる",exact:true}).last().click();
  await expect(page.getByRole("button",{name:"レジ",exact:true})).toBeVisible();
  await expect(page.locator(".pos-lp")).toHaveCount(0);
  expect(await page.evaluate(()=>Math.round(document.body.getBoundingClientRect().width))).toBeLessThanOrEqual(510);
});

test("ホーム画面からのLPもヘッダーとスクロールを保持する", async ({page})=>{
  await page.addInitScript(()=>Object.defineProperty(navigator,"standalone",{value:true}));
  await page.setViewportSize({width:375,height:667});
  await page.goto("/lp/");
  await expect(page.locator(".lp-header")).toBeVisible();
  await expect(page.locator(".lp-main")).toHaveCSS("position","static");
  await page.locator(".lp-final").scrollIntoViewIfNeeded();
  await expect(page.locator(".lp-final")).toBeInViewport();
});
