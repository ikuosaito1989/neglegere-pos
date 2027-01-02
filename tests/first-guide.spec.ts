import {test,expect,type Page} from "@playwright/test";
import {createHash} from "node:crypto";
import {firstGuideKey} from "../lib/first-guide-state";

const button=(page:Page,name:string)=>page.getByRole("button",{name,exact:true});
const guide=(page:Page)=>page.getByRole("dialog",{name:"はじめてガイド",exact:true});
const token="a".repeat(64),hash=createHash("sha256").update(token).digest("hex");
const origin="https://neglegere.com/api/pos";
const cors={"access-control-allow-origin":"*","access-control-allow-headers":"authorization, content-type","access-control-allow-methods":"POST, OPTIONS"};
async function newShop(page:Page,name:string){
  await page.locator(".shop-select").click();await button(page,"店舗管理").click();await button(page,"店舗を追加").click();
  await page.getByLabel("店舗名",{exact:true}).fill(name);
  await Promise.all([page.waitForNavigation(),button(page,"追加して切り替え").click()]);
  await expect(guide(page)).toBeVisible({timeout:20000});
  await expect(page.locator(".shop-select")).toContainText(name);
}
async function slide(page:Page,index:number,title:string,tab:string){
  const modal=guide(page);await expect(modal.getByRole("progressbar")).toHaveAttribute("aria-valuenow",String(index));
  await expect(modal.getByRole("heading",{name:title,exact:true})).toBeVisible();
  await expect(modal.getByText(`下の「${tab}」タブで操作できます`,{exact:true})).toBeVisible();
  const art=modal.locator(".first-guide-art img");await expect.poll(()=>art.evaluate(async (img:HTMLImageElement)=>{try{await img.decode();return img.naturalWidth}catch{return 0}}),{timeout:20000}).toBe(336);
}

