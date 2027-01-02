import {test,expect,type Page,type BrowserContext} from "@playwright/test";
import {skipOptionalCashOpening} from "./support/cash-opening";
test.beforeEach(async({page,context})=>{await skipOptionalCashOpening(page);context.on("page",p=>void skipOptionalCashOpening(p));});
const button=(page:Page,name:string)=>page.getByRole("button",{name,exact:true});
const manualLink=(page:Page)=>page.getByRole("link",{name:"操作マニュアル",exact:true});
const guide=(page:Page)=>page.getByRole("dialog",{name:"操作マニュアル",exact:true});
const scroll=(page:Page)=>page.evaluate(()=>document.documentElement.hasAttribute("data-ios-standalone")?document.querySelector("body > main")?.scrollTop??0:window.scrollY);
const atRoot=(page:Page)=>expect(guide(page).getByRole("heading",{name:"機能別ガイド"})).toBeVisible();
const origin=process.env.POS_URL||"http://localhost:3000";
type SlideSample={opacity:string;background:string;x:number;width:number;height:number;viewportWidth:number;viewportHeight:number;retained:boolean;tab:string|null};
type SlideProbe={
 frames:Array<{transform?:string;opacity?:string|number}>;
 duration:number;
 samples:SlideSample[];
 sought:SlideSample[];
};

