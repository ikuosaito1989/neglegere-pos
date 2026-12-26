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


test("LPのヒーローは人物写真を切らず小さな実画面だけ左下に重ねる",async ({page},testInfo)=>{
  await page.goto("/lp/");
  const visual=page.locator(".lp-hero-visual"), photo=visual.locator(".lp-hero-photo"), phone=visual.locator(".lp-hero-phone"),
    caption=phone.locator("figcaption"), note=visual.locator(".lp-photo-note");
  await expect(photo).toHaveAttribute("src","/lp/market.webp");
  await expect(phone.locator("img")).toHaveAttribute("src","/lp/register.webp");
  await expect(caption).toHaveText("実際の画面");
  for(const width of [320,375,390,768,1024,1440]){
    await page.setViewportSize({width,height:960});
    await expect.poll(()=>photo.evaluate((el:HTMLImageElement)=>el.complete&&el.naturalWidth===1440)).toBe(true);
    await expect.poll(()=>phone.locator("img").evaluate((el:HTMLImageElement)=>el.complete&&el.naturalWidth>0)).toBe(true);
    const [photoBox,phoneBox,visualBox,noteBox,proofBox]=await Promise.all([photo.boundingBox(),phone.boundingBox(),visual.boundingBox(),note.boundingBox(),page.locator(".lp-proof").boundingBox()]);
    if(!photoBox||!phoneBox||!visualBox||!noteBox||!proofBox) throw Error("Hero geometry missing");
    expect(Math.abs(photoBox.width/photoBox.height-1.5)).toBeLessThan(.02);
    expect(phoneBox.width/photoBox.width).toBeGreaterThanOrEqual(.24);
    expect(phoneBox.width/photoBox.width).toBeLessThanOrEqual(.28);
    expect(phoneBox.x).toBeGreaterThanOrEqual(photoBox.x);
    // The subject's face, hands and actual smartphone are on the right
    // of 42% of the uncropped source photo; the UI occupies only the left 29%.
    expect(phoneBox.x+phoneBox.width).toBeLessThan(photoBox.x+photoBox.width*.32);
    expect(phoneBox.y).toBeGreaterThan(photoBox.y+photoBox.height*.35);
    expect(phoneBox.y).toBeLessThan(photoBox.y+photoBox.height*.47);
    expect(phoneBox.y+phoneBox.height).toBeGreaterThan(photoBox.y+photoBox.height);
    expect(phoneBox.y+phoneBox.height).toBeLessThanOrEqual(visualBox.y+visualBox.height+1);
    expect(noteBox.y).toBeGreaterThanOrEqual(photoBox.y+photoBox.height-1);
    expect(noteBox.x).toBeGreaterThan(phoneBox.x+phoneBox.width);
    expect(noteBox.y+noteBox.height).toBeLessThanOrEqual(visualBox.y+visualBox.height+1);
    expect(proofBox.y).toBeGreaterThanOrEqual(visualBox.y+visualBox.height);
    expect(await caption.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
    expect(await note.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+1);
    if(width===375||width===1440){
      const screenshot=testInfo.outputPath("lp-hero-"+width+".jpg");
      await page.locator(".lp-hero").screenshot({path:screenshot,type:"jpeg",quality:78,animations:"disabled"});
      await testInfo.attach("actual-hero-"+width,{path:screenshot,contentType:"image/jpeg"});
    }
  }
});


test("LPのカメラから商品認識まで実画面で順に表示",async({page},testInfo)=>{
 await page.goto("/lp/");
 const visual=page.locator(".lp-feature-visual-register");
 const camera=visual.locator('img[src="/lp/camera.webp"]'), result=visual.locator('img[src="/lp/scan-result.webp"]'), payment=visual.locator('img[src="/lp/payment.webp"]');
 for(const width of [320,375,390,768,1024,1440]){
   await page.setViewportSize({width,height:960});
   for(const img of [camera,result,payment]){await img.scrollIntoViewIfNeeded();await expect.poll(()=>img.evaluate((el:HTMLImageElement)=>el.complete&&el.naturalWidth===780)).toBe(true);}
   const [a,b,c]=await Promise.all([camera.boundingBox(),result.boundingBox(),payment.boundingBox()]);
   if(!a||!b||!c)throw Error("camera feature geometry missing");
   expect(a.x+a.width).toBeLessThan(b.x);expect(Math.abs(a.y-b.y)).toBeLessThan(2);expect(Math.abs(a.width-b.width)).toBeLessThan(2);
   expect(c.y).toBeGreaterThan(a.y+a.height);expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+1);
   if(width===375||width===1440){const screenshot=testInfo.outputPath("lp-camera-"+width+".jpg");await visual.screenshot({path:screenshot,type:"jpeg",quality:78,animations:"disabled"});await testInfo.attach("actual-camera-"+width,{path:screenshot,contentType:"image/jpeg"});}
 }
});
