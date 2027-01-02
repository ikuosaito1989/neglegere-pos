import { readFileSync } from "node:fs";
import { expect, test, type Locator } from "@playwright/test";
import QR from "qrcode";
import { writeBarcode } from "zxing-wasm/writer";

// Trigger native lazy loading by scrolling actual images into view. Once loaded,
// retain the same DOM/decoded assets while evaluating all responsive widths.
// Re-scrolling every image at every width needlessly repaints the long LP.
async function loadVisibleImages(images:Locator){
  for(const image of await images.all()){
    await image.evaluate((el:HTMLImageElement)=>el.scrollIntoView({block:"center",behavior:"instant"}));
    await expect.poll(()=>image.evaluate((el:HTMLImageElement)=>el.complete&&el.naturalWidth>0)).toBe(true);
    await image.evaluate((el:HTMLImageElement)=>el.decode());
  }
}

test("LPの5つの価値、画像、リンク、SEOとレスポンシブ表示",async ({page})=>{
  await page.goto("/lp/");
  await expect(page.getByRole("link",{name:"利用規約"})).toHaveAttribute("href","https://neglegere.com/terms#pos");
  await expect(page.getByRole("link",{name:"プライバシーポリシー"})).toHaveAttribute("href","https://neglegere.com/privacy#pos");
  await expect(page.getByRole("heading",{level:1})).toContainText("スマホひとつで、今日からお店。");
  const title = "無料POSレジなら neglegere ぽす｜スマホで会計・値札作成・売上管理";
  await expect(page).toHaveTitle(title);
  await expect(page.locator('meta[property="og:title"]')).toHaveAttribute("content",title);
  await expect(page.locator('meta[name="twitter:title"]')).toHaveAttribute("content",title);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href","https://pos.neglegere.com/lp");
  await expect(page.locator('meta[name="viewport"]')).toHaveAttribute("content",/maximum-scale=5/);
  for(const heading of ["読み取って、すぐ会計。","値札まで、つくれる。","誰でも迷わず使える。","ひとりでも、みんなでも。"]){
    await expect(page.getByRole("heading",{name:heading})).toBeVisible();
  }
  await expect(page.locator(".lp-free")).toContainText("¥0");
  await expect(page.locator(".lp-free")).toContainText("「ぽす」の基本機能は無料");
  for (const width of [320,375,390,768,1440]) {
    await page.setViewportSize({width,height:900});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+1);
    await expect(page.getByRole("heading",{level:1})).toBeVisible();
    const cta=page.getByRole("link",{name:"無料ではじめる",exact:true}).first();
    await expect(cta).toHaveAttribute("href","/");
    const box=await cta.boundingBox();
    expect(box?.height).toBeGreaterThanOrEqual(44);
  }
  for(const img of await page.locator(".pos-lp img:not(.lp-promo-frame img)").all()){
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


test("LPのヒーローは背景を切り抜いた人物と小さく離れた実画面を配置し、スマホのCTAは画像の下",async ({page},testInfo)=>{
  await page.goto("/lp/");
  const hero=page.locator(".lp-hero"), visual=hero.locator(".lp-hero-visual"), photo=visual.locator(".lp-hero-photo"), phone=visual.locator(".lp-hero-phone"), caption=phone.locator("figcaption"), cta=hero.getByRole("link",{name:"無料ではじめる",exact:true}), lead=hero.locator(".lp-hero-lead");
  await expect(photo).toHaveAttribute("src","/lp/hero-shopkeeper-v1.webp");
  await expect(phone.locator("img")).toHaveAttribute("src","/lp/product-search-v3.webp");
  await expect(caption).toHaveText("実際のアプリ画面");
  await expect(page.locator(".lp-hero-band")).toHaveCSS("background-color","rgb(239, 233, 220)");
  for(const width of [320,375,390,670,768,1024,1440]){
    await page.setViewportSize({width,height:960});
    await expect.poll(()=>photo.evaluate((el:HTMLImageElement)=>el.complete&&el.naturalWidth===1097)).toBe(true);
    await expect.poll(()=>phone.locator("img").evaluate((el:HTMLImageElement)=>el.complete&&el.naturalWidth===780)).toBe(true);
    const [photoBox,phoneBox,visualBox,ctaBox,leadBox,proofBox,captionBox,heroBox]=await Promise.all([photo.boundingBox(),phone.boundingBox(),visual.boundingBox(),cta.boundingBox(),lead.boundingBox(),page.locator(".lp-proof").boundingBox(),caption.boundingBox(),hero.boundingBox()]);
    if(!photoBox||!phoneBox||!visualBox||!ctaBox||!leadBox||!proofBox||!captionBox||!heroBox) throw Error("Hero geometry missing");
    expect(phoneBox.width/visualBox.width).toBeGreaterThanOrEqual(.18);
    expect(phoneBox.width/visualBox.width).toBeLessThanOrEqual(.29);
    expect(phoneBox.width/photoBox.width).toBeLessThan(.45);
    expect(phoneBox.x+phoneBox.width+visualBox.width*.035).toBeLessThan(photoBox.x);
    expect(phoneBox.y).toBeGreaterThanOrEqual(visualBox.y);
    expect(phoneBox.y+phoneBox.height).toBeLessThanOrEqual(visualBox.y+visualBox.height+1);
    expect(photoBox.y+photoBox.height).toBeLessThanOrEqual(visualBox.y+visualBox.height+1);
    expect(captionBox.x).toBeGreaterThanOrEqual(0);
    expect(captionBox.x+captionBox.width).toBeLessThanOrEqual(width+1);
    expect(await caption.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
    if(width<=670){
      expect(leadBox.y+leadBox.height).toBeLessThanOrEqual(visualBox.y);
      expect(ctaBox.y).toBeGreaterThanOrEqual(visualBox.y+visualBox.height-8);
      expect(ctaBox.width).toBeGreaterThan(width-55);
      if(width<=390) expect(ctaBox.y+ctaBox.height).toBeLessThan(750);
    }else{
      expect(ctaBox.x+ctaBox.width).toBeLessThan(visualBox.x);
      expect(ctaBox.y).toBeGreaterThan(leadBox.y+leadBox.height);
    }
    expect(proofBox.y).toBeGreaterThanOrEqual(heroBox.y+heroBox.height-1);
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+1);
    if(width===375||width===1440){
      const screenshot=testInfo.outputPath("lp-hero-"+width+".jpg");
      await hero.screenshot({path:screenshot,type:"jpeg",quality:88,animations:"disabled"});
      await testInfo.attach("actual-hero-"+width,{path:screenshot,contentType:"image/jpeg"});
    }
  }
});

test("LPは利用シーンから体験、費用、安心、始め方の順に掲載する", async ({page}) => {
  await page.goto("/lp/");
  const selectors = [".lp-hero", ".lp-uses", ".lp-pain", ".lp-promo", ".lp-feature-visual-register", ".lp-qr-payment", ".lp-feature-visual-print", ".lp-feature-visual-products", ".lp-extras", ".lp-feature-team", ".lp-ai-help", ".lp-free", ".lp-start-cost", ".lp-assurance", ".lp-security", ".lp-how", ".lp-faq", ".lp-final"];
  expect(await page.evaluate(selectors => selectors.every((selector, i) => {
    const element = document.querySelector(selector);
    const previous = i ? document.querySelector(selectors[i - 1]) : null;
    return !!element && (!previous || !!(previous.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING));
  }), selectors)).toBe(true);
});

test("LPのカメラから商品認識まで実画面で順に表示",async({page},testInfo)=>{
 await page.goto("/lp/");
 const visual=page.locator(".lp-feature-visual-register");
 const camera=visual.locator('img[src="/lp/camera-v3.webp"]'), result=visual.locator('img[src="/lp/scan-result-v3.webp"]'), payment=visual.locator('img[src="/lp/payment-v3.webp"]');
 for(const width of [320,375,390,768,1024,1440]){
   await page.setViewportSize({width,height:960});
   for(const img of [camera,result,payment]){await img.scrollIntoViewIfNeeded();await expect.poll(()=>img.evaluate((el:HTMLImageElement)=>el.complete&&el.naturalWidth===780)).toBe(true);}
   const [a,b,c]=await Promise.all([camera.boundingBox(),result.boundingBox(),payment.boundingBox()]);
   if(!a||!b||!c)throw Error("camera feature geometry missing");
   if(width<=500){
     expect(b.y).toBeGreaterThan(a.y+a.height);
     expect(a.width).toBeGreaterThanOrEqual(210);
   }else{
     expect(a.x+a.width).toBeLessThan(b.x);expect(Math.abs(a.y-b.y)).toBeLessThan(2);
   }
   expect(Math.abs(a.width-b.width)).toBeLessThan(2);
   if(width>=980){
     // PCでは3枚の会計画面を同じ行で比較できる。小さい画面は従来どおり縦方向。
     expect(c.x).toBeGreaterThanOrEqual(b.x+b.width);
     expect(c.y).toBeLessThan(b.y+b.height);
   }else{
     expect(c.y).toBeGreaterThan(Math.max(a.y+a.height,b.y+b.height));
   }
   expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+1);
   if(width===375||width===1440){const screenshot=testInfo.outputPath("lp-camera-"+width+".jpg");await visual.screenshot({path:screenshot,type:"jpeg",quality:78,animations:"disabled"});await testInfo.attach("actual-camera-"+width,{path:screenshot,contentType:"image/jpeg"});}
 }
});


test("LPは上部の重複CTAを除き、栗色・生成りと実画面で機能・利用条件を伝える",async({page},testInfo)=>{
 // Six full element captures may need longer on a loaded CI renderer.
 test.setTimeout(90000);
 await page.goto("/lp/");
 await expect(page.locator(".lp-header").getByRole("link",{name:"無料ではじめる",exact:true})).toHaveCount(0);
 await expect(page.locator(".lp-hero").getByRole("link",{name:"無料ではじめる",exact:true})).toHaveCount(1);
 await expect(page.locator(".lp-hero .lp-cta")).toHaveCSS("background-color","rgb(91, 67, 45)");
 await expect(page.locator(".lp-final")).toHaveCSS("background-color","rgb(91, 67, 45)");
 await expect(page.locator(".lp-pain")).toContainText("会計が面倒だし、全部100円に…");
 await expect(page.locator(".lp-pain")).toContainText("商品をピッと読み取るだけで、合計金額を自動計算。");
 await expect(page.locator(".lp-pain")).toContainText("計算が面倒だからと、無理に値段をそろえる必要はありません。");
 await expect(page.locator(".lp-pain-person")).toHaveAttribute("src","/lp/market-seller-cutout-v1.webp");
 await expect(page.locator(".lp-pain")).toContainText("売りたい値段で売れる。");
 await expect(page.locator(".lp-features")).toContainText("新しい値札を印刷する必要はありません。");
 await expect(page.locator(".lp-features")).toContainText("登録済みの商品QR・バーコードに対応");
 await expect(page.locator(".lp-extras")).toContainText("事業者"); // FAQ also explains merchant QR provenance; card itself must name the external service condition.
 await expect(page.locator(".lp-extras")).toContainText("手書き");
 await expect(page.locator(".lp-extras")).toContainText("会計後は領収書を発行・印刷できます。");
 await expect(page.locator(".lp-assurance")).toContainText("ログインの有効期間内");
 const security=page.locator(".lp-security");
 await expect(security.getByRole("heading",{name:"会員登録不要"})).toBeVisible();
 await expect(security).toContainText("Googleログイン");
 await expect(security).toContainText("通信内容を暗号化して保護");
 await expect(security).toContainText("決済資金やクレジットカード情報を預からず");
 await expect(security).not.toContainText(/Cloudflare/i);
 await expect(security.locator(".lp-security-grid article")).toHaveCount(6);
 const extra=page.locator(".lp-extras"), cards=extra.locator(".lp-extra");
 await expect(cards).toHaveCount(3);
 await page.setViewportSize({width:320,height:960});
 const images=extra.locator("img");
 await expect(images).toHaveCount(7);
 await loadVisibleImages(images);
 for(const width of [320,375,390,768,1024,1440]){
  await page.setViewportSize({width,height:960});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+1);
  const boxes=await security.locator(".lp-security-grid article").evaluateAll(cards=>cards.map(card=>{const {x,width}=card.getBoundingClientRect();return {x,width};}));
  for(const b of boxes){expect(b.x).toBeGreaterThanOrEqual(0);expect(b.x+b.width).toBeLessThanOrEqual(width+1);}
  const assets=await images.evaluateAll(nodes=>nodes.map(node=>{const el=node as HTMLImageElement;return {src:el.getAttribute("src"),complete:el.complete,naturalWidth:el.naturalWidth,width:el.getBoundingClientRect().width};}));
  for(const asset of assets){
   expect(asset.complete&&asset.naturalWidth>0,asset.src??"missing src").toBe(true);
   expect(asset.width).toBeGreaterThan(asset.src==="/lp/cookie-cutout-v3.webp"?50:75);
  }
  if(width===375||width===1440){for(const [name,loc] of [["hero",page.locator(".lp-hero")],["pain",page.locator(".lp-pain")],["extras",extra]] as const){
   const path=testInfo.outputPath("lp-revised-"+name+"-"+width+".jpg");await loc.screenshot({path,type:"jpeg",quality:75,animations:"disabled"});await testInfo.attach("actual-"+name+"-"+width,{path,contentType:"image/jpeg"});
  }}
 }
});


