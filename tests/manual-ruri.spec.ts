import {test,expect} from "@playwright/test";
import {RURI_ASSETS,RURI_CACHE,RURI_READY,RURI_REVISION} from "../lib/manual-ruri-model";
test("統合AIチャットからオフラインAIを選択しオフライン操作回答・履歴保存",async({page,context})=>{
 await page.addInitScript(({assets,cache,ready,revision})=>{
  const Original=Worker;
  class MockWorker {
   onmessage:((e:MessageEvent)=>void)|null=null;
   onerror: (()=>void)|null=null;
   terminate(){}
   async postMessage(m:{id:number;operation:string;download?:boolean;query?:string}) {
    if(m.operation==="load"){
     if(m.download){const c=await caches.open(cache);for(const a of assets){await c.put(new URL(a.url,location.origin).href,new Response("mock"));}}
     this.onmessage?.(new MessageEvent("message",{data:{id:m.id,kind:"ready"}}));
    }else if(m.operation==="search"){
     const results=m.query?.includes("売り物")?["new-product","find-product"]:[];
     this.onmessage?.(new MessageEvent("message",{data:{id:m.id,kind:"result",results,scores:[0.90,0.85]}}));
    }
   }
  }
  window.Worker=new Proxy(Original,{construct(target,args){return String(args[0]).includes("manual-ruri-worker.js")?new MockWorker():Reflect.construct(target,args);}}) as typeof Worker;
  // No model is downloaded simply by opening the app.
  if(localStorage.getItem(ready)===revision) return;
 },{assets:RURI_ASSETS,cache:RURI_CACHE,ready:RURI_READY,revision:RURI_REVISION});
 await page.goto("/");await page.evaluate(()=>navigator.serviceWorker.ready.then(()=>true));
 if(!await page.evaluate(()=>!!navigator.serviceWorker.controller))await page.reload();
 await page.getByRole("button",{name:"設定",exact:true}).click();
 await page.route("https://neglegere.com/api/pos/help",route=>route.fulfill({status:401,headers:{"Access-Control-Allow-Origin":new URL(page.url()).origin,"Access-Control-Allow-Credentials":"true"},json:{}}));
 await page.getByRole("link",{name:/AIチャット/}).click();
 await page.getByRole("combobox",{name:"AIの種類"}).selectOption("local");
 await expect(page.locator(".local-ruri-chat")).toBeVisible();
 await expect(page.getByRole("combobox",{name:"AIの種類"})).toHaveValue("local");
 await expect(page.getByRole("button",{name:/オフラインAIを使えるようにする/})).toBeVisible();
 expect(await page.evaluate(async name=>(await caches.keys()).includes(name),RURI_CACHE)).toBe(false);
 await page.getByRole("button",{name:/オフラインAIを使えるようにする/}).click();
 await expect(page.getByRole("textbox",{name:"質問"})).toBeVisible();
 await context.setOffline(true);
 await page.reload();
 await page.getByRole("combobox",{name:"AIの種類"}).selectOption("local");
 const q=page.getByRole("textbox",{name:"質問"}),send=page.getByRole("button",{name:"送信"});
 await page.setViewportSize({width:320,height:380});
 await q.tap();
 await q.fill("");
 const initial=(await q.boundingBox())!.height;
 await q.fill("\n".repeat(10));
 await expect.poll(async()=>(await q.boundingBox())!.height).toBeGreaterThan(initial);
 await expect(send).toBeInViewport();
 await expect(send).toBeDisabled();
 await expect(page.getByRole("button",{name:"オフラインAIのデータを削除"})).not.toBeVisible();
 expect((await page.locator(".conversation").boundingBox())!.height).toBeGreaterThan(0);
 await q.fill("操作の質問");
 await expect.poll(async()=>(await q.boundingBox())!.height).toBe(initial);
 await expect(send).toBeInViewport();
 await page.setViewportSize({width:320,height:640});
 await q.fill("今日の売上はいくら？");
 await page.getByRole("button",{name:"送信"}).click();
 await expect(page.getByText(/オフラインAIではこの質問に回答できません/)).toBeVisible();
 await page.setViewportSize({width:320,height:640});
 const offlineRequests:string[]=[];
 const observe=(r:{url:()=>string})=>{if(/^https?:/.test(r.url())&&new URL(r.url()).origin!==new URL(page.url()).origin)offlineRequests.push(r.url());};
 page.on("request",observe);
 await q.fill("売り物の登録方法は？");
 await page.getByRole("button",{name:"送信"}).click();
 await expect(page.locator(".reply").getByText("商品を登録する",{exact:true})).toBeVisible();
 const latestReply=page.locator(".conversation .reply").last();
 await expect.poll(()=>latestReply.evaluate(el=>{
   const log=el.closest(".conversation")!;
   return Math.abs(el.getBoundingClientRect().top-log.getBoundingClientRect().top);
 })).toBeLessThan(18);
 await expect(page.getByRole("button",{name:"最新の返信へ"})).toBeVisible();
 await page.getByRole("button",{name:"最新の返信へ"}).click();
 await expect.poll(()=>page.locator(".conversation").evaluate(el=>el.scrollHeight-el.clientHeight-el.scrollTop)).toBeLessThan(5);

 const figure=latestReply.locator('[data-manual-article="new-product"]');
 await figure.scrollIntoViewIfNeeded();
 const image=figure.locator("img");
 await expect.poll(()=>image.evaluate(el=>(el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
 await expect(image).toHaveAttribute("src",/^blob:/);
 await expect(latestReply.locator('li').nth(1).locator('figure')).toHaveAttribute("data-manual-step","2");
 const enlarge=latestReply.getByRole("button",{name:/新規商品画面を拡大/});
 await enlarge.click();
 const expanded=page.getByRole("dialog",{name:"操作画面の拡大表示"});
 await expect(expanded).toBeVisible();
 await expect.poll(()=>expanded.getByRole("img").evaluate(el=>(el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
 await expanded.getByRole("button",{name:"画像を閉じる"}).click();await expect(expanded).not.toBeVisible();
 expect(offlineRequests).toEqual([]);
 page.off("request",observe);
 await expect(page.locator(".reply").getByText(/商品名.*価格/)).toBeVisible();
 await expect(page.getByRole("link",{name:"操作マニュアルを見る →"})).toHaveAttribute("href","/manual#article=new-product");
 await expect(page.getByText("質問回数制限なし")).toBeVisible();
 await page.getByRole("button",{name:"新しいチャット"}).click();
 await expect(page.locator(".conversation .reply")).toHaveCount(0);
 await page.reload();
 await page.getByRole("combobox",{name:"AIの種類"}).selectOption("local");
 await page.getByRole("button",{name:"チャット履歴"}).click();
 await page.getByRole("dialog",{name:"チャット履歴"}).getByRole("button",{name:"今日の売上はいくら？",exact:true}).click();
 await expect(page.locator(".reply").getByText("商品を登録する",{exact:true})).toBeVisible();
 await expect(page.getByText(/オフラインAIではこの質問に回答できません/)).toBeVisible();
 const historyFigure=page.locator('.reply [data-manual-article="new-product"]');
 await historyFigure.scrollIntoViewIfNeeded();
 const historyImage=historyFigure.locator("img");
 await expect.poll(()=>historyImage.evaluate(el=>(el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
 // Removing only the public screenshot leaves the local model and text
 // history intact. A cache miss must not cause an image/network request.
 await page.evaluate(async()=>{
  const u=new URL("/manual-shots/new-product-current.webp",location.href).href;
  for(const name of await caches.keys()){
   const c=await caches.open(name);
   for(const request of await c.keys(u,{ignoreSearch:true}))await c.delete(request);
  }
 });
 let imageRequests=0;
 const missing=(r:{url:()=>string})=>{if(r.url().includes("/manual-shots/new-product-current.webp"))imageRequests++;};
 page.on("request",missing);
 await page.getByRole("button",{name:"新しいチャット"}).click();
 await q.fill("売り物の登録方法は？");await send.click();
 const fallback=page.locator('.reply [data-manual-article="new-product"]');
 await fallback.scrollIntoViewIfNeeded();
 await expect(fallback.getByText("画像を表示できません。手順の説明をご確認ください。")).toBeVisible();
 await expect(fallback.locator("img")).toHaveCount(0);
 await expect(page.getByRole("link",{name:"操作マニュアルを見る →"})).toBeVisible();
 expect(imageRequests).toBe(0);page.off("request",missing);
});


test("モデル選択で新規チャット・履歴を分離し、オフラインAIからクラウドAIに質問を送らない",async({page})=>{
 let asks=0,checks=0;
 await page.route("https://neglegere.com/api/pos/help",async route=>{
  const headers={"Access-Control-Allow-Origin":new URL(page.url()).origin,"Access-Control-Allow-Credentials":"true"};
  const body=route.request().postDataJSON();
  if(body.check){checks++;return route.fulfill({headers,json:{viewer:"a".repeat(64),limit:10,remaining:10-asks}});}
  if(body.thread==="list")return route.fulfill({headers,json:{threads:[{id:"existing-luna",title:"クラウドの旧会話",revision:2,updated:new Date().toISOString()}],more:false,locked:false}});
  if(body.thread==="open")return route.fulfill({headers,json:{id:"existing-luna",title:"クラウドの旧会話",revision:2,updated:new Date().toISOString(),messages:[{id:"q1",q:"以前の質問",answer:"以前の回答"}]}});
  if(body.thread==="save")return route.fulfill({headers,json:{id:body.id,title:"商品登録の方法は？",revision:body.revision+1,updated:new Date().toISOString()}});
  asks++;expect(body.question).toBe("商品登録の方法は？");expect(body.history).toBeUndefined();
  return route.fulfill({headers,json:{answer:"合成クラウド回答",article:"new-product"}});
 });
 await page.goto("/");
 await page.getByRole("button",{name:"設定",exact:true}).click();
 await expect(page.getByRole("link",{name:/オフラインAI/})).toHaveCount(0);
 await page.getByRole("link",{name:/AIチャット/}).click();
 const picker=page.getByRole("combobox",{name:"AIの種類"});
 await expect(picker).toHaveValue("luna");
 await expect(picker.locator("option")).toHaveText(["クラウドAI","オフラインAI"]);
 await expect(page.getByText("以前の回答")).toBeVisible();
 await picker.selectOption("local");
 await expect(page.locator(".local-ruri-chat")).toBeVisible();
 await expect(page.getByText("以前の回答")).toHaveCount(0);
 await expect(page.getByRole("button",{name:/オフラインAIを使えるようにする/})).toBeVisible();
 const before=checks;
 await page.getByRole("button",{name:"チャット履歴"}).click();
 await expect(page.getByText("まだ履歴はありません")).toBeVisible();
 expect(checks).toBe(before);expect(asks).toBe(0);
 await page.getByRole("dialog",{name:"チャット履歴"}).getByRole("button",{name:"クラウドAI",exact:true}).click();
 await expect(page.getByRole("dialog",{name:"チャット履歴"}).getByRole("button",{name:"クラウドの旧会話",exact:true})).toBeVisible();
 await page.getByRole("dialog",{name:"チャット履歴"}).getByRole("button",{name:"クラウドの旧会話",exact:true}).click();
 await expect(page.getByText("以前の回答")).toBeVisible();
 await page.getByRole("button",{name:"新しいチャット"}).click();
 await expect(page.getByText("以前の回答")).toHaveCount(0);
 await page.getByRole("textbox",{name:"質問"}).fill("商品登録の方法は？");
 await page.getByRole("button",{name:"送信"}).click();
 await expect(page.getByText("合成クラウド回答")).toBeVisible();
 const cloudImage=page.locator('.reply [data-manual-article="new-product"] img');
 await cloudImage.scrollIntoViewIfNeeded();
 await expect.poll(()=>cloudImage.evaluate(el=>(el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
 await page.getByRole("button",{name:/新規商品画面を拡大/}).click();
 await expect(page.getByRole("dialog",{name:"操作画面の拡大表示"})).toBeVisible();
 await page.getByRole("button",{name:"画像を閉じる"}).click();
 await expect(page.getByText("本日残り9問 / 10問")).toBeVisible();
 await picker.selectOption("local");await expect(page.getByText("合成クラウド回答")).toHaveCount(0);
 await picker.selectOption("luna");
 await expect(page.getByRole("textbox",{name:"質問"})).toBeEnabled();
 await expect(page.getByText("以前の回答")).toHaveCount(0);
 await expect(page.getByText("合成クラウド回答")).toHaveCount(0);
 expect(asks).toBe(1);
});

test("クラウドAI利用枠が0なら選択と送信を止め、復活を確認して再開",async({page})=>{
 let remaining=1,asked=0;
 await page.route("https://neglegere.com/api/pos/help",async route=>{
  const headers={"Access-Control-Allow-Origin":new URL(page.url()).origin,"Access-Control-Allow-Credentials":"true"};
  const body=route.request().postDataJSON();
  if(body.check){expect(Object.keys(body)).toEqual(["check"]);return route.fulfill({headers,json:{limit:10,remaining}});}
  asked++;expect(body.question).toBe("値札の作り方");remaining=0;
  return route.fulfill({headers,json:{answer:"値札の合成回答",article:"labels"}});
 });
 await page.goto("/help");
 const picker=page.getByRole("combobox",{name:"AIの種類"});
 const cloud=picker.locator('option[value="luna"]');
 const question=page.getByRole("textbox",{name:"質問"});
 await expect(question).toBeEnabled();
 await question.fill("値札の作り方");await page.getByRole("button",{name:"送信"}).click();
 await expect(page.getByText("値札の合成回答")).toBeVisible();
 await expect(cloud).toBeDisabled();
 await expect(question).toBeDisabled();
 await expect(page.getByRole("button",{name:"送信"})).toBeDisabled();
 await expect(page.getByText(/本日のクラウドAIの質問回数に達しました/)).toBeVisible();
 await picker.selectOption("local");
 await expect(cloud).toBeDisabled();
 await expect(page.getByText(/クラウドAIは本日の質問回数に達しました/)).toBeVisible();
 remaining=10;
 await page.evaluate(()=>window.dispatchEvent(new Event("focus")));
 await expect(cloud).toBeEnabled();
 await picker.selectOption("luna");
 await expect(question).toBeEnabled();
 await expect(page.getByText("本日残り10問 / 10問")).toBeVisible();
 expect(asked).toBe(1);
});


for(const entry of ["chat","manual"] as const){
 test("オフラインAI準備中のみアイコンで中止、部分取得から再試行できる "+entry,async({page})=>{
  await page.route("https://neglegere.com/api/pos/help",route=>route.fulfill({status:401,headers:{"Access-Control-Allow-Origin":new URL(page.url()).origin,"Access-Control-Allow-Credentials":"true"},json:{}}));
  await page.addInitScript(({assets,cache})=>{
   const Original=Worker;let attempts=0;
   const controls=window as unknown as {lateReady?:()=>void;finishRetry?:()=>Promise<void>};
   class MockDownload{
    onmessage:((e:MessageEvent)=>void)|null=null;
    onerror:(()=>void)|null=null;
    terminate(){}
    async postMessage(m:{id:number;operation:string;download?:boolean}){
      if(m.operation!=="load"||!m.download)return;
      const attempt=++attempts,c=await caches.open(cache);
      const ready=()=>this.onmessage?.(new MessageEvent("message",{data:{id:m.id,kind:"ready"}}));
      if(attempt<=2){
       await c.put(new URL(assets[0].url,location.origin).href,new Response("partial"));
       if(attempt===1){ready();return;} // an erroneous ready response is not enough
       controls.lateReady=ready;
       this.onmessage?.(new MessageEvent("message",{data:{id:m.id,kind:"progress",file:assets[0].id}}));
       return;
      }
      controls.finishRetry=async()=>{
       for(const a of assets)await c.put(new URL(a.url,location.origin).href,new Response("mock"));
       ready();
      };
    }
   }
   window.Worker=new Proxy(Original,{construct(target,args){return String(args[0]).includes("manual-ruri-worker.js")?new MockDownload():Reflect.construct(target,args);}}) as typeof Worker;
  },{assets:RURI_ASSETS,cache:RURI_CACHE});
  if(entry==="chat"){await page.goto("/help");await page.getByRole("combobox",{name:"AIの種類"}).selectOption("local");}
  else await page.goto("/manual#ai=1");
  const start=page.getByRole("button",{name:entry==="chat"?/オフラインAIを使えるようにする/:/普段の言葉で探せるようにする/});
  const cancel=page.getByRole("button",{name:"ダウンロードを中止",exact:true});
  await expect(start).toBeEnabled();await expect(cancel).toHaveCount(0);
  await start.click();
  await expect(page.getByText(entry==="chat"?/オフラインAIを使えるようにできませんでした/:/検索の準備ができませんでした/)).toBeVisible();
  expect(await page.evaluate(key=>localStorage.getItem(key),RURI_READY)).toBeNull();
  await expect(start).toBeEnabled();await start.click();
  await expect(page.getByText("使う準備をしています… 1 / 4")).toBeVisible();
  await expect(cancel.locator("svg")).toBeVisible();await expect(cancel).toHaveText("");
  const hit=(await cancel.boundingBox())!;expect(hit.width).toBeGreaterThanOrEqual(44);expect(hit.height).toBeGreaterThanOrEqual(44);
  await cancel.click();await expect(page.getByText("ダウンロードを中止しました。もう一度準備できます。")).toBeVisible();
  expect(await page.evaluate(key=>localStorage.getItem(key),RURI_READY)).toBeNull();
  await expect(start).toBeEnabled();await expect(cancel).toHaveCount(0);await start.click();
  await expect.poll(()=>page.evaluate(()=>typeof (window as unknown as {finishRetry?:()=>Promise<void>}).finishRetry)).toBe("function");
  await page.evaluate(()=>(window as unknown as {lateReady:()=>void}).lateReady());
  await expect(cancel).toBeVisible();await expect(start).toBeDisabled();
  expect(await page.evaluate(key=>localStorage.getItem(key),RURI_READY)).toBeNull();
  await page.evaluate(()=>(window as unknown as {finishRetry:()=>Promise<void>}).finishRetry());
  await expect(entry==="chat"?page.getByRole("textbox",{name:"質問"}):page.getByRole("searchbox",{name:"オフラインAIへの質問"})).toBeVisible();
  expect(await page.evaluate(key=>localStorage.getItem(key),RURI_READY)).toBe(RURI_REVISION);
  await expect(cancel).toHaveCount(0);
 });
}