for(const mode of [
 {name:"PC・明るい画面",width:1280,height:800,mobile:false,ios:false,android:false,dark:false,reduced:false},
 {name:"SEホーム画面・ダーク",width:375,height:667,mobile:true,ios:true,android:false,dark:true,reduced:false},
 {name:"Android PWA・動きを減らす",width:390,height:844,mobile:true,ios:false,android:true,dark:false,reduced:true},
]) test("マニュアルの連続往復・直リンク・履歴・元の設定を保持する "+mode.name,async({browser},testInfo)=>{
 test.setTimeout(90000);
 const context=await browser.newContext({
   viewport:{width:mode.width,height:mode.height},isMobile:mode.mobile,hasTouch:mode.mobile,
   colorScheme:mode.dark?"dark":"light",reducedMotion:mode.reduced?"reduce":"no-preference",
 });
 const page=await context.newPage();
 await page.addInitScript(({ios,android})=>{
  if(ios)Object.defineProperty(navigator,"standalone",{get:()=>true});
  if(android){
   const media=window.matchMedia.bind(window);
   window.matchMedia=query=>query==="(display-mode: standalone)"?media("(min-width: 0px)"):media(query);
  }
  const calls:SlideProbe[]=[];
  Object.defineProperty(window,"manualSlides",{value:calls});
  const animate=Element.prototype.animate;
  Element.prototype.animate=function(frames,options){
    const animation=animate.call(this,frames,options);
    if(this instanceof HTMLDialogElement&&this.classList.contains("pos-manual-dialog")){
      // Motion uses property-indexed keyframes. Inspect the browser's actual
      // resolved effect, not the old raw array-shaped arguments to animate().
      const effect=animation.effect as KeyframeEffect;
      const slide:SlideProbe={frames:effect.getKeyframes().map(frame=>({transform:frame.transform as string|undefined,opacity:frame.opacity as string|number|undefined})),
        duration:Number(effect.getComputedTiming().duration),samples:[],sought:[]};
      calls.push(slide);
      const node=this,previous=document.querySelector("body > main");
      function read():SlideSample{
        const style=getComputedStyle(node),r=node.getBoundingClientRect();
        return {opacity:style.opacity,background:style.backgroundColor,x:r.x,width:r.width,height:r.height,
          viewportWidth:innerWidth,viewportHeight:innerHeight,
          retained:!!previous&&previous.isConnected&&previous===document.querySelector("body > main"),tab:previous?.getAttribute("aria-label")??null};
      }
      // A busy CI worker can miss the entire short (260ms) interval between
      // requestAnimationFrame callbacks. Seek the actual native Motion effect
      // synchronously, read the browser's interpolated geometry at five exact
      // times, then restore playback before returning to application code.
      // This verifies the real effect, not a synthetic motion formula.
      const originalTime=animation.currentTime,wasPlaying=animation.playState==="running";
      animation.pause();
      try{
        for(const progress of [0,.25,.5,.75,1]){
          animation.currentTime=slide.duration*progress;
          slide.sought.push(read());
        }
      }finally{
        animation.currentTime=originalTime??0;
        if(wasPlaying)animation.play();
      }
      // Keep the independent real-time trace for every frame the compositor
      // schedules during normal playback, including interruption and close.
      function sample(){
        if(!node.open||!node.isConnected)return;
        slide.samples.push(read());
        if(animation.pending||animation.playState==="running")requestAnimationFrame(sample);
      }
      sample();
    }
    return animation;
  };
 },{ios:mode.ios,android:mode.android});
 try{
  await page.goto(origin);
  await button(page,"商品").click();
  await button(page,"商品を登録").click();
  await page.getByLabel("商品名",{exact:true}).fill("架空マニュアル商品");
  await page.getByLabel("価格（円）").fill("120");
  await button(page,"保存する").click();
  await button(page,"レジ").click();
  const quick=page.getByRole("group",{name:"売れ筋商品"}).getByRole("button").first();
  await quick.click();
  await expect(page.getByRole("region",{name:"カート"})).toContainText("架空マニュアル商品");
  await button(page,"設定").click();
  await manualLink(page).scrollIntoViewIfNeeded();
  // Playwright may scroll a link clear of the fixed bottom menu while
  // dispatching its click. Measure the actual user's position at click time.
  await manualLink(page).evaluate(el=>el.addEventListener("click",()=>{
    const y=document.documentElement.hasAttribute("data-ios-standalone")?document.querySelector("body > main")?.scrollTop??0:window.scrollY;
    Object.defineProperty(window,"manualOpeningScroll",{value:y,configurable:true});
  },{capture:true,once:true}));
  await expect(manualLink(page)).toHaveAttribute("href","/manual");
  await manualLink(page).click();
  await atRoot(page);
  const before=await page.evaluate(()=> (window as unknown as {manualOpeningScroll:number}).manualOpeningScroll);
  expect(before).toBeGreaterThan(0);
  await page.screenshot({animations:"disabled",path:testInfo.outputPath("manual-overlay-"+mode.width+".png")});
  await expect(page.locator("html")).toHaveAttribute("data-theme",mode.dark?"dark":"light");
  expect(new URL(page.url()).pathname).toBe("/");
  await expect(guide(page)).toHaveCSS("opacity","1");
  expect(await guide(page).evaluate(node=>{const r=node.getBoundingClientRect();return r.width>=window.innerWidth-1&&r.height>=window.innerHeight-1})).toBe(true);
  const category=guide(page).getByRole("link",{name:/商品 登録・在庫/});
  await expect(category).toHaveAttribute("href","/manual#category=products");
  await category.click();
  await expect(guide(page).getByRole("heading",{name:"商品",exact:true})).toBeVisible();
  const q=guide(page).getByRole("searchbox",{name:"機能名・操作で検索"});
  await q.fill("CSV");
  const article=guide(page).getByRole("link",{name:/商品CSVを一括で取り込む/});
  // Wait for the actual search results, not the matching article from the
  // preceding category list. Locator.click scrolls and retries if a deferred
  // result replaces the DOM before actionability is reached.
  await expect(guide(page).getByRole("heading",{name:/検索結果/})).toBeVisible();
  await expect(guide(page).locator("[data-back-retained-front] .search-focus-results")).not.toHaveAttribute("aria-busy","true");
  await article.click();
  await expect(guide(page).getByRole("heading",{name:"商品CSVを一括で取り込む"})).toBeVisible();
  await page.goBack();await expect(q).toHaveValue("CSV");
  await page.goBack();await atRoot(page);
  await guide(page).getByRole("link",{name:"戻る",exact:true}).click();
  await expect(guide(page)).not.toBeVisible();
  await expect(button(page,"設定")).toHaveAttribute("aria-current","true");
  await expect.poll(async()=>Math.abs((await scroll(page))-before)).toBeLessThan(8);
  for(let i=0;i<2;i++){
    await manualLink(page).click();await atRoot(page);await page.goBack();await expect(guide(page)).not.toBeVisible();
    await expect(button(page,"設定")).toHaveAttribute("aria-current","true");
  }
  await page.goForward();await atRoot(page);await page.goBack();await expect(guide(page)).not.toBeVisible();
  const slides=await page.evaluate(()=> (window as unknown as {manualSlides:SlideProbe[]}).manualSlides);
  await testInfo.attach("manual-motion-frames",{body:JSON.stringify(slides),contentType:"application/json"});
  if(mode.reduced)expect(slides).toHaveLength(0);
  else {
   // The transform-only Motion effect must keep the opaque CSS surface;
   // any explicitly animated opacity must still be exactly 1.
   const normalize=(value?:string)=>value?.replace(/\s+/g,"").replace(/(?<=[(,])0px(?=[,)])/g,"0");
   expect(slides.length).toBeGreaterThanOrEqual(2);
   for(const slide of slides){
     expect(slide.frames).toHaveLength(2);
     expect(slide.duration).toBe(260);
     expect(slide.frames.every(f=>f.opacity===undefined||Number(f.opacity)===1)).toBe(true);
     expect(slide.samples.length).toBeGreaterThan(0);
     expect(slide.sought).toHaveLength(5);
     expect([...slide.samples,...slide.sought].every(f=>f.opacity==="1"&&f.background===slide.samples[0].background&&
       /^rgb\(/.test(f.background)&&f.retained&&f.tab==="設定"&&
       f.width>=f.viewportWidth-1&&f.height>=f.viewportHeight-1)).toBe(true);
   }
   const entered=slides.filter(s=>normalize(s.frames[0].transform)==="translate3d(100%,0,0)"&&normalize(s.frames[1].transform)==="translate3d(0,0,0)");
   // A resolved pixel endpoint and a percentage endpoint are equivalent
   // only if the actual full-width panel reaches the viewport's right edge.
   // Classify exit by the real sought effect geometry, not CSS serialization.
   const exited=slides.filter(s=>s.sought[4].x>=s.sought[4].viewportWidth-1);
   expect(entered.length).toBeGreaterThan(0);
   expect(exited.length).toBeGreaterThan(0);
   expect(entered.length+exited.length).toBe(slides.length);
   // Exact-time browser samples must cover the whole opaque translation
   // with ordered geometry and genuine intermediate positions. Rapid back
   // may start mid-entry, but at least one ordinary exit must traverse the
   // whole viewport from its resting position; every exit reaches the edge.
   const mid=(s:SlideProbe)=>s.sought.slice(1,-1).every(f=>f.x>1&&f.x<f.viewportWidth-1);
   for(const slide of entered){
     expect(slide.sought[0].x).toBeGreaterThanOrEqual(slide.sought[0].viewportWidth-1);
     expect(Math.abs(slide.sought[4].x)).toBeLessThanOrEqual(1);
     expect(slide.sought.every((f,i)=>!i||f.x<=slide.sought[i-1].x+1)).toBe(true);
     expect(mid(slide)).toBe(true);
   }
   for(const slide of exited){
     expect(slide.sought[4].x).toBeGreaterThanOrEqual(slide.sought[4].viewportWidth-1);
     expect(slide.sought.every((f,i)=>!i||f.x>=slide.sought[i-1].x-1)).toBe(true);
   }
   expect(exited.some(slide=>Math.abs(slide.sought[0].x)<=1&&mid(slide))).toBe(true);
  }
  await button(page,"レジ").click();
  await expect(page.getByRole("region",{name:"カート"})).toContainText("架空マニュアル商品");
  // Independent deep link remains a real page.
  const direct=await context.newPage();
  await direct.goto(origin+"/manual#article=new-product");
  await expect(direct.getByRole("heading",{name:"操作手順"})).toBeVisible();
  expect(new URL(direct.url()).pathname).toBe("/manual");
 }finally{await context.close();}
});

async function fixture(page:Page,context:BrowserContext){
 const store={id:crypto.randomUUID(),name:"架空マニュアル店舗",role:"owner"};
 const product={id:"P0000000000000001",productNumber:10001,name:"架空共有商品",price:100,stock:10,category:"",taxRate:0,createdAt:1,updatedAt:1};
 let reachable=true,expired=false,readCount=0,accountCount=0,writes=0,holdNext=false,held=false;
 let holdCheckoutNext=false,checkoutHeld=false;
 const checkoutIds:string[]=[];
 const accepted=new Map<string,{id:string;createdAt:number;updatedAt:number;total:number;paid:number;discount:number;method:string;void:boolean}>();
 let release:()=>void=()=>{},releaseCheckout:()=>void=()=>{};
 await page.addInitScript(id=>{Object.defineProperty(navigator,"standalone",{get:()=>true});localStorage.setItem("pos.remote",id);if(!localStorage.getItem("pos.session"))localStorage.setItem("pos.session","a".repeat(64));},store.id);
 const headers={"access-control-allow-origin":"*","access-control-allow-headers":"authorization, content-type","access-control-allow-methods":"POST, OPTIONS"};
 await context.route("https://neglegere.com/api/pos",async route=>{
  if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers});
  const{action,store:target,payload}=route.request().postDataJSON();
  expect(target).toBe(store.id);
  if(!reachable)return route.abort("failed");
  if(action==="account"){
    accountCount++;
    if(expired)return route.fulfill({status:401,headers,json:{error:"ログインまたは再招待が必要です"}});
    return route.fulfill({headers,json:{owner:store.role==="owner",stores:[store],members:[],invitations:[],offlineCheckout:true,cashClosing:true}});
  }
  if(action==="read"){
    readCount++;
    if(holdNext){holdNext=false;held=true;await new Promise<void>(resolve=>release=resolve);return route.abort("aborted");}
    const issuedAt=Date.now();
    return route.fulfill({headers,json:{role:store.role,version:1,offlineGrant:{actor:"manual-fixture",issuedAt,expiresAt:issuedAt+600000,proofs:{[product.id]:"signed"}},data:{products:[product],sales:[...accepted.values()],saleItems:[],categories:[],productImages:[],paymentQrs:[],cashSessions:[],cashMovements:[]}}});
  }
  writes++;
  if(action==="checkout"){
    checkoutIds.push(payload.id);
    if(!accepted.has(payload.id))accepted.set(payload.id,{id:payload.id,createdAt:Date.now(),updatedAt:Date.now(),total:100-payload.discount,paid:payload.paid,discount:payload.discount,method:payload.method,void:false});
    // The server has accepted the UUID, but the suspended browser may lose
    // that acknowledgement. The next attempt must use the same UUID.
    if(holdCheckoutNext){holdCheckoutNext=false;checkoutHeld=true;await new Promise<void>(resolve=>releaseCheckout=resolve);return route.abort("aborted");}
  }
  return route.fulfill({headers,json:{}});
 });
 return {store,counts:()=>({readCount,accountCount,writes}),hold:()=>{holdNext=true;held=false},held:()=>held,release:()=>release(),reachable:(v:boolean)=>{reachable=v},expire:()=>{expired=true},
   holdCheckout:()=>{holdCheckoutNext=true;checkoutHeld=false},checkoutHeld:()=>checkoutHeld,releaseCheckout:()=>releaseCheckout(),checkoutIds:()=>checkoutIds.slice(),accepted:()=>accepted.size};
}