test("A4の正確な枚数と実際の値札を無変形で荷札に重ねる",async({page},testInfo)=>{
 await page.goto("/lp/");
 await expect(page.locator(".lp-label-cost")).toContainText("70枚");await expect(page.locator(".lp-label-cost")).toContainText("約0.14円");await expect(page.locator(".lp-label-cost")).toContainText("10円と仮定");
 const figure=page.locator(".lp-tag-example"),scene=figure.locator(".lp-tag-scene"),label=figure.locator(".lp-tag-label");
 await expect(label).toHaveAttribute("src","/lp/horizontal.webp");
 for(const width of [320,375,390,768,1440]){
  await page.setViewportSize({width,height:960});await figure.scrollIntoViewIfNeeded();
  await expect.poll(()=>scene.evaluate((img:HTMLImageElement)=>img.complete&&img.naturalWidth===1000)).toBe(true);
  await expect.poll(()=>label.evaluate((img:HTMLImageElement)=>img.complete&&img.naturalWidth===720)).toBe(true);
  const a=(await scene.boundingBox())!,b=(await label.boundingBox())!;
  expect(Math.abs(a.width/a.height-4/3)).toBeLessThan(.01);expect(Math.abs(b.width/b.height-2)).toBeLessThan(.02);
  expect(Math.abs((b.x-a.x)/a.width-.32)).toBeLessThan(.01);expect(Math.abs((b.y-a.y)/a.height-.46)).toBeLessThan(.01);
  expect(b.x+b.width).toBeLessThan(a.x+a.width*.85);expect(b.y+b.height).toBeLessThan(a.y+a.height*.82);
  if(width===375||width===1440){const path=testInfo.outputPath("lp-revised-kraft-"+width+".jpg");await figure.screenshot({path,type:"jpeg",quality:82,animations:"disabled"});await testInfo.attach("kraft-"+width,{path,contentType:"image/jpeg"});}
 }
});

