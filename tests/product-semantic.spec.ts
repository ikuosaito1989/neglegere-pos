import {test,expect} from "@playwright/test";
import {RURI_ASSETS,RURI_CACHE,RURI_READY,RURI_REVISION,RURI_AUTO_ATTEMPT,RURI_AUTO_DISABLED} from "../lib/manual-ruri-model";

test.use({viewport:{width:375,height:667},reducedMotion:"reduce",serviceWorkers:"block",storageState:{cookies:[],origins:[]}});
test("商品メモ・意味候補・モデル一度だけ取得・明示検索・再起動・削除",async({page,context,browserName})=>{
 test.skip(browserName==="webkit","WebKitは実モデルfixtureでArrayBuffer IDBを検証（合成CacheStorageモック対象外）");
 test.setTimeout(90000);
 await page.addInitScript(({assets,cache})=>{
  Object.defineProperty(navigator,"standalone",{value:true});
  const Original=Worker;
  class MockWorker {
   onmessage:((e:MessageEvent)=>void)|null=null;
   onerror:null=null;
   onmessageerror:null=null;
   stopped=false;
   terminate(){this.stopped=true;}
   async postMessage(m:{id:number;operation:string;download?:boolean;texts?:string[];document?:boolean}){
    function vector(text:string){
     const i=/コーヒー|飲み物/.test(text)?0:/クッキー|菓子/.test(text)?1:2;
     return Array.from({length:256},(_,j)=>+(j===i));
    }
    let reply:Record<string,unknown>={id:m.id,kind:"ready"};
    if(m.operation==="load"&&m.download){
     localStorage.setItem("test.ruriDownloads",String(Number(localStorage.getItem("test.ruriDownloads")??0)+1));
     const c=await caches.open(cache);
     for(const a of assets)await c.put(new URL(a.url,location.href).href,new Response("model-fixture"));
    }
    if(m.operation==="embed"){
     if(m.document&&m.texts?.some(text=>text.includes("秘密メモ")))throw Error("memo leaked");
     reply={id:m.id,kind:"result",vectors:m.texts?.map(vector)};
    }
    if(!this.stopped)this.onmessage?.(new MessageEvent("message",{data:reply}));
   }
  }
  window.Worker=new Proxy(Original,{construct(target,args){return String(args[0]).includes("manual-ruri-worker.js")?new MockWorker():Reflect.construct(target,args);}}) as typeof Worker;
 },{assets:RURI_ASSETS,cache:RURI_CACHE});
 await context.route("**/*",route=>new URL(route.request().url()).hostname==="localhost"||new URL(route.request().url()).hostname==="127.0.0.1"?route.continue():route.abort());
 await page.goto("/");
 await expect(page.getByRole("button",{name:"商品",exact:true})).toBeEnabled();
 await page.getByRole("button",{name:"商品",exact:true}).click();
 await page.evaluate(()=>new Promise<void>((resolve,reject)=>{
  const req=indexedDB.open("neglegere-pos");req.onerror=()=>reject(req.error);
  req.onsuccess=()=>{
   const db=req.result,tx=db.transaction("products","readwrite"),store=tx.objectStore("products");
   for(const [i,name,memo] of [[1,"コーヒー","秘密メモの青"],[2,"クッキー",""],[3,"靴下",""]] as const)store.add({id:"P"+String(i).padStart(16,"0"),name,category:"",memo,price:300,stock:3,taxRate:0,productNumber:i,scanCode:i===1?"4901234567894":null,createdAt:i,updatedAt:i});
   tx.oncomplete=()=>{db.close();resolve();};tx.onabort=()=>reject(tx.error);
  };
 }));
 await page.reload();
 await page.getByRole("button",{name:"商品",exact:true}).click();
 const input=page.getByRole("searchbox",{name:"商品検索"});
 await input.fill("秘密メモ");
 await expect(page.locator("main button.line.text-left").first()).toContainText("コーヒー");
 await input.fill("飲み物");
 const related=page.getByRole("region",{name:"意味が近い商品の候補"});
 await expect(related.getByRole("button",{name:"コーヒーを検索"})).toBeVisible({timeout:20000});
 expect(await page.evaluate(({ready,attempt,revision})=>[localStorage.getItem(ready),localStorage.getItem(attempt),localStorage.getItem("test.ruriDownloads")],{ready:RURI_READY,attempt:RURI_AUTO_ATTEMPT,revision:RURI_REVISION})).toEqual([RURI_REVISION,RURI_REVISION,"1"]);
 await related.getByRole("button",{name:"コーヒーを検索"}).click();
 await expect(input).toHaveValue("コーヒー");
 await expect(page.locator("main button.line.text-left").first()).toContainText("コーヒー");
 await input.fill("4901234567894");
 await expect(related).toHaveCount(0);
 await expect(page.locator("main button.line.text-left").first()).toContainText("コーヒー");
 await input.fill("菓子");
 await expect(related.getByRole("button",{name:"クッキーを検索"})).toBeVisible();
 // Reopen from persisted public model files with navigator reporting offline; no model redownload.
 await page.addInitScript(()=>Object.defineProperty(navigator,"onLine",{value:false}));
 await page.reload();
 await page.getByRole("button",{name:"レジ",exact:true}).click();
 await page.getByRole("button",{name:"商品一覧から追加",exact:true}).click();
 await input.fill("飲み物");
 await expect(related.getByRole("button",{name:"コーヒーを検索"})).toBeVisible({timeout:20000});
 const cart=page.getByRole("region",{name:"カート",exact:true});
 await expect(cart.getByText("カートは空です")).toBeAttached();
 await related.getByRole("button",{name:"コーヒーを検索"}).click();
 await expect(cart.getByText("カートは空です")).toBeAttached();
 await expect(page.locator("main button.line.text-left").first()).toContainText("コーヒー");
 expect(await page.evaluate(()=>localStorage.getItem("test.ruriDownloads"))).toBe("1");
 // Removal intent keeps automatic acquisition disabled. Ordinary search remains.
 await page.evaluate(async({ready,disabled,cache})=>{localStorage.setItem(disabled,"1");localStorage.removeItem(ready);await caches.delete(cache);},{ready:RURI_READY,disabled:RURI_AUTO_DISABLED,cache:RURI_CACHE});
 await page.reload();
 await page.getByRole("button",{name:"商品",exact:true}).click();
 await input.fill("秘密メモ");
 await expect(page.locator("main button.line.text-left").first()).toContainText("コーヒー");
 await page.waitForTimeout(3000);
 expect(await page.evaluate(()=>localStorage.getItem("test.ruriDownloads"))).toBe("1");
 expect(await page.evaluate(key=>localStorage.getItem(key),RURI_READY)).toBeNull();
});