test("明示新規店舗だけガイド一度、全5枚・スキップ・再開・明暗/小画面/PC・データ不生成",async({page},info)=>{
  test.setTimeout(180000);
  await page.setViewportSize({width:375,height:667});
  await page.emulateMedia({colorScheme:"light",reducedMotion:"reduce"});
  await page.addInitScript(()=>Object.defineProperty(navigator,"standalone",{value:true,configurable:true}));
  await page.route("**/*",route=>new URL(route.request().url()).origin===new URL(info.project.use.baseURL??"http://localhost:3000").origin?route.continue():route.abort());
  await page.goto("/");await expect(button(page,"商品一覧から追加")).toBeEnabled({timeout:20000});
  await expect(guide(page)).toHaveCount(0); // implicit/old default storefront
  await newShop(page,"合成新店舗A");
  await slide(page,1,"売りたい商品を登録しよう","商品");
  const modal=guide(page);
  await expect(modal.getByRole("button",{name:"戻る",exact:true})).toHaveCount(0);
  await page.screenshot({path:info.outputPath("guide-se-light.png"),animations:"disabled"});
  await page.emulateMedia({colorScheme:"dark"});await expect(page.locator("html")).toHaveAttribute("data-theme","dark");
  await page.screenshot({path:info.outputPath("guide-se-dark.png"),animations:"disabled"});
  await page.emulateMedia({colorScheme:"light"});await expect(page.locator("html")).toHaveAttribute("data-theme","light");
  for(const [width,height] of [[320,500],[375,667],[1280,800]]){
    await page.setViewportSize({width,height});
    const box=await modal.boundingBox(),next=await modal.getByRole("button",{name:"次へ"}).boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);expect(box!.y).toBeGreaterThanOrEqual(0);expect(box!.x+box!.width).toBeLessThanOrEqual(width+1);
    expect(next!.height).toBeGreaterThanOrEqual(44);expect(next!.y+next!.height).toBeLessThanOrEqual(height+1);
  }
  await page.setViewportSize({width:375,height:667});
  await modal.getByRole("button",{name:"次へ"}).click();await slide(page,2,"値札やQRコードを作る","バーコード");await page.screenshot({path:info.outputPath("guide-step-2.png"),animations:"disabled"});
  await expect(modal).toContainText("市販のバーコードを登録した商品は印刷不要です");
  await modal.getByRole("button",{name:"戻る"}).click();await slide(page,1,"売りたい商品を登録しよう","商品");
  await page.keyboard.press("ArrowRight");await slide(page,2,"値札やQRコードを作る","バーコード");
  await page.keyboard.press("ArrowRight");await slide(page,3,"ピッと読み取って会計","レジ");await page.screenshot({path:info.outputPath("guide-step-3.png"),animations:"disabled"});
  await modal.getByRole("button",{name:"次へ"}).click();await slide(page,4,"売上がひと目でわかる","売上");await page.screenshot({path:info.outputPath("guide-step-4.png"),animations:"disabled"});
  await modal.getByRole("button",{name:"次へ"}).click();await slide(page,5,"自分のお店に合わせて設定","設定");await page.screenshot({path:info.outputPath("guide-step-5.png"),animations:"disabled"});await expect(modal).toContainText("共有店舗なら同期済みデータを別端末でも利用できます");
  await modal.getByRole("button",{name:"はじめる"}).click();await expect(modal).toHaveCount(0);
  const localId=await page.evaluate(()=>localStorage.getItem("neglegere-pos:active")!);
  expect(await page.evaluate(key=>localStorage.getItem(key),firstGuideKey({kind:"local",id:localId}))).toBe("shown");
  // The five fixed images are not products or sales, and the guide does not
  // alter the starting register, store, inventory, or account.
  const counts=await page.evaluate(id=>new Promise<number[]>((resolve,reject)=>{const q=indexedDB.open("neglegere-pos-"+id);q.onerror=()=>reject(q.error);q.onsuccess=()=>{const db=q.result,tx=db.transaction(["products","sales","saleItems"],"readonly"),requests=["products","sales","saleItems"].map(name=>tx.objectStore(name).count());tx.oncomplete=()=>{db.close();resolve(requests.map(r=>r.result));};tx.onerror=()=>reject(tx.error);};}),localId);
  expect(counts).toEqual([0,0,0]);
  await page.reload();await expect(page.getByRole("main",{name:"設定"})).toBeVisible();await expect(modal).toHaveCount(0);await button(page,"レジ").click();await expect(button(page,"商品一覧から追加")).toBeEnabled({timeout:20000});await expect(modal).toHaveCount(0);
  await button(page,"設定").click();await button(page,"はじめてガイド").click();await slide(page,1,"売りたい商品を登録しよう","商品");
  await modal.getByRole("button",{name:"スキップ"}).click();await expect(modal).toHaveCount(0);
  await page.getByRole("link",{name:"操作マニュアル",exact:true}).click();
  const manual=page.getByRole("dialog",{name:"操作マニュアル"});await expect(manual).toBeVisible();
  await manual.getByRole("button",{name:/はじめてガイド/}).click();await expect(manual.getByRole("dialog",{name:"はじめてガイド"})).toBeVisible();await slide(page,1,"売りたい商品を登録しよう","商品");
  await page.keyboard.press("Escape");await expect(modal).toHaveCount(0);await expect(page.getByRole("dialog",{name:"操作マニュアル"})).toBeVisible();
  await page.getByRole("dialog",{name:"操作マニュアル"}).getByRole("link",{name:"戻る",exact:true}).click();
  await expect(page.getByRole("dialog",{name:"操作マニュアル"})).not.toBeVisible();
  await newShop(page,"合成新店舗B");await slide(page,1,"売りたい商品を登録しよう","商品");
  await modal.getByRole("button",{name:"スキップ"}).click();await expect(modal).toHaveCount(0);
  await page.locator(".shop-select").click();await Promise.all([page.waitForNavigation(),button(page,"合成新店舗A").click()]);await expect(page.locator(".shop-select")).toContainText("合成新店舗A");await expect(modal).toHaveCount(0);
  await newShop(page,"合成新店舗C");await slide(page,1,"売りたい商品を登録しよう","商品");
  await page.reload();await expect(page.locator(".shop-select")).toContainText("合成新店舗C");await expect(modal).toHaveCount(0); // displayed already, even if interrupted before dismissal
});