test("LPのQR決済は実画面とぽすの支払い不可の見本を表示する",async ({page},testInfo)=>{
  test.setTimeout(90000);
  await page.goto("/lp/");
  const section=page.getByRole("region",{name:/いつものQR決済も、\s*もっとスムーズに。/});
  await expect(section).toBeVisible();
  await expect(section).toContainText("入金を確認して会計完了");
  await expect(section).toContainText("ご契約の決済サービスのQR画像を登録するだけ。");
  await expect(section).not.toContainText("掲載のQRコードでは決済できません。");
  await expect(page.locator(".pos-lp")).not.toContainText(/PayPay/i);
  const actual=section.locator('.lp-qr-scene-display');
  const sample=section.locator('.lp-qr-detail img');
  const scene=section.locator('.lp-qr-scene-photo');
  await page.setViewportSize({width:320,height:960});
  const images=section.locator(".lp-qr-scene-photo,.lp-qr-scene-display,.lp-qr-detail img");
  await expect(images).toHaveCount(3);
  await loadVisibleImages(images);
  for(const width of [320,375,390,768,1024,1440]){
    await page.setViewportSize({width,height:960});
    const assets=await images.evaluateAll(nodes=>nodes.map(node=>{const el=node as HTMLImageElement,{x,width}=el.getBoundingClientRect();return {src:el.getAttribute("src"),complete:el.complete,naturalWidth:el.naturalWidth,x,width};}));
    for(const asset of assets){
      expect(asset.complete&&asset.naturalWidth>0,asset.src??"missing src").toBe(true);
      expect(asset.x).toBeGreaterThanOrEqual(0);
      expect(asset.x+asset.width).toBeLessThanOrEqual(width+1);
    }
    const b=(await sample.boundingBox())!;
    expect(Math.abs(b.width/b.height-390/844)).toBeLessThan(.02);
    const sceneBox=(await scene.boundingBox())!, screenBox=(await actual.boundingBox())!;
    expect(Math.abs((screenBox.x-sceneBox.x)/sceneBox.width-.186)).toBeLessThan(.01);
    expect(Math.abs(screenBox.width/sceneBox.width-.2265)).toBeLessThan(.01);
    expect(screenBox.y+screenBox.height).toBeLessThan(sceneBox.y+sceneBox.height);
    await expect(actual).toHaveCSS("transform","matrix(-1, 0, 0, -1, 0, 0)");
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+1);
    if(width===390||width===1440){
      const screenshot=testInfo.outputPath("lp-qr-"+width+".jpg");
      await section.screenshot({path:screenshot,type:"jpeg",quality:85,animations:"disabled"});
      await testInfo.attach("QR-payment-"+width,{path:screenshot,contentType:"image/jpeg"});
    }
  }
});