test("実Ruriモデルで商品名の意味候補を生成（固定公開モデルfixture）",async({page,context})=>{
 const fixtures=process.env.POS_NATIVE_RURI_FIXTURES;
 test.skip(!fixtures,"固定公開モデルのfixtureを指定した検証時のみ");
 test.setTimeout(120000);
 await page.addInitScript(()=>Object.defineProperty(navigator,"standalone",{value:true}));
 let downloads=0;
 await context.route("**/*",async route=>{
  const url=route.request().url(),asset=RURI_ASSETS.find(a=>a.url===url);
  if(asset&&asset.id!=="runtime"){
   const file={model:"model.onnx",tokenizer:"tokenizer.json",tokenizerConfig:"tokenizer_config.json"}[asset.id];
   downloads++;
   return route.fulfill({status:200,path:fixtures+"/"+file,headers:{"Access-Control-Allow-Origin":"*","Content-Type":"application/octet-stream"}});
  }
  const host=new URL(url).hostname;
  if(host==="127.0.0.1"||host==="localhost")return route.continue();
  return route.abort();
 });
 await page.goto("/");
 await page.getByRole("button",{name:"商品",exact:true}).click();
 await page.evaluate(()=>new Promise<void>((resolve,reject)=>{
  const req=indexedDB.open("neglegere-pos");req.onerror=()=>reject(req.error);
  req.onsuccess=()=>{
   const db=req.result,tx=db.transaction("products","readwrite"),store=tx.objectStore("products");
   for(const [i,name] of ["コーヒー","クッキー","靴下"].entries())store.add({id:"P"+String(i+1).padStart(16,"0"),name,category:"",price:300,stock:3,taxRate:0,productNumber:i+1,createdAt:i+1,updatedAt:i+1});
   tx.oncomplete=()=>{db.close();resolve();};tx.onabort=()=>reject(tx.error);
  };
 }));
 await page.reload();await page.getByRole("button",{name:"商品",exact:true}).click();
 const input=page.getByRole("searchbox",{name:"商品検索"}),related=page.getByRole("region",{name:"意味が近い商品の候補"});
 const start=Date.now();await input.fill("飲み物");
 await expect(related.getByRole("button",{name:"コーヒーを検索"})).toBeVisible({timeout:60000});
 const coldMs=Date.now()-start;
 await input.fill("菓子");
 await expect(related.getByRole("button",{name:"クッキーを検索"})).toBeVisible({timeout:20000});
 expect(downloads).toBe(3);
 await page.reload();await page.getByRole("button",{name:"商品",exact:true}).click();
 const warm=Date.now();await input.fill("飲み物");
 await expect(related.getByRole("button",{name:"コーヒーを検索"})).toBeVisible({timeout:30000});
 expect(downloads).toBe(3);
 console.log("actual model semantic search timing (cloud browser, not iPhone)",JSON.stringify({coldMs,restartMs:Date.now()-warm}));
});