for(const pending of [false,true]) test(`共有化${pending?"前の未表示新規店舗だけpendingを移行":"済み/既存店舗は自動案内なし"}`,async({page},info)=>{
  test.setTimeout(120000);
  const localId=crypto.randomUUID(),store={id:crypto.randomUUID(),name:"合成共有店舗",role:"owner",source:""};
  await page.addInitScript(({id,t})=>{if(!localStorage.getItem("neglegere-pos:active")){localStorage.setItem("neglegere-pos:shop:"+id,JSON.stringify({id,name:"合成共有店舗"}));localStorage.setItem("neglegere-pos:active",id);}if(!localStorage.getItem("pos.session"))localStorage.setItem("pos.session",t);},{id:localId,t:token});
  await page.route("**/*",route=>new URL(route.request().url()).origin===new URL(info.project.use.baseURL??"http://localhost:3000").origin?route.continue():route.abort());
  let shared=false,shareCalls=0,readCalls=0,release=()=>{};const readGate=new Promise<void>(resolve=>{release=resolve;});
  await page.route(origin,async route=>{
    if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers:cors});
    const {action,payload}=route.request().postDataJSON();
    if(action==="account")return route.fulfill({headers:cors,json:{owner:true,name:"合成管理者",stores:shared?[store]:[],members:[],invitations:[]}});
    if(action==="share"){
      shareCalls++;expect(payload.data.products).toEqual([]);expect(payload.data.sales).toEqual([]);shared=true;store.source=payload.source;
      return route.fulfill({headers:cors,json:{id:store.id}});
    }
    if(action==="read"){
      readCalls++;await readGate;
      return route.fulfill({headers:cors,json:{role:"owner",version:1,data:{products:[],sales:[],saleItems:[],categories:[],productImages:[],paymentQrs:[],cashSessions:[],cashMovements:[]}}});
    }
    throw Error("Unexpected synthetic API action: "+action);
  });
  await page.goto("/");await expect(button(page,"商品一覧から追加")).toBeEnabled({timeout:20000});await expect(guide(page)).toHaveCount(0);
  await button(page,"設定").click();await button(page,"アカウント管理").click();
  await expect(page.getByRole("heading",{name:"アカウント管理",exact:true})).toBeVisible();
  await expect(page.locator("html")).not.toHaveAttribute("data-pos-detail-slide",/.+/);
  await expect(button(page,"共有店舗に切り替える")).toBeVisible();
  // Simulate the creation marker surviving a previously interrupted first
  // display; no real store or session is involved. Existing shop has no marker.
  if(pending)await page.evaluate(key=>localStorage.setItem(key,"pending"),firstGuideKey({kind:"local",id:localId}));
  const share=button(page,"共有店舗に切り替える");
  await share.evaluate(el=>el.scrollIntoView({block:"center",behavior:"instant"}));
  await expect(share).toBeInViewport();
  await share.click();await page.getByRole("dialog",{name:"確認"}).getByRole("button",{name:"続ける",exact:true}).click();
  try{await expect.poll(()=>readCalls,{timeout:20000}).toBeGreaterThan(0);expect(shareCalls).toBe(1);await expect(guide(page)).toHaveCount(0);}finally{release();}
  await expect(page.locator(".shop-select")).toContainText("管理者",{timeout:20000});
  if(pending){await expect(guide(page)).toBeVisible({timeout:20000});await slide(page,1,"売りたい商品を登録しよう","商品");await guide(page).getByRole("button",{name:"スキップ"}).click();await expect.poll(()=>page.evaluate(key=>localStorage.getItem(key),firstGuideKey({kind:"shared",id:store.id}))).toBe("shown");}
  else{await expect(button(page,"商品")).toBeEnabled();await page.waitForTimeout(350);await expect(guide(page)).toHaveCount(0);}
  await page.reload();await expect(page.locator(".shop-select")).toContainText("管理者",{timeout:20000});await expect(guide(page)).toHaveCount(0);
});

for(const role of ["staff","owner"] as const)test(`共有${role==="staff"?"スタッフ":"作成セッション不一致の管理者"}には未消費ガイドがあっても表示しない`,async({page},info)=>{
  const store={id:crypto.randomUUID(),name:"合成招待店舗",role};
  const creatorHash=role==="owner"?"b".repeat(64):hash;
  await page.addInitScript(({s,t,key,value})=>{localStorage.setItem("pos.remote",s);localStorage.setItem("pos.session",t);localStorage.setItem(key,value);},{s:store.id,t:token,key:firstGuideKey({kind:"shared",id:store.id}),value:"pending:"+creatorHash});
  await page.route("**/*",route=>new URL(route.request().url()).origin===new URL(info.project.use.baseURL??"http://localhost:3000").origin?route.continue():route.abort());
  await page.route(origin,async route=>{
    if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers:cors});
    const {action}=route.request().postDataJSON();
    if(action==="account")return route.fulfill({headers:cors,json:{owner:role==="owner",name:"合成利用者",stores:[store],members:[],invitations:[]}});
    if(action==="read")return route.fulfill({headers:cors,json:{role,version:1,data:{products:[],sales:[],saleItems:[],categories:[],productImages:[],paymentQrs:[],cashSessions:[],cashMovements:[]}}});
    throw Error("Unexpected synthetic API action");
  });
  await page.goto("/");await expect(page.locator(".shop-select")).toContainText(role==="owner"?"管理者":"スタッフ",{timeout:20000});await expect(button(page,"レジ")).toBeEnabled();await page.waitForTimeout(350);await expect(guide(page)).toHaveCount(0);
  expect(await page.evaluate(key=>localStorage.getItem(key),firstGuideKey({kind:"shared",id:store.id}))).toBe("pending:"+creatorHash);
});