test("LP紹介動画は先頭の確認と途中再生に必要な範囲だけを返す", async ({request})=>{
  const expected = readFileSync("public/lp/pos-story-78-rev13.mp4");
  for (const file of ["cm-78-r13-16x9.mp4", "cm-78-r13-9x16.mp4", "cm-78-16x9.mp4", "cm-78-9x16.mp4", "cm-16x9.mp4", "cm-9x16.mp4"]) {
    const path = "/lp/video/" + file;
    const first = await request.get(path, {headers:{Range:"bytes=0-1"}});
    expect(first.status()).toBe(206);
    expect(first.headers()["content-type"]).toContain("video/mp4");
    expect(first.headers()["content-range"]).toMatch(/^bytes 0-1\/\d+$/);
    expect(await first.body()).toEqual(expected.subarray(0, 2));
    const size = Number(first.headers()["content-range"].split("/")[1]);
    expect(size).toBe(expected.length);
    const middle = await request.get(path, {headers:{Range:"bytes=512000-513023"}});
    expect(middle.status()).toBe(206);
    expect(middle.headers()["content-range"]).toBe("bytes 512000-513023/" + size);
    expect(await middle.body()).toEqual(expected.subarray(512000, 513024));
  }
});

test("LP紹介動画はスマホでも横版、自動再生は表示中のみ、音声は初期ミュート", async ({page}) => {
  const requests:string[]=[];
  page.on("request",r=>{if(r.url().includes("/lp/video/")&&r.url().endsWith(".mp4"))requests.push(r.url());});
  await page.setViewportSize({width:375,height:844});
  await page.goto("/lp/");
  const frame=page.locator(".lp-promo-frame");
  await expect(frame.locator("picture img")).toBeAttached();
  expect(requests).toHaveLength(0);
  await frame.scrollIntoViewIfNeeded();
  const video=frame.locator("video");
  await expect(video).toHaveAttribute("src","/lp/video/cm-78-r13-9x16.mp4");
  await expect.poll(()=>video.evaluate((el:HTMLVideoElement)=>el.readyState>=2)).toBe(true);
  await expect(page.locator("#lp-promo-title")).toContainText("約1分でわかる");
  await expect(page.locator(".lp-promo-caption")).toContainText("1分18秒");
  await expect(video).toHaveAttribute("poster","/lp/video/cm-78-9x16.webp");
  expect(await video.evaluate((el:HTMLVideoElement)=>el.duration)).toBeCloseTo(78,1);
  expect(await video.evaluate((el:HTMLVideoElement)=>[el.videoWidth,el.videoHeight])).toEqual([1920,1080]);
  await expect(video).toHaveCSS("object-fit","contain");
  await expect(page.locator(".lp-promo-caption a")).toHaveAttribute("href","/lp/video/cm-78-r13-9x16.mp4");
  await expect.poll(()=>video.evaluate((el:HTMLVideoElement)=>!el.paused&&el.currentTime>0)).toBe(true);
  expect(await video.evaluate((el:HTMLVideoElement)=>el.muted&&el.playsInline&&el.controls)).toBe(true);
  expect(requests.every(url=>url.endsWith("cm-78-r13-9x16.mp4"))).toBe(true);
  await page.evaluate(()=>window.scrollTo(0,0));
  await expect.poll(()=>video.evaluate((el:HTMLVideoElement)=>el.paused)).toBe(true);
  await frame.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  expect(await video.evaluate((el:HTMLVideoElement)=>el.paused)).toBe(true);
});