test("WebKit旧CacheStorageから検証済みArrayBufferへ移行し再取得しない",async({page,context,browserName})=>{
 const fixtures=process.env.POS_NATIVE_RURI_FIXTURES;
 test.skip(browserName!=="webkit"||!fixtures,"実WebKitと固定公開モデルfixtureで検証");
 test.setTimeout(120000);
 let downloads=0;
 await page.addInitScript(()=>Object.defineProperty(navigator,"standalone",{value:true}));
 await context.route("**/*",async route=>{
  const u=route.request().url(),asset=RURI_ASSETS.find(a=>a.url===u);
  if(asset&&asset.id!=="runtime"){
   downloads++;
   const file={model:"model.onnx",tokenizer:"tokenizer.json",tokenizerConfig:"tokenizer_config.json"}[asset.id];
   return route.fulfill({status:200,path:fixtures+"/"+file,headers:{"Access-Control-Allow-Origin":"*","Content-Type":"application/octet-stream"}});
  }
  return ["localhost","127.0.0.1"].includes(new URL(u).hostname)?route.continue():route.abort();
 });
 await page.goto("/");
 await page.getByRole("button",{name:"商品",exact:true}).click();
 // Reproduce the old installed CacheStorage format in this document so the
 // WebKit migration can start before its legacy cache disappears.
 await page.evaluate(async({assets,cache,ready,revision})=>{
  const c=await caches.open(cache);
  for(const a of assets){const res=await fetch(new URL(a.url,location.href).href,{credentials:"omit"});if(!res.ok)throw Error("fixture");await c.put(new URL(a.url,location.href).href,new Response(await res.arrayBuffer()));}
  localStorage.setItem(ready,revision);
 },{assets:RURI_ASSETS,cache:RURI_CACHE,ready:RURI_READY,revision:RURI_REVISION});
 expect(downloads).toBe(3);
 await page.getByRole("button",{name:"商品を登録",exact:true}).click();
 await page.getByLabel("商品名",{exact:true}).fill("コーヒー");
 await page.getByLabel("価格（円）").fill("300");
 await page.getByRole("button",{name:"保存する",exact:true}).click();
 const input=page.getByRole("searchbox",{name:"商品検索"});
 await input.fill("飲み物");
 await expect(page.getByRole("button",{name:"コーヒーを検索"})).toBeVisible({timeout:60000});
 expect(downloads).toBe(3);
 expect(await page.evaluate(async cache=>(await caches.keys()).includes(cache),RURI_CACHE)).toBe(false);
 await page.reload();await page.getByRole("button",{name:"商品",exact:true}).click();
 await input.fill("飲み物");
 await expect(page.getByRole("button",{name:"コーヒーを検索"})).toBeVisible({timeout:30000});
 expect(downloads).toBe(3);
});
