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

for(const stage of ["pending","settled"] as const)test("権限無効化で商品タブの戻りプレビューを破棄する: "+stage,async({page})=>{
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
  // Pending: revoke in the same task as movement. Settled: revoke before
  // the completed swipe's 180ms commit timer can navigate to the old scope.
  await event("touchmove",190,stage==="pending");
  if(stage==="settled"){
    await expect(page.locator(".back-preview").getByText("商品を登録",{exact:true})).toBeVisible();
    expect(await reads()).toBeGreaterThan(before);
    await event("touchend",190,true);
  }
  await expect(page.locator(".back-preview")).toHaveCount(0);
  await expect(page.locator("body")).not.toHaveAttribute("data-swiping",/.+/);
  await page.waitForTimeout(350);
  await expect(page.locator(".back-preview")).toHaveCount(0);
  expect(await page.evaluate(()=>(window as unknown as {previewAudit:{exposedAfterLogout:boolean}}).previewAudit.exposedAfterLogout)).toBe(false);
});
