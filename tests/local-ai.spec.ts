import {test,expect} from "@playwright/test";
import {LOCAL_AI_CACHE,LOCAL_AI_REVISION,LOCAL_AI_MODE,LOCAL_AI_READY,LOCAL_AI_MODEL_BYTES,LOCAL_AI_MODEL_FILE,LOCAL_AI_RUNTIME_FILES} from "../lib/local-ai-model";

test("端末内AIは任意選択・端末内履歴・安全な集計をオフラインで実行しクラウドに送らない", async({page})=>{
 let external=0;
 await page.route("https://neglegere.com/api/pos/help",r=>{external++;return r.abort();});
 await page.addInitScript(({cache,revision,mode,ready,modelFile,modelBytes,runtimeFiles})=>{
  const Original=window.Worker;
  class MockWorker {
   onmessage:((event:{data:object})=>void)|null=null;
   onerror:null=null;
   onmessageerror:null=null;
   postMessage(data:{id:number;operation:string;system?:string}){
    queueMicrotask(()=>{
     if(data.operation==="load")this.onmessage?.({data:{id:data.id,kind:"ready"}});
     else this.onmessage?.({data:{id:data.id,kind:"answer",text:data.system?.includes("補足")?"集計結果をご確認ください。":"SELECT name,price FROM products ORDER BY price DESC LIMIT 1;"}});
    });
   }
   terminate(){}
  }
  window.Worker=new Proxy(Original,{construct(target,args){
   return String(args[0]).includes("local-ai-worker.js")?new MockWorker():Reflect.construct(target,args);
  }}) as typeof Worker;
  if(localStorage.getItem("test-local-ai-started"))return;
  localStorage.setItem("test-local-ai-started","1");
  localStorage.setItem(mode,"local");
  localStorage.setItem(ready,revision+":wasm");
  void (async()=>{
    const root=await navigator.storage.getDirectory();
    const dir=await root.getDirectoryHandle(cache,{create:true});
    const file=await (await dir.getFileHandle(modelFile,{create:true})).createWritable();
    await file.truncate(modelBytes);await file.close();
    const c=await caches.open(cache);for(const f of runtimeFiles)await c.put(f,new Response("synthetic"));
    localStorage.setItem("test-local-ai-cache-ready","1");
  })();
 },{cache:LOCAL_AI_CACHE,revision:LOCAL_AI_REVISION,mode:LOCAL_AI_MODE,ready:LOCAL_AI_READY,modelFile:LOCAL_AI_MODEL_FILE,modelBytes:LOCAL_AI_MODEL_BYTES,runtimeFiles:LOCAL_AI_RUNTIME_FILES});
 await page.goto("/");
 await page.waitForFunction(()=>localStorage.getItem("test-local-ai-cache-ready")==="1");
 await page.getByRole("button",{name:"商品",exact:true}).click();
 await page.getByRole("button",{name:"商品を登録",exact:true}).click();
 await page.getByLabel("商品名").fill("端末内テスト商品");
 await page.getByLabel("価格（円）").fill("321");
 await page.getByRole("button",{name:"保存する",exact:true}).click();
 await page.getByRole("button",{name:"AIヘルプ",exact:true}).click();
 await expect(page.locator(".local-ai-mode-badge")).toHaveText("端末内AI");
 await expect(page.getByLabel("質問",{exact:true})).toBeEnabled();
 await page.context().setOffline(true);
 await page.getByLabel("質問",{exact:true}).fill("一番高い商品は？");
 await page.getByRole("button",{name:"送信",exact:true}).click();
 const confirm=page.getByRole("dialog",{name:"確認",exact:true});
 await expect(confirm).toContainText("現在の税込販売価格");
 await confirm.getByRole("button",{name:"続ける",exact:true}).click();
 await expect(page.getByRole("log")).toContainText("端末内テスト商品");
 await expect(page.getByRole("log")).toContainText("321円");
 await expect(page.getByText("質問回数制限なし",{exact:true})).toBeVisible();
 await page.getByRole("button",{name:"新しいチャット",exact:true}).click();
 await page.getByRole("button",{name:"チャット履歴",exact:true}).click();
 await expect(page.getByRole("dialog",{name:"チャット履歴"})).toContainText("一番高い商品は？");
 expect(external).toBe(0);
});