test("動きを減らす設定では手動再生、PCでは横版だけを取得", async ({page}) => {
  await page.setViewportSize({width:1440,height:960});
  await page.emulateMedia({reducedMotion:"reduce"});
  const requests:string[]=[];
  page.on("request",r=>{if(r.url().includes("/lp/video/")&&r.url().endsWith(".mp4"))requests.push(r.url());});
  await page.goto("/lp/");
  const frame=page.locator(".lp-promo-frame");
  await frame.scrollIntoViewIfNeeded();
  await expect(frame.locator("picture img")).toBeVisible();
  await expect.poll(()=>frame.locator("img").evaluate((el:HTMLImageElement)=>el.complete&&el.naturalWidth===1280)).toBe(true);
  expect(requests).toHaveLength(0);
  await frame.getByRole("button",{name:"紹介動画を再生"}).click();
  const video=frame.locator("video");
  await expect(video).toHaveAttribute("src","/lp/video/cm-78-r13-16x9.mp4");
  await expect.poll(()=>video.evaluate((el:HTMLVideoElement)=>!el.paused&&el.currentTime>0)).toBe(true);
  expect(await video.evaluate((el:HTMLVideoElement)=>el.duration)).toBeCloseTo(78,1);
  await expect(page.locator(".lp-promo-caption a")).toHaveAttribute("href","/lp/video/cm-78-r13-16x9.mp4");
  expect(requests.every(url=>url.endsWith("cm-78-r13-16x9.mp4"))).toBe(true);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(1441);
});

test("LPのカメラ体験は実WASMでQRとJANを読み、結果以外を保存しない", async ({page}) => {
  const { image } = await writeBarcode("4902102072618", { format: "EAN13", scale: 5, addQuietZones: true });
  if (!image) throw Error("missing barcode fixture");
  const qrText = "https://example.invalid/private-demo";
  const qr = await QR.toDataURL(qrText);
  const bar = "data:image/png;base64," + Buffer.from(await image.arrayBuffer()).toString("base64");
  const outgoing: string[] = [];
  page.on("request", request => outgoing.push(request.method()+" "+request.url()));
  await page.addInitScript(({qr,bar})=>{
    const streams:MediaStream[]=[];
    const getUserMedia=async()=>{
      const img=new Image();
      const isQR=streams.length===0; img.src=isQR?qr:bar; await img.decode();
      const canvas=document.createElement("canvas");canvas.width=780;canvas.height=1688;
      const ctx=canvas.getContext("2d")!;
      function draw(){
        ctx.fillStyle="white";ctx.fillRect(0,0,780,1688);
        if(isQR)ctx.drawImage(img,270,555,240,240);
        else ctx.drawImage(img,170,610,440,130);
      }
      draw();const stream=canvas.captureStream(15);streams.push(stream);
      const timer=setInterval(()=>{if(stream.getTracks().some(t=>t.readyState==="live"))draw();else clearInterval(timer)},50);
      return stream;
    };
    Object.defineProperty(navigator,"mediaDevices",{value:{getUserMedia},configurable:true});
    Object.defineProperty(window,"scanDemoStreams",{value:streams});
  },{qr,bar});
  await page.goto("/lp/");
  const section=page.getByRole("region",{name:"スマホで、ピッ。"});
  const states=()=>page.evaluate(()=>((window as unknown as {scanDemoStreams:MediaStream[]}).scanDemoStreams).map(s=>s.getTracks().map(t=>t.readyState)));
  await section.scrollIntoViewIfNeeded();
  await expect(section.locator(".lp-scan-camera")).not.toBeVisible();
  expect(await states()).toEqual([]);
  await section.getByRole("button",{name:"カメラで試す"}).click();
  await expect(section.getByRole("status")).toContainText("読み取り成功！");
  await expect(section.locator(".lp-scan-result bdi")).toHaveText(qrText);
  await expect(section.locator(".lp-scan-result a")).toHaveCount(0);
  expect(await states()).toEqual([["ended"]]);
  await section.getByRole("button",{name:"もう1点読み取る"}).click();
  await expect(section.locator(".lp-scan-result bdi")).toHaveText("4902102072618");
  expect(await states()).toEqual([["ended"],["ended"]]);
  await expect(section.locator(".lp-trial-total")).toContainText("¥600");
  expect(outgoing.some(url=>url.includes("private-demo")||url.includes("4902102072618")||url.startsWith("POST "))).toBe(false);
  await expect(section).toContainText("商品や売上には保存されません");
  expect(await page.evaluate(async()=>await indexedDB.databases())).toEqual([]);
  for (const width of [320,375,390,768,1440]) {
    await page.setViewportSize({width,height:900});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+1);
  }
});

