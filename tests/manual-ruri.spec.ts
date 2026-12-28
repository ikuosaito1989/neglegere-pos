import {test,expect} from "@playwright/test";
import {RURI_ASSETS,RURI_CACHE,RURI_READY,RURI_REVISION} from "../lib/manual-ruri-model";
test("端末内AIは独立チャット・オフライン操作回答・履歴保存",async({page,context})=>{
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
 await page.getByRole("link",{name:/端末内AI/}).click();
 await expect(page).toHaveURL(/\/local-ai$/);
 await expect(page.locator(".local-ruri-chat")).toBeVisible();
 await expect(page.getByText("端末内AI",{exact:true})).toBeVisible();
 await expect(page.getByRole("button",{name:/モデルをダウンロード/})).toBeVisible();
 expect(await page.evaluate(async name=>(await caches.keys()).includes(name),RURI_CACHE)).toBe(false);
 await page.getByRole("button",{name:/モデルをダウンロード/}).click();
 await expect(page.getByRole("textbox",{name:"質問"})).toBeVisible();
 await context.setOffline(true);
 await page.reload();
 const q=page.getByRole("textbox",{name:"質問"});
 await q.fill("今日の売上はいくら？");
 await page.getByRole("button",{name:"送信"}).click();
 await expect(page.getByText(/端末内AIではこの質問に回答できません/)).toBeVisible();
 await q.fill("売り物の登録方法は？");
 await page.getByRole("button",{name:"送信"}).click();
 await expect(page.locator(".reply").getByText("商品を登録する",{exact:true})).toBeVisible();
 await expect(page.locator(".reply").getByText(/商品名.*価格/)).toBeVisible();
 await expect(page.getByRole("link",{name:"操作マニュアルを見る →"})).toHaveAttribute("href","/manual#article=new-product");
 await expect(page.getByText("質問回数制限なし")).toBeVisible();
 await page.getByRole("button",{name:"新しいチャット"}).click();
 await expect(page.locator(".conversation .reply")).toHaveCount(0);
 await page.reload();
 await page.getByRole("button",{name:"チャット履歴"}).click();
 await page.getByRole("dialog",{name:"チャット履歴"}).getByRole("button",{name:"今日の売上はいくら？",exact:true}).click();
 await expect(page.locator(".reply").getByText("商品を登録する",{exact:true})).toBeVisible();
 await expect(page.getByText(/端末内AIではこの質問に回答できません/)).toBeVisible();
});

test("Lunaは以前のAIヘルプのまま独立し端末内AIと切り替えない",async({page})=>{
 await page.route("https://neglegere.com/api/pos/help",async route=>{
  const headers={"Access-Control-Allow-Origin":new URL(page.url()).origin,"Access-Control-Allow-Credentials":"true"};
  const body=route.request().postDataJSON();
  if(body.check)return route.fulfill({headers,json:{limit:10,remaining:10}});
  expect(body.question).toBe("商品登録の方法は？");
  return route.fulfill({headers,json:{answer:"合成クラウド回答",article:"new-product"}});
 });
 await page.goto("/");
 await page.getByRole("button",{name:"設定",exact:true}).click();
 await expect(page.getByRole("link",{name:/端末内AI/})).toHaveAttribute("href","/local-ai");
 await page.getByRole("link",{name:/AIヘルプ/}).click();
 await expect(page.locator(".help-chat")).toBeVisible();
 await expect(page.locator(".help-chat").getByRole("link",{name:/端末内AI/})).toHaveCount(0);
 await expect(page.getByText("本日残り10問 / 10問")).toBeVisible();
 await page.getByRole("textbox",{name:"質問"}).fill("商品登録の方法は？");
 await page.getByRole("button",{name:"送信"}).click();
 await expect(page.getByText("合成クラウド回答")).toBeVisible();
});