test("共有店舗のスタッフがモデルから売上クエリを返されても読み取れない",async({page})=>{
 const store={id:"00000000-0000-4000-8000-000000000001",name:"スタッフ店舗",role:"staff"};
 let external=0;
 await page.route("https://neglegere.com/api/pos/help",r=>{external++;return r.abort();});
 await page.route("https://neglegere.com/api/pos",async route=>{
  const cors={"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"content-type,authorization"};
  if(route.request().method()==="OPTIONS"){await route.fulfill({status:204,headers:cors});return;}
  const {action}=route.request().postDataJSON();
  await route.fulfill({headers:cors,json:action==="account"?{owner:false,stores:[store],members:[],invitations:[]}:
   {role:store.role,version:1,data:{products:[],categories:[],productImages:[],sales:[{id:"secret-sale",createdAt:1700000000000,updatedAt:1700000000000,total:998877,paid:998877,discount:0,method:"現金",void:false}],saleItems:[],paymentQrs:[]}}});
 });
 await page.addInitScript(({store,cache,revision,mode,ready,modelFile,modelBytes,runtimeFiles})=>{
  localStorage.setItem("pos.remote",store.id);localStorage.setItem("pos.session","b".repeat(64));
  localStorage.setItem(mode,"local");localStorage.setItem(ready,revision+":wasm");
  const Orig=window.Worker;
  class MockWorker {
   onmessage:((event:{data:object})=>void)|null=null;
   onerror:null=null;onmessageerror:null=null;
   postMessage(d:{id:number;operation:string}){queueMicrotask(()=>this.onmessage?.({data:{id:d.id,kind:d.operation==="load"?"ready":"answer",text:"SELECT SUM(net_amount) FROM sales;"}}));}
   terminate(){}
  }
  window.Worker=new Proxy(Orig,{construct(target,args){return String(args[0]).includes("local-ai-worker.js")?new MockWorker():Reflect.construct(target,args);}}) as typeof Worker;
  void (async()=>{
    const root=await navigator.storage.getDirectory();
    const dir=await root.getDirectoryHandle(cache,{create:true});
    const file=await (await dir.getFileHandle(modelFile,{create:true})).createWritable();
    await file.truncate(modelBytes);await file.close();
    const c=await caches.open(cache);for(const f of runtimeFiles)await c.put(f,new Response("synthetic"));
    localStorage.setItem("test-local-ai-cache-ready","1");
  })();
 },{store,cache:LOCAL_AI_CACHE,revision:LOCAL_AI_REVISION,mode:LOCAL_AI_MODE,ready:LOCAL_AI_READY,modelFile:LOCAL_AI_MODEL_FILE,modelBytes:LOCAL_AI_MODEL_BYTES,runtimeFiles:LOCAL_AI_RUNTIME_FILES});
 await page.goto("/");
 await page.waitForFunction(()=>localStorage.getItem("test-local-ai-cache-ready")==="1");
 await expect(page.locator(".shop-select")).toContainText("スタッフ店舗");
 await page.getByRole("button",{name:"AIヘルプ",exact:true}).click();
 await expect(page.getByLabel("質問",{exact:true})).toBeEnabled({timeout:15000});
 await page.getByLabel("質問",{exact:true}).fill("売上を教えて");
 await page.getByRole("button",{name:"送信",exact:true}).click();
 await expect(page.getByRole("log")).toContainText("店舗分析は同期済みの管理者のみ利用できます");
 await expect(page.getByRole("log")).not.toContainText("998,877");
 await expect(page.getByRole("dialog",{name:"確認",exact:true})).toHaveCount(0);
 expect(external).toBe(0);
});