test("共有店舗：ページ離脱の中断・BFCache復帰・Web Locks中断は誤オフラインにせず、本物の切断・権限失効は維持",async({page,context})=>{
 test.setTimeout(90000);
 const f=await fixture(page,context);
 await page.goto("/");
 await expect(page.locator(".shop-select")).toContainText(f.store.name,{timeout:20000});
 await page.getByRole("group",{name:"売れ筋商品"}).getByRole("button").first().click();
 await expect(page.getByRole("region",{name:"カート"})).toContainText("架空共有商品");
 await button(page,"設定").click();
 await manualLink(page).click();await atRoot(page);
 // Abort the request after pagehide, with pageshow before the rejection
 // reaches the former refresh. This is the Safari/BFCache ordering.
 f.hold();
 await page.evaluate(()=>document.dispatchEvent(new Event("visibilitychange")));
 await expect.poll(f.held,{timeout:15000}).toBe(true);
 const before=f.counts().readCount;
 await page.evaluate(()=>{
   window.dispatchEvent(new PageTransitionEvent("pagehide",{persisted:true}));
   window.dispatchEvent(new PageTransitionEvent("pageshow",{persisted:true}));
 });
 f.release();
 await expect.poll(()=>f.counts().readCount,{timeout:20000}).toBeGreaterThan(before);
 await guide(page).getByRole("link",{name:"戻る",exact:true}).click();
 await expect(guide(page)).not.toBeVisible();
 await expect(button(page,"設定")).toHaveAttribute("aria-current","true");
 await expect(page.getByText("オフライン（会計のみ）",{exact:true})).toHaveCount(0);
 await expect(page.getByText(/browsing context is going away/i)).toHaveCount(0);
 await expect(page.locator(".shop-select")).toContainText("管理者");
 // WebKit can reject the LOCK itself before running the refresh.
 await page.evaluate(()=>{
  const locks=navigator.locks,original=locks.request.bind(locks);
  Object.defineProperty(locks,"request",{configurable:true,value:function(name:string,...args:unknown[]){
   if(name.startsWith("pos-shared-")){
    Object.defineProperty(locks,"request",{configurable:true,value:original});
    Object.defineProperty(window,"manualLockRejected",{value:true,configurable:true});
    return Promise.reject(new DOMException("Promise was rejected because the browsing context is going away","AbortError"));
   }
   return (original as (...args:unknown[])=>unknown)(name,...args);
  }});
  document.dispatchEvent(new Event("visibilitychange"));
 });
 await expect.poll(()=>page.evaluate(()=>Boolean((window as unknown as {manualLockRejected?:boolean}).manualLockRejected)),{timeout:20000}).toBe(true);
 const before2=f.counts().readCount;
 await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent("pageshow",{persisted:true})));
 await expect.poll(()=>f.counts().readCount,{timeout:20000}).toBeGreaterThan(before2);
 await expect(button(page,"設定")).toHaveAttribute("aria-current","true");
 await expect(page.getByText(/browsing context is going away/i)).toHaveCount(0);
 await expect(page.getByText("オフライン（会計のみ）",{exact:true})).toHaveCount(0);
 await button(page,"レジ").click();
 await expect(page.getByRole("region",{name:"カート"})).toContainText("架空共有商品");
 // Genuine outage is NOT treated as a navigation interruption.
 f.reachable(false);
 await page.evaluate(()=>document.dispatchEvent(new Event("visibilitychange")));
 await expect(page.getByText("オフライン（会計のみ）",{exact:true})).toBeVisible({timeout:20000});
 await expect(button(page,"設定")).toBeDisabled();
 f.reachable(true);
 await page.evaluate(()=>document.dispatchEvent(new Event("visibilitychange")));
 await expect(page.getByText("オフライン（会計のみ）",{exact:true})).toHaveCount(0,{timeout:20000});
 await expect(button(page,"設定")).toBeEnabled();
 // Offline happened while backgrounded. No UI update until resumed, but
 // navigator.onLine=false on the resumed page must still activate offline.
 await page.evaluate(()=>Object.defineProperty(document,"hidden",{configurable:true,get:()=>true}));
 await context.setOffline(true);
 await expect.poll(()=>page.evaluate(()=>navigator.onLine)).toBe(false);
 await page.evaluate(()=>window.dispatchEvent(new Event("offline")));
 await expect(page.getByText("オフライン（会計のみ）",{exact:true})).toHaveCount(0);
 await page.evaluate(()=>{delete (document as unknown as {hidden?:boolean}).hidden;document.dispatchEvent(new Event("visibilitychange"));});
 await expect(page.getByText("オフライン（会計のみ）",{exact:true})).toBeVisible({timeout:20000});
 await context.setOffline(false);
 await expect(page.getByText("オフライン（会計のみ）",{exact:true})).toHaveCount(0,{timeout:20000});
 // Valid authorization is still enforced after a successful read.
 f.store.role="cashier";
 await page.evaluate(()=>document.dispatchEvent(new Event("visibilitychange")));
 await expect(page.locator(".shop-select")).toContainText("レジのみ",{timeout:20000});
 await expect(button(page,"売上")).toBeDisabled();
 f.expire();
 await page.evaluate(()=>document.dispatchEvent(new Event("visibilitychange")));
 await expect.poll(()=>page.evaluate(()=>localStorage.getItem("pos.session")),{timeout:20000}).toBeNull();
 await expect(page.getByRole("alert").filter({hasText:"ログインまたは再招待が必要です"})).toBeVisible({timeout:20000});
 expect(f.counts().writes).toBe(0);
});

