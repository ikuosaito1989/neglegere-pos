import {expect,test,type Page} from "@playwright/test";
import {emptyStoreProfile} from "../lib/store-profile-model";

test.use({serviceWorkers:"block",viewport:{width:375,height:667}});

type NavTrace={phase:string;frames:number;fades:string[];slides:string[];uncovered:number;overlaySeen:boolean};
async function instrument(page:Page){
  await page.addInitScript(()=>{
    Object.defineProperty(navigator,"standalone",{value:true,configurable:true});
    const w=window as unknown as {navTrace:NavTrace};
    w.navTrace={phase:"",frames:0,fades:[],slides:[],uncovered:0,overlaySeen:false};
    const original=document.startViewTransition?.bind(document);
    if(original)document.startViewTransition=callback=>{
      if(w.navTrace.phase)w.navTrace.slides.push(document.documentElement.dataset.posDetailSlide??"unknown");
      return original(callback);
    };
    const sample=()=>{
      const state=w.navTrace;
      if(state.phase){
        state.frames++;
        // DOM opacity is measured on painted structural surfaces, *not* on
        // press/tap feedback, disabled controls, or intentional progress icons.
        for(const node of document.querySelectorAll("body > main,body > main > section,body > main > form,.product-list-layout,.stack > section,dialog[open]")){
          if(!node.getClientRects().length)continue;
          const style=getComputedStyle(node);
          if(style.visibility==="hidden"||style.display==="none")continue;
          if(Number(style.opacity)<.999&&state.fades.length<40)state.fades.push(node.tagName+"."+node.className+" opacity="+style.opacity+" animation="+style.animationName);
        }
        if(state.phase==="slow-forward"||state.phase==="slow-save"){
          const loading=document.querySelector(state.phase==="slow-forward"?".navigation-preparation-overlay":".loading-overlay[data-loading]");
          if(loading?.getClientRects().length)state.overlaySeen=true;
          const detail=!!document.querySelector(".store-info-screen");
          if(state.overlaySeen&&!loading?.getClientRects().length&&(state.phase==="slow-forward"?!detail:detail))state.uncovered++;
        }
      }
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
}
async function start(page:Page,phase:string){
  await page.evaluate(phase=>{const w=window as unknown as {navTrace:NavTrace};w.navTrace={phase,frames:0,fades:[],slides:[],uncovered:0,overlaySeen:false};},phase);
}
async function finish(page:Page){
  // Observe actual compositor frames through the complete 260ms slide/window,
  // not only the final stable DOM. Also sample when transitions are unavailable.
  await page.evaluate(()=>new Promise<void>(resolve=>{const since=performance.now();function tick(){if(performance.now()-since>=350)resolve();else requestAnimationFrame(tick);}requestAnimationFrame(tick);}));
  return page.evaluate(()=>{const w=window as unknown as {navTrace:NavTrace};const result={...w.navTrace};w.navTrace.phase="";return result;});
}
function checkOpaque(trace:NavTrace){expect(trace.frames,trace.phase).toBeGreaterThan(0);expect(trace.fades,trace.phase).toEqual([]);}
const button=(page:Page,name:string)=>page.getByRole("button",{name,exact:true});

test("商品編集・保存・戻る・タブの各フレームに全面フェードを重ねない",async({page})=>{
  test.setTimeout(60000);
  await instrument(page);
  await page.goto("/");
  await expect(button(page,"QR・バーコードをスキャン")).toBeEnabled({timeout:25000});
  const supported=await page.evaluate(()=>typeof document.startViewTransition==="function");
  await start(page,"tab");
  await button(page,"商品").click();
  await expect(button(page,"商品を登録")).toBeVisible();
  checkOpaque(await finish(page));
  await start(page,"new");
  await button(page,"商品を登録").click();
  await expect(page.getByRole("heading",{name:"新規商品"})).toBeVisible();
  const forward=await finish(page);checkOpaque(forward);
  if(supported)expect(forward.slides).toEqual(["forward"]);
  await page.getByLabel("商品名",{exact:true}).fill("合成ナビ商品");
  await page.getByLabel("価格（円）").fill("200");
  await start(page,"save");
  await button(page,"保存する").click();
  await expect(page.getByText("合成ナビ商品",{exact:true})).toBeVisible();
  checkOpaque(await finish(page));
  await start(page,"edit");
  await page.getByText("合成ナビ商品",{exact:true}).click();
  await expect(page.getByRole("heading",{name:"商品を編集"})).toBeVisible();
  checkOpaque(await finish(page));
  await start(page,"back");
  await button(page,"戻る").click();
  await expect(page.getByText("合成ナビ商品",{exact:true})).toBeVisible();
  const back=await finish(page);checkOpaque(back);
  if(supported)expect(back.slides).toEqual(["back"]);
  await start(page,"sheet");
  await button(page,"絞り込み・並び替え").click();
  await expect(page.getByRole("dialog",{name:"絞り込み・並び替え"})).toBeVisible();
  checkOpaque(await finish(page));
  await button(page,"絞り込みを閉じる").click();

  // The OS's reduce-motion request still skips even an eligible short slide.
  await page.emulateMedia({reducedMotion:"reduce"});
  await start(page,"reduced");
  await page.getByText("合成ナビ商品",{exact:true}).click();
  await expect(page.getByRole("heading",{name:"商品を編集"})).toBeVisible();
  const reduced=await finish(page);checkOpaque(reduced);expect(reduced.slides).toEqual([]);
  await button(page,"戻る").click();
  await expect(page.getByText("合成ナビ商品",{exact:true})).toBeVisible();
});

test("300ms以上の準備・保存オーバーレイの解除は確定した画面と同じ描画で行う",async({page,context})=>{
  test.setTimeout(60000);
  await instrument(page);
  const store={id:crypto.randomUUID(),name:"合成ナビ店舗",role:"owner"};
  await page.addInitScript(id=>{localStorage.setItem("pos.remote",id);localStorage.setItem("pos.session","e".repeat(64));},store.id);
  let profileGate:Promise<void>|undefined;
  let profile={name:store.name,revision:0,profile:emptyStoreProfile};
  let reads=0,writes=0;
  const delay=()=>{let release!:()=>void;profileGate=new Promise<void>(r=>release=r);return ()=>{profileGate=undefined;release();};};
  await context.route("https://neglegere.com/**",route=>route.abort());
  await context.route("https://neglegere.com/api/pos",async route=>{
    const headers={"access-control-allow-origin":"*","access-control-allow-headers":"authorization,content-type","access-control-allow-methods":"POST,OPTIONS"};
    if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers});
    const {action,payload}=route.request().postDataJSON();
    if(action==="account")return route.fulfill({headers,json:{owner:true,stores:[store],members:[],invitations:[],storeProfiles:true,productDetails:true,offlineCheckout:true,deltaSync:true}});
    if(action==="storeProfile"){
      if(payload.op==="set"){writes++;await profileGate;profile={name:payload.name,revision:1,profile:payload.profile};store.name=profile.name;}
      else{reads++;await profileGate;}
      return route.fulfill({headers,json:profile});
    }
    if(action==="read")return route.fulfill({headers,json:{role:"owner",version:1,cursor:"v1",serverTime:Date.now(),...(payload.cursor?{delta:true}:{}),data:{products:[],categories:[],sales:[],saleItems:[],productImages:[],paymentQrs:[]},deleted:{},offlineGrant:{actor:"synthetic-actor",issuedAt:Date.now(),expiresAt:Date.now()+600000,proofs:{}}}});
    throw Error("Unexpected fixture action: "+action);
  });
  await page.goto("/");
  await expect(button(page,"QR・バーコードをスキャン")).toBeEnabled({timeout:25000});
  await button(page,"設定").click();
  await expect(button(page,"店舗情報")).toBeVisible();

  let release=delay();
  await start(page,"slow-forward");
  await button(page,"店舗情報").click();
  await expect.poll(()=>reads).toBe(1);
  await expect(page.locator(".navigation-preparation-overlay")).toBeVisible();
  await expect(button(page,"店舗情報")).toBeVisible();
  await expect(page.getByRole("heading",{name:"店舗情報"})).toHaveCount(0);
  await expect.poll(()=>page.evaluate(()=>(window as unknown as {navTrace:NavTrace}).navTrace.overlaySeen)).toBe(true);
  release();
  await expect(page.getByRole("heading",{name:"店舗情報"})).toBeVisible();
  await expect(page.locator(".navigation-preparation-overlay")).toHaveCount(0);
  const forward=await finish(page);checkOpaque(forward);
  expect(forward.overlaySeen).toBe(true);
  expect(forward.uncovered).toBe(0);
  expect(forward.slides).toEqual([]);

  await page.getByLabel("店舗名",{exact:true}).fill("合成ナビ更新後");
  release=delay();
  await start(page,"slow-save");
  await button(page,"保存する").click();
  await expect.poll(()=>writes).toBe(1);
  await expect(page.getByText("店舗情報を保存中…",{exact:true})).toBeVisible();
  await expect.poll(()=>page.evaluate(()=>(window as unknown as {navTrace:NavTrace}).navTrace.overlaySeen)).toBe(true);
  release();
  await expect(button(page,"店舗情報")).toBeVisible();
  await expect(page.getByText("店舗情報を保存中…",{exact:true})).toHaveCount(0);
  const save=await finish(page);checkOpaque(save);
  expect(save.overlaySeen).toBe(true);
  expect(save.uncovered).toBe(0);
  expect(save.slides).toEqual([]);
  expect(writes).toBe(1);
});

for(const stage of ["pending","settled"] as const)test("権限無効化で商品タブの戻りジェスチャーを破棄する: "+stage,async({page})=>{
  test.setTimeout(60000);
  await page.addInitScript(()=>{
    Object.defineProperty(navigator,"standalone",{value:true,configurable:true});
    const state={reads:0,exposedAfterLogout:false};
    Object.assign(window,{previewAudit:state});
    for(const key of ["openCursor","getAll"] as const){
      const original=IDBIndex.prototype[key] as (...args:unknown[])=>unknown;
      Object.defineProperty(IDBIndex.prototype,key,{configurable:true,writable:true,value:function(this:IDBIndex,...args:unknown[]){
        if(this.objectStore.name==="products"&&this.name==="updatedAt")state.reads++;
        return original.apply(this,args);
      }});
    }
    const observer=new MutationObserver(()=>{
      if(localStorage.getItem("pos.sharedLogout")&&document.querySelector(".back-preview"))state.exposedAfterLogout=true;
    });
    observer.observe(document,{childList:true,subtree:true});
  });
  await page.goto("/");
  await expect(button(page,"商品一覧から追加")).toBeEnabled({timeout:25000});
  await button(page,"商品").click();await expect(button(page,"商品を登録")).toBeVisible();
  await button(page,"設定").click();await expect(button(page,"店舗情報")).toBeVisible();
  const reads=()=>page.evaluate(()=>(window as unknown as {previewAudit:{reads:number}}).previewAudit.reads);
  const before=await reads();
  await page.waitForTimeout(350);
  expect(await reads()).toBe(before); // No background catalog warmup.
  const event=async(type:string,x:number,revoke=false)=>page.evaluate(({type,x,revoke})=>{
    const pane=document.querySelector("body > main")!;
    const point={identifier:1,clientX:x,clientY:115,target:pane};
    const e=new Event(type,{bubbles:true,cancelable:true});
    Object.defineProperties(e,{touches:{value:type==="touchend"?[]:[point]},changedTouches:{value:[point]}});
    pane.dispatchEvent(e);
    if(revoke){
      const value=JSON.stringify({id:"synthetic-gate",tokenHash:"synthetic",phase:"checking",issue:"retry"});
      localStorage.setItem("pos.sharedLogout",value);
      window.dispatchEvent(new StorageEvent("storage",{key:"pos.sharedLogout",newValue:value}));
    }
  },{type,x,revoke});
  await event("touchstart",12);
  // Revoke either during movement or immediately before release. Nothing
  // from another tab is mounted or read merely because a finger moved.
  await event("touchmove",190,stage==="pending");
  if(stage==="settled"){
    await expect(page.locator("body[data-back-gesture]")).toHaveCount(1);
    expect(await reads()).toBe(before);
    await event("touchmove",200,true);
    await event("touchend",200);
  }
  await expect(page.locator(".back-preview")).toHaveCount(0);
  await expect(page.locator("body[data-back-gesture]")).toHaveCount(0);
  await page.waitForTimeout(350);
  await expect(page.locator(".back-preview")).toHaveCount(0);
  expect(await page.evaluate(()=>(window as unknown as {previewAudit:{exposedAfterLogout:boolean}}).previewAudit.exposedAfterLogout)).toBe(false);
});

test("写真付き1万商品: 戻る途中の固定ボタン・一覧DOMと画像を再生成しない",async({page,context},info)=>{
  test.setTimeout(120000);
  await instrument(page);
  await page.addInitScript(()=>{
    const audit={catalogReads:0,imageReads:0};
    Object.assign(window,{backReadAudit:audit});
    const get=IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get=function(...args:Parameters<typeof get>){if(this.name==="productImages")audit.imageReads++;return get.apply(this,args);};
    for(const key of ["openCursor","getAll"] as const){
      const original=IDBIndex.prototype[key] as (...args:unknown[])=>unknown;
      Object.defineProperty(IDBIndex.prototype,key,{configurable:true,writable:true,value:function(this:IDBIndex,...args:unknown[]){
        if(this.objectStore.name==="products"&&this.name==="updatedAt")audit.catalogReads++;
        return original.apply(this,args);
      }});
    }
  });
  const origin=new URL(info.project.use.baseURL!).origin;
  await context.route("**/*",r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
  await page.goto("/");
  await expect(button(page,"商品一覧から追加")).toBeEnabled({timeout:30000});
  await page.evaluate(()=>new Promise<void>((resolve,reject)=>{
    const request=indexedDB.open("neglegere-pos");
    request.onerror=()=>reject(request.error);request.onsuccess=()=>{
      const db=request.result,tx=db.transaction(["products","productImages"],"readwrite");
      tx.oncomplete=()=>{db.close();resolve();};tx.onabort=()=>reject(tx.error);
      const pixels="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='40' height='40'%3E%3Crect width='40' height='40' fill='%23408040'/%3E%3C/svg%3E";
      for(let i=1;i<=10000;i++){
        const id="P"+String(i).padStart(16,"0");
        tx.objectStore("products").put({id,productNumber:i,name:"合成商品"+i,price:100,stock:10,taxRate:0,category:"雑貨",createdAt:i,updatedAt:i});
        if(i>9980)tx.objectStore("productImages").put({id,src:pixels});
      }
    };
  }));
  await button(page,"商品").click();
  const list=page.locator(".product-list-layout");
  await expect(list.getByText("10,000件の商品",{exact:true})).toBeVisible({timeout:35000});
  await expect(list.locator("img.thumb[data-skeleton-image=ready]")).toHaveCount(20);
  const row=list.locator(".product-swipe-row").nth(6);
  await row.scrollIntoViewIfNeeded();
  const offset=await page.locator("body > main").evaluate(el=>el.scrollTop);
  await page.evaluate(()=>{
    const list=document.querySelector(".product-list-layout")!;
    Object.assign(window,{retainedList:list,retainedImages:Array.from(list.querySelectorAll("img.thumb"))});
  });
  await row.locator(".product-swipe-content").click();
  await expect(page.getByRole("heading",{name:"商品を編集"})).toBeVisible();
  await expect(page.locator("html")).not.toHaveAttribute("data-pos-detail-slide",/.+/);
  const before=await page.evaluate(()=>({...((window as unknown as {backReadAudit:{catalogReads:number;imageReads:number}}).backReadAudit)}));
  const client=await context.newCDPSession(page);
  const save=button(page,"保存する");
  const saveBefore=(await save.boundingBox())!,y=saveBefore.y;
  const shop=page.locator("body > main > .shop-bar"),nav=page.locator("body > nav");
  const shopBefore=(await shop.boundingBox())!,navBefore=(await nav.boundingBox())!;
  const hd=(await page.getByRole("heading",{name:"商品を編集"}).boundingBox())!;
  const x=hd.x+10,sy=hd.y+hd.height/2;
  const send=(type:"touchStart"|"touchMove"|"touchEnd",dx:number)=>client.send("Input.dispatchTouchEvent",{type,touchPoints:type==="touchEnd"?[]:[{x:x+dx,y:sy}]});
  let documents=0;page.on("request",r=>{if(r.resourceType()==="document")documents++;});
  await start(page,"drag");
  await send("touchStart",0);await send("touchMove",45);
  await expect.poll(async()=>Math.abs((await save.boundingBox())!.x-saveBefore.x-45)).toBeLessThanOrEqual(2);
  const dim1=await list.evaluate(el=>Number(getComputedStyle(el).filter.match(/brightness\(([\d.]+)\)/)?.[1]));
  expect(dim1).toBeGreaterThan(.86);expect(dim1).toBeLessThan(.96);
  await send("touchMove",90);
  await expect.poll(async()=>Math.abs((await save.boundingBox())!.x-saveBefore.x-90)).toBeLessThanOrEqual(2);
  await send("touchMove",130);
  await expect(page.locator("body[data-back-gesture]")).toHaveCount(1);
  await expect(page.locator(".back-preview")).toHaveCount(0);
  await expect(list).toHaveAttribute("data-back-retained-active","");
  await expect(page.locator("[data-back-chrome-render][inert][aria-hidden=true]")).toHaveCount(1);
  await expect(page.locator("[data-back-front-paper][inert]")).toHaveCount(1);
  await expect(page.locator("body > main")).toHaveCount(1);
  await expect.poll(async()=>Math.abs((await shop.boundingBox())!.x-shopBefore.x-130)).toBeLessThanOrEqual(2);
  await expect.poll(async()=>Math.abs((await nav.boundingBox())!.x-navBefore.x)).toBeLessThanOrEqual(2);
  expect(Math.abs((await shop.boundingBox())!.height-shopBefore.height)).toBeLessThanOrEqual(1);
  expect(Math.abs((await shop.boundingBox())!.width-shopBefore.width)).toBeLessThanOrEqual(1);
  expect(Math.abs((await nav.boundingBox())!.y-navBefore.y)).toBeLessThanOrEqual(1);
  const dim2=await list.evaluate(el=>Number(getComputedStyle(el).filter.match(/brightness\(([\d.]+)\)/)?.[1]));
  expect(dim2).toBeGreaterThan(dim1);expect(dim2).toBeLessThan(1);
  expect(await save.evaluate(el=>getComputedStyle(el).filter)).toBe("none");
  // The real existing list is revealed and the detail follows the actual
  // finger, including its fixed action, while the single bottom nav stays fixed.
  await expect.poll(async()=>Math.abs((await save.boundingBox())!.x-saveBefore.x-130)).toBeLessThanOrEqual(2);
  expect(Math.abs((await save.boundingBox())!.y-y)).toBeLessThanOrEqual(1);
  expect(Math.abs((await save.boundingBox())!.width-saveBefore.width)).toBeLessThanOrEqual(1);
  expect(await page.evaluate(()=>document.querySelector(".product-list-layout")===(window as unknown as {retainedList:Element}).retainedList)).toBe(true);
  checkOpaque(await finish(page));
  await send("touchMove",10);await send("touchEnd",10);
  await expect(save).toBeVisible();
  await expect(list).not.toHaveAttribute("data-back-retained-active",/.*/);
  await expect(page.locator("[data-back-chrome-render],[data-back-front-paper],[data-back-rear-paper]")).toHaveCount(0);
  await expect.poll(async()=>Math.abs((await shop.boundingBox())!.x-shopBefore.x)).toBeLessThanOrEqual(1);
  await expect.poll(async()=>Math.abs((await nav.boundingBox())!.x-navBefore.x)).toBeLessThanOrEqual(1);
  expect(await list.evaluate(el=>getComputedStyle(el).filter)).toBe("none");
  await expect.poll(async()=>Math.abs((await save.boundingBox())!.x-saveBefore.x)).toBeLessThanOrEqual(1);
  expect(Math.abs((await save.boundingBox())!.y-y)).toBeLessThanOrEqual(1);
  await start(page,"back");
  await send("touchStart",0);await send("touchMove",170);await send("touchEnd",0);
  await expect(list).toBeVisible();
  const back=await finish(page);checkOpaque(back);
  expect(back.slides).toEqual([]); // the finger already animated the live surface; no second snapshot
  await expect(page.locator("[data-back-chrome-render],[data-back-front-paper],[data-back-rear-paper]")).toHaveCount(0);
  await expect.poll(()=>page.locator("body > main").evaluate(el=>el.scrollTop)).toBe(offset);
  expect(await page.evaluate(()=>{
    const saved=(window as unknown as {retainedList:Element;retainedImages:Element[]});
    const list=document.querySelector(".product-list-layout");
    const now=Array.from(list?.querySelectorAll("img.thumb")??[]);
    return list===saved.retainedList&&now.length===20&&now.every((img,i)=>img===saved.retainedImages[i]&&img.getAttribute("data-skeleton-image")==="ready");
  })).toBe(true);
  expect(await page.evaluate(()=>({...((window as unknown as {backReadAudit:{catalogReads:number;imageReads:number}}).backReadAudit)}))).toEqual(before);
  expect(documents).toBe(0);
  await client.detach();
});

test("連続した戻る操作でスナップショットに吸われたタッチを実画面で再判定する",async({page})=>{
  await instrument(page);
  await page.goto("/");
  await expect(button(page,"商品一覧から追加")).toBeEnabled({timeout:25000});
  await button(page,"設定").click();
  await button(page,"バックアップ").click();
  await expect(button(page,"全データを保存")).toBeVisible();
  await expect(page.locator("html")).not.toHaveAttribute("data-pos-detail-slide",/.+/);
  // First Back enters the real settings destination. Some WebViews still
  // dispatch the next complete touch sequence to HTML instead of the main.
  const client=await page.context().newCDPSession(page);
  const send=(type:"touchStart"|"touchMove"|"touchEnd",x:number)=>client.send("Input.dispatchTouchEvent",{type,touchPoints:type==="touchEnd"?[]:[{x,y:250}]});
  // This Chromium PWA has no Apple system history gesture. Even the actual
  // edge must support Back; Apple OS ownership is tested separately.
  await send("touchStart",5);await send("touchMove",220);await send("touchEnd",0);
  await expect(button(page,"バックアップ")).toBeVisible();
  await page.evaluate(()=>{
    const pane=document.querySelector("body>main")!.getBoundingClientRect();
    for(const [type,x] of [["touchstart",40],["touchmove",200],["touchend",200]] as const){
      const e=new Event(type,{bubbles:true,cancelable:true});
      const point={identifier:1,clientX:pane.left+x,clientY:pane.top+250};
      Object.defineProperties(e,{touches:{value:type==="touchend"?[]:[point]},changedTouches:{value:[point]}});
      document.documentElement.dispatchEvent(e);
    }
  });
  await expect(page.getByRole("main",{name:"レジ"})).toBeVisible();
  await expect(page.locator("body[data-back-gesture]")).toHaveCount(0);
  await button(page,"商品").click();await button(page,"商品を登録").click();
  const input=page.getByLabel("商品名",{exact:true});
  await expect(input).toBeVisible();await expect(page.locator("html")).not.toHaveAttribute("data-pos-detail-slide",/.+/);
  await input.scrollIntoViewIfNeeded();
  await input.fill("保護する入力");
  await input.evaluate(el=>(el as HTMLInputElement).setSelectionRange(0,3));
  await input.evaluate(el=>{
    const r=el.getBoundingClientRect();
    for(const [type,x] of [["touchstart",r.left+10],["touchmove",r.left+180],["touchend",r.left+180]] as const){
      const point={identifier:2,clientX:x,clientY:r.top+r.height/2};
      const e=new Event(type,{bubbles:true,cancelable:true});
      Object.defineProperties(e,{touches:{value:type==="touchend"?[]:[point]},changedTouches:{value:[point]}});
      document.documentElement.dispatchEvent(e);
    }
  });
  await expect(input).toBeVisible();
  await expect(page.locator("body[data-back-gesture]")).toHaveCount(0);
  await client.detach();
});

test("AIチャットの不透明な実画面が指に追従し、下の元画面はDOMを保持する",async({page,context})=>{
  await instrument(page);
  await page.route("https://neglegere.com/api/pos/help",r=>r.fulfill({status:401,json:{},headers:{"access-control-allow-origin":"*"}}));
  await page.goto("/");
  await button(page,"設定").click();
  await page.evaluate(()=>Object.assign(window,{retainedAccountPane:document.querySelector("body > main")}));
  await button(page,"AIチャット").click();
  const dialog=page.locator(".pos-help-dialog[open]"),chat=dialog.locator(".help-chat[data-active]");
  await expect(chat).toBeVisible();await page.waitForTimeout(350);
  const initial=(await dialog.boundingBox())!,footer=chat.locator("footer");
  const footerBefore=(await footer.boundingBox())!;
  const heading=chat.getByText("今日は何をお手伝いしますか？",{exact:true});
  const h=(await heading.boundingBox())!,x=h.x+h.width*.35,y=h.y+h.height*.5;
  const client=await context.newCDPSession(page),send=(type:"touchStart"|"touchMove"|"touchEnd",dx:number)=>client.send("Input.dispatchTouchEvent",{type,touchPoints:type==="touchEnd"?[]:[{x:x+dx,y}]});
  await start(page,"ai-live");
  await send("touchStart",0);await send("touchMove",40);
  await expect.poll(async()=>Math.abs((await dialog.boundingBox())!.x-initial.x-40)).toBeLessThanOrEqual(2);
  await send("touchMove",90);
  await expect.poll(async()=>Math.abs((await dialog.boundingBox())!.x-initial.x-90)).toBeLessThanOrEqual(2);
  const footerNow=(await footer.boundingBox())!;
  expect(Math.abs(footerNow.y-footerBefore.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(footerNow.x-footerBefore.x-90)).toBeLessThanOrEqual(2);
  expect(Math.abs(footerNow.width-footerBefore.width)).toBeLessThanOrEqual(1);
  expect(await page.evaluate(()=>document.querySelector("body > main")===(window as unknown as {retainedAccountPane:Element}).retainedAccountPane)).toBe(true);
  await send("touchMove",8);await send("touchEnd",8);
  await expect(dialog).toBeVisible();
  await expect.poll(async()=>Math.abs((await dialog.boundingBox())!.x-initial.x)).toBeLessThanOrEqual(1);
  checkOpaque(await finish(page));
  const fastBase=Date.now()/1000-.2;
  for(const [type,part] of [["touchStart",0],["touchMove",.8],["touchEnd",1]] as const)await client.send("Input.dispatchTouchEvent",{type,timestamp:fastBase+part*.09,touchPoints:type==="touchEnd"?[]:[{x:x+(part?90:0),y}]});
  await expect(dialog).toHaveCount(0);
  await expect(button(page,"アカウント管理")).toBeVisible();
  await client.detach();
});

test("一般詳細の実背面と固定ナビ、前面追従・離指で跳ねない",async({page,context})=>{
  await instrument(page);await page.goto("/");
  await button(page,"設定").click();await page.evaluate(()=>Object.assign(window,{retainedSettings:document.querySelector(".settings-groups")}));await button(page,"アカウント管理").click();
  const title=page.getByRole("heading",{name:"アカウント管理",exact:true}),shop=page.locator("body > main > .shop-bar"),nav=page.locator("body > nav");
  await expect(title).toBeVisible();await page.waitForTimeout(350);
  const before=(await title.boundingBox())!,shopBefore=(await shop.boundingBox())!,navBefore=(await nav.boundingBox())!;
  const x=before.x+before.width*.4,y=before.y+before.height*.5,client=await context.newCDPSession(page);
  const send=(type:"touchStart"|"touchMove"|"touchEnd",dx:number)=>client.send("Input.dispatchTouchEvent",{type,touchPoints:type==="touchEnd"?[]:[{x:x+dx,y}]});
  await send("touchStart",0);await send("touchMove",65);
  await expect.poll(async()=>Math.abs((await title.boundingBox())!.x-before.x-65)).toBeLessThanOrEqual(2);
  await expect.poll(async()=>Math.abs((await shop.boundingBox())!.x-shopBefore.x-65)).toBeLessThanOrEqual(2);
  await expect.poll(async()=>Math.abs((await nav.boundingBox())!.x-navBefore.x)).toBeLessThanOrEqual(2);
  expect(Math.abs((await shop.boundingBox())!.y-shopBefore.y)).toBeLessThanOrEqual(1);
  expect(Math.abs((await nav.boundingBox())!.y-navBefore.y)).toBeLessThanOrEqual(1);
  await expect(page.locator("[data-back-retained-active]")).toHaveCount(1);
  expect(await page.evaluate(()=>document.querySelector(".settings-groups")===(window as unknown as {retainedSettings:Element}).retainedSettings)).toBe(true);
  await send("touchMove",8);await send("touchEnd",8);
  await expect.poll(async()=>Math.abs((await title.boundingBox())!.x-before.x)).toBeLessThanOrEqual(1);
  expect(Math.abs((await shop.boundingBox())!.x-shopBefore.x)).toBeLessThanOrEqual(1);
  expect(Math.abs((await nav.boundingBox())!.x-navBefore.x)).toBeLessThanOrEqual(1);
  const fastBase=Date.now()/1000-.2;
  for(const [type,part] of [["touchStart",0],["touchMove",.8],["touchEnd",1]] as const)await client.send("Input.dispatchTouchEvent",{type,timestamp:fastBase+part*.09,touchPoints:type==="touchEnd"?[]:[{x:x+(part?65:0),y}]});
  await expect(title).toHaveCount(0);
  await expect(button(page,"アカウント管理")).toBeVisible();
  expect(Math.abs((await shop.boundingBox())!.x-shopBefore.x)).toBeLessThanOrEqual(1);
  expect(Math.abs((await nav.boundingBox())!.x-navBefore.x)).toBeLessThanOrEqual(1);
  await client.detach();
});