test("LPのカメラ体験は権限待ち中でも停止し、遅れて取得したトラックも開放する", async ({page}) => {
  await page.addInitScript(()=>{
    let resolveCamera:(stream:MediaStream)=>void;
    const canvas=document.createElement("canvas");canvas.width=960;canvas.height=540;
    const ctx=canvas.getContext("2d")!;ctx.fillRect(0,0,960,540);
    Object.defineProperty(navigator,"mediaDevices",{value:{getUserMedia:()=>new Promise<MediaStream>(resolve=>{resolveCamera=resolve})},configurable:true});
    Object.defineProperty(window,"lateCamera",{value:()=>{
      const stream=canvas.captureStream(10);resolveCamera(stream);return stream;
    }});
  });
  await page.goto("/lp/");
  const section=page.getByRole("region",{name:"スマホで、ピッ。"});
  await section.getByRole("button",{name:"カメラで試す"}).click();
  await expect(section.getByRole("button",{name:"カメラを停止"})).toBeVisible();
  await section.getByRole("button",{name:"カメラを停止"}).click();
  await expect(section.getByRole("button",{name:"カメラで試す"})).toBeVisible();
  expect(await page.evaluate(async()=>{
    const stream=(window as unknown as {lateCamera:()=>MediaStream}).lateCamera();
    await new Promise(resolve=>setTimeout(resolve,50));
    return stream.getTracks().map(t=>t.readyState);
  })).toEqual(["ended"]);
  await expect(section.locator("video")).toBeHidden();
});

test("LPのカメラ拒否は再試行可能で勝手に成功表示しない",async({page})=>{
  await page.addInitScript(()=>{
    Object.defineProperty(navigator,"mediaDevices",{value:{getUserMedia:()=>Promise.reject(new DOMException("denied","NotAllowedError"))},configurable:true});
  });
  await page.goto("/lp/");
  const section=page.getByRole("region",{name:"スマホで、ピッ。"});
  await section.getByRole("button",{name:"カメラで試す"}).click();
  await expect(section.getByRole("alert")).toContainText("カメラの使用が許可されていません");
  await expect(section.getByRole("button",{name:"カメラで試す"})).toBeEnabled();
  await expect(section.locator(".lp-scan-result")).toHaveCount(0);
});

test("LPの体験カメラは全画面で、ブラウザの戻る操作で停止する",async({page})=>{
  await page.addInitScript(()=>{
    Object.defineProperty(navigator,"mediaDevices",{value:{getUserMedia:async()=>{
      const canvas=document.createElement("canvas");canvas.width=960;canvas.height=540;
      const ctx=canvas.getContext("2d")!;ctx.fillStyle="white";ctx.fillRect(0,0,960,540);
      const stream=canvas.captureStream(10);
      // A real camera supplies frames after capture starts. Keep the fixture
      // producing frames as well, even when CI schedules video.play later.
      const frames=setInterval(()=>{
        if(stream.getVideoTracks()[0]?.readyState!=="live"){clearInterval(frames);return;}
        ctx.fillRect(0,0,960,540);
      },100);
      Object.defineProperty(window,"activeDemoStream",{value:stream,configurable:true});
      return stream;
    }},configurable:true});
  });
  await page.goto("/lp/");
  const section=page.getByRole("region",{name:"スマホで、ピッ。"});
  await section.getByRole("button",{name:"カメラで試す"}).click();
  const camera=page.getByRole("dialog",{name:"スキャン体験"});
  await expect(camera).toBeVisible();
  async function assertFullscreen(){
    // The full-screen scanner must not inherit the generic dialog rise.
    await expect(camera).toHaveCSS("animation-name","none");
    const box=await camera.boundingBox();
    expect(box).not.toBeNull();
    // Chromium's transformed geometry can differ at floating-point precision;
    // require less than 0.005 CSS pixels of deviation (not whole-pixel rounding).
    expect(box!.x).toBeCloseTo(0,2);
    expect(box!.y).toBeCloseTo(0,2);
    expect(box!.width).toBeCloseTo(390,2);
    expect(box!.height).toBeCloseTo(844,2);
  }
  await assertFullscreen();
  // This checks camera lifecycle and geometry, not an encoding-speed budget.
  await expect(section.locator("video")).toHaveAttribute("data-camera-ready","",{timeout:15000});
  await assertFullscreen();
  await page.goBack();
  await expect(camera).not.toBeVisible();
  await expect(section.getByRole("button",{name:"カメラで試す"})).toBeVisible();
  expect(await page.evaluate(()=>(window as unknown as {activeDemoStream:MediaStream}).activeDemoStream.getTracks().map(t=>t.readyState))).toEqual(["ended"]);
  await expect(section.locator(".lp-scan-result")).toHaveCount(0);
});