test("復帰同期の会計応答が中断されても同じ会計IDのアウトボックスを保持・再送する",async({page,context})=>{
 test.setTimeout(90000);
 const f=await fixture(page,context);
 await page.goto("/");
 await expect(page.locator(".shop-select")).toContainText(f.store.name,{timeout:20000});
 await page.getByRole("group",{name:"売れ筋商品"}).getByRole("button").first().click();
 await expect(page.getByRole("region",{name:"カート"})).toContainText("架空共有商品");
 await context.setOffline(true);
 await expect(page.getByText("オフライン（会計のみ）",{exact:true})).toBeVisible({timeout:20000});
 await button(page,"会計へ進む").click();
 await button(page,"丁度").click();
 await button(page,"会計を完了").click();
 await expect(page.getByText("クラウド保存待ちの会計 1 件",{exact:true})).toBeVisible();
 f.holdCheckout();
 await context.setOffline(false);
 await expect.poll(f.checkoutHeld,{timeout:20000}).toBe(true);
 expect(f.accepted()).toBe(1);
 await page.evaluate(()=>{
  window.dispatchEvent(new PageTransitionEvent("pagehide",{persisted:true}));
  window.dispatchEvent(new PageTransitionEvent("pageshow",{persisted:true}));
 });
 f.releaseCheckout();
 await expect.poll(()=>f.checkoutIds().length,{timeout:20000}).toBeGreaterThanOrEqual(2);
 expect(new Set(f.checkoutIds()).size).toBe(1);
 expect(f.accepted()).toBe(1);
 await expect(page.getByText("クラウド保存待ちの会計 1 件",{exact:true})).toHaveCount(0,{timeout:20000});
 await expect(page.getByText("オフライン（会計のみ）",{exact:true})).toHaveCount(0);
 await expect(page.getByText(/browsing context is going away/i)).toHaveCount(0);
});