test.describe("初回ガイドのオフライン利用",()=>{
  test.use({serviceWorkers:"allow"});
  test("初回同期済みの端末でオフライン店舗を作成して全5イラストを表示・再読み込みしても再表示しない",async({page,context,browserName},info)=>{
    test.setTimeout(180000);
    const origin=new URL(info.project.use.baseURL??"http://localhost:3000").origin;
    await context.route(url=>url.origin!==origin,route=>route.abort());
    await page.addInitScript(()=>Object.defineProperty(navigator,"standalone",{value:true,configurable:true}));
    await page.goto("/");
    await expect(button(page,"商品一覧から追加")).toBeEnabled({timeout:20000});
    await expect(guide(page)).toHaveCount(0);
    // A fresh context must be controlled by the actual installed worker before
    // losing its connection; no guide has been displayed to warm image caches.
    await page.evaluate(()=>navigator.serviceWorker.ready.then(()=>undefined));
    await expect.poll(()=>page.evaluate(()=>navigator.serviceWorker.controller?.state),{timeout:60000}).toBe("activated");
    const arts=["product","label","register","sales","settings"].map(name=>"/first-guide/"+name+".svg");
    const precached=await page.evaluate(async paths=>{
      const keys=await caches.keys();
      const requests=(await Promise.all(keys.filter(name=>name.includes("precache")).map(async name=>(await caches.open(name)).keys()))).flat();
      return paths.map(path=>requests.some(request=>new URL(request.url).pathname===path));
    },arts);
    expect(precached).toEqual([true,true,true,true,true]);
    // Chromium can recreate its renderer on reload; block any request that
    // falls through the installed service worker as well as setting offline.
    // WebKit routes intercept even the navigation answered by its worker;
    // its native context offline simulation is used instead.
    if(browserName==="chromium")await context.route("**/*",route=>route.abort("internetdisconnected"));
    await context.setOffline(true);
    await expect.poll(()=>page.evaluate(()=>navigator.onLine)).toBe(false);
    const unreachable=()=>page.evaluate(async()=>{try{await fetch("/first-guide/offline-probe-"+crypto.randomUUID(),{cache:"no-store"});return false;}catch{return true;}});
    expect(await unreachable()).toBe(true);
    await newShop(page,"合成オフライン店舗");
    expect(await unreachable()).toBe(true);
    const expected=[
      ["売りたい商品を登録しよう","商品"],["値札やQRコードを作る","バーコード"],
      ["ピッと読み取って会計","レジ"],["売上がひと目でわかる","売上"],
      ["自分のお店に合わせて設定","設定"],
    ];
    for(const [index,[title,tab]] of expected.entries()){
      await slide(page,index+1,title,tab);
      const modal=guide(page);
      await expect(modal.locator(".first-guide-art img")).toHaveAttribute("data-art",arts[index].slice(1,-4));
      await modal.getByRole("button",{name:index===4?"はじめる":"次へ",exact:true}).click();
    }
    await expect(guide(page)).toHaveCount(0);
    const localId=await page.evaluate(()=>localStorage.getItem("neglegere-pos:active")!);
    expect(await page.evaluate(key=>localStorage.getItem(key),firstGuideKey({kind:"local",id:localId}))).toBe("shown");
    await page.reload();
    await expect(page.locator(".shop-select")).toContainText("合成オフライン店舗");
    await expect(page.getByRole("main",{name:"設定"})).toBeVisible();
    await expect(guide(page)).toHaveCount(0);
    await button(page,"レジ").click();
    await expect(button(page,"商品一覧から追加")).toBeEnabled({timeout:20000});
    await expect(guide(page)).toHaveCount(0);
    expect(await unreachable()).toBe(true);
  });
});