test("AIヘルプの実画面と条件をLPに表示",async ({page}) => {
  await page.goto("/lp/");
  const panel = page.locator(".lp-ai-help");
  await expect(page.locator(".lp-footer nav")).toHaveCSS("position","static");
  await expect(page.locator(".lp-footer nav")).toHaveCSS("pointer-events","auto");
  await expect(panel.getByRole("heading", {name:/お店のことも、.*AIに聞くだけ。/})).toBeVisible();
  await expect(panel).toContainText("ログイン後、無料で1日10問");
  await expect(panel).toContainText("昨日の昼の返品は？");
  await expect(panel).toContainText("今月一番売れた商品は？");
  await expect(page.locator(".lp-platforms")).toContainText("提供予定");
  await expect(page.locator(".lp-steps img").nth(1)).toHaveAttribute("src","/lp/new-product-v4.webp");
  const screenshot = panel.locator("img");
  await screenshot.scrollIntoViewIfNeeded();
  await expect.poll(()=>screenshot.evaluate((el:HTMLImageElement)=>el.complete&&el.naturalWidth===780)).toBe(true);
  for (const width of [320,375,768,1440]) {
    await page.setViewportSize({width,height:900});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+1);
    const [img, block] = await Promise.all([screenshot.boundingBox(), panel.boundingBox()]);
    expect(img!.width).toBeLessThan(block!.width*.65);
  }
});


test("商品背景の単色・任意画像・テンプレートと実際の編集画面を表示",async({page})=>{
  await page.goto("/lp/");
  const panel=page.locator(".lp-photo-custom");
  for(const name of ["単色","好きな画像","テンプレート"]) await expect(panel.getByText(name,{exact:true})).toBeVisible();
  await expect(panel.locator(".lp-bg-example img")).toHaveCount(3);
  await expect(panel.locator('img[src="/lp/product-photo-v4.webp"]')).toBeVisible();
  for (const width of [320,390,768,1440]) {
    await page.setViewportSize({width,height:900});
    expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+1);
    const boxes=await panel.locator(".lp-bg-example").evaluateAll(els=>els.map(el=>el.getBoundingClientRect().width));
    expect(boxes.every(w=>w>50)).toBe(true);
  }
});

test("掲載スキャン実画面の大きなQRを青い枠の範囲から実際に読み取れる",async({page})=>{
  await page.goto("/lp/");
  const camera=page.locator('.lp-register-pair img[src="/lp/camera-v3.webp"]');
  await camera.scrollIntoViewIfNeeded();
  await expect.poll(()=>camera.evaluate((el:HTMLImageElement)=>el.complete&&el.naturalWidth===780)).toBe(true);
  const decoded=await camera.evaluate(async (el:HTMLImageElement)=>{
    // The capture is a 2x 390×844 real register screen. Its visible
    // 4:3 guide measured x=31.2,y=214.75,w=327.59,h=245.69 CSS pixels.
    const canvas=document.createElement("canvas");canvas.width=656;canvas.height=492;
    const ctx=canvas.getContext("2d")!;
    ctx.drawImage(el,62,429,656,492,0,0,656,492);
    const data=ctx.getImageData(0,0,656,492);
    const worker=new Worker("/reader.js");
    return new Promise<{code?:string,bounds?:{left:string;top:string;width:string;height:string}}>((resolve,reject)=>{
      const timer=setTimeout(()=>{worker.terminate();reject(Error("QR reader timeout"));},10000);
      worker.onmessage=e=>{clearTimeout(timer);worker.terminate();resolve(e.data);};
      worker.onerror=()=>{clearTimeout(timer);worker.terminate();reject(Error("QR reader failed"));};
      worker.postMessage(data,[data.data.buffer]);
    });
  });
  expect(decoded.code).toBe("P974ACBDCA24ADEF2");
  const box=decoded.bounds!;
  expect(parseFloat(box.width)).toBeGreaterThan(20);
  expect(parseFloat(box.left)).toBeGreaterThan(0);
  expect(parseFloat(box.top)).toBeGreaterThan(0);
  expect(parseFloat(box.left)+parseFloat(box.width)).toBeLessThan(100);
  expect(parseFloat(box.top)+parseFloat(box.height)).toBeLessThan(100);
});

test("LPの最後の写真は高精細でモバイル・PCの画面内に収まる", async ({page},testInfo)=>{
  await page.goto("/lp/");
  const photo=page.locator(".lp-final-photo");
  await expect(photo).toHaveAttribute("src","/lp/cta-scene-v2.webp");
  for(const width of [375,1440]){
    await page.setViewportSize({width,height:900});
    await photo.scrollIntoViewIfNeeded();
    await expect.poll(()=>photo.evaluate((el:HTMLImageElement)=>el.complete&&el.naturalWidth===1536&&el.naturalHeight===1024)).toBe(true);
    const bounds=await photo.boundingBox();
    expect(bounds!.width).toBeLessThanOrEqual(width);
    expect(bounds!.width).toBeLessThanOrEqual(660);
    expect(1536/bounds!.width).toBeGreaterThanOrEqual(2);
    expect(Math.abs(bounds!.width/bounds!.height-1.5)).toBeLessThan(0.01);
    const path=testInfo.outputPath("lp-final-photo-"+width+".png");
    await photo.screenshot({path,animations:"disabled"});
    await testInfo.attach("actual-final-photo-"+width,{path,contentType:"image/png"});
  }
});

test("LPの初年度予算試算は仮定の条件とCSV移行を示す", async ({page},testInfo)=>{
  await page.goto("/lp/");
  const cost=page.locator("#cost"), card=cost.locator(".lp-start-cost-card");
  await expect(cost.getByRole("heading",{name:/まずは、売ることに\s*お金を使おう。/})).toBeVisible();
  await expect(card).toContainText("0円");
  await expect(card).toContainText("480,000円");
  await expect(card).toContainText("30万円");
  await expect(card).toContainText("1.5万円");
  await expect(card).toContainText("約50万円");
  await expect(card).toContainText("専用レジ導入（仮定）");
  await expect(card).toContainText("導入から1年間の予算シミュレーション");
  await expect(cost).toContainText("商品・売上データをCSV出力");
  await expect(cost).toContainText("仮定の予算による試算");
  await expect(cost).not.toContainText("スマレジ");
  const fee=cost.locator(".lp-fee-card"), csv=cost.locator(".lp-accounting-flow");
  await expect(fee).toContainText("月100万円");
  await expect(fee).toContainText("32,500円");
  await expect(fee).toContainText("19,778円");
  await expect(fee).toContainText("152,664");
  await expect(fee).toContainText("12,722円");
  await expect(csv).toContainText("仕訳CSV");
  await expect(csv).toContainText("マネーフォワード クラウド");
  await expect(csv).toContainText("freee会計");
  await expect(csv).toContainText("弥生会計");
  await expect(csv).toContainText("自動連携ではありません。");
  // Do not conflate the hypothetical dedicated-register cost with competitors.
  await expect(card.locator('a[href*="smaregi.jp"]')).toHaveCount(0);
  await expect(cost.locator('.lp-comparison-details a')).toHaveCount(0);
  for(const width of [320,375,768,1440]){
    await page.setViewportSize({width,height:900});
    await cost.scrollIntoViewIfNeeded();
    const box=await card.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x+box!.width).toBeLessThanOrEqual(width+1);
    expect(await cost.evaluate(el=>el.scrollWidth)).toBeLessThanOrEqual(width+1);
    for(const row of await card.locator(".lp-start-cost-row").all()){
      const label=await row.locator("dt").boundingBox(), price=await row.locator(".lp-start-cost-amount").boundingBox();
      expect(label!.x+label!.width).toBeLessThanOrEqual(price!.x);
    }
    if(width===375||width===1440){
      const path=testInfo.outputPath("lp-start-cost-"+width+".png");
      await cost.screenshot({path,animations:"disabled"});await testInfo.attach("actual-start-cost-"+width,{path,contentType:"image/png"});
    }
  }
});

test("LPの重複した補足・規格名・特定企業の費用比較を省略する", async ({page})=>{
  await page.goto("/lp/");
  const lp=page.locator(".pos-lp");
  for(const text of [
    "JAN・EAN・UPC", "QR・JAN対応", "カメラは読み取り成功時や画面を離れた時に停止します。",
    "実際の操作画面（サンプル店舗）", "共有店舗のスタッフ・招待画面（サンプル・抜粋）",
    "掲載のQRコードでは決済できません。", "背景変更には通信が必要です。",
    "実際のAIヘルプ画面（回答イメージ）", "出典：比較対象の公式料金・導入費用例",
    "某POSレジ", "端末内のデータは定期的なバックアップをおすすめします。"
  ]) await expect(lp).not.toContainText(text);
  await expect(lp.locator(".lp-qr-payment")).toContainText("ご契約の決済サービス");
  await expect(lp.locator("#cost")).toContainText("仮定の予算による試算");
});

test("LPサンプルで商品を追加し、会計を体験してリセットできる",async({page})=>{
  await page.addInitScript(()=>{
    Object.defineProperty(navigator.mediaDevices,"getUserMedia",{value:()=>{throw Error("sample must not open camera");}});
  });
  await page.goto("/lp/");
  const demo=page.locator(".lp-scan-demo");
  const cart=demo.locator(".lp-trial-cart");
  await demo.getByRole("button",{name:"サンプルで試す（カメラ不要）"}).click();
  await expect(cart).toContainText("ミニトート");
  await expect(cart.locator(".lp-trial-total")).toContainText("¥900");
  await demo.getByRole("button",{name:"サンプルを追加（カメラ不要）"}).click();
  await expect(cart).toContainText("焼き菓子");
  await expect(cart.locator(".lp-trial-total")).toContainText("¥1,200");
  await demo.getByRole("button",{name:"体験会計を完了する"}).click();
  await expect(demo.getByRole("status")).toContainText("体験会計が完了しました！");
  await demo.getByRole("button",{name:"リセットしてもう一度"}).click();
  await expect(cart.locator(".lp-trial-total")).toContainText("¥0");
  await expect(demo.getByRole("button",{name:"サンプルで試す（カメラ不要）"})).toBeVisible();
});
