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
 await page.getByRole("combobox",{name:"チャットのモデル"}).selectOption("local");
 await expect(page.locator(".local-ruri-chat")).toBeVisible();
 await expect(page.getByRole("combobox",{name:"チャットのモデル"})).toHaveValue("local");
 await expect(page.getByRole("button",{name:/モデルをダウンロード/})).toBeVisible();
 expect(await page.evaluate(async name=>(await caches.keys()).includes(name),RURI_CACHE)).toBe(false);
 await page.getByRole("button",{name:/モデルをダウンロード/}).click();
 await expect(page.getByRole("textbox",{name:"質問"})).toBeVisible();
 await context.setOffline(true);
 await page.reload();
 await page.getByRole("combobox",{name:"チャットのモデル"}).selectOption("local");
 const q=page.getByRole("textbox",{name:"質問"});
 await q.fill("今日の売上はいくら？");
 await page.getByRole("button",{name:"送信"}).click();
 await expect(page.getByText(/オフラインAIではこの質問に回答できません/)).toBeVisible();
 await page.setViewportSize({width:320,height:640});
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

 await expect(page.locator(".reply").getByText(/商品名.*価格/)).toBeVisible();
 await expect(page.getByRole("link",{name:"操作マニュアルを見る →"})).toHaveAttribute("href","/manual#article=new-product");
 await expect(page.getByText("質問回数制限なし")).toBeVisible();
 await page.getByRole("button",{name:"新しいチャット"}).click();
 await expect(page.locator(".conversation .reply")).toHaveCount(0);
 await page.reload();
 await page.getByRole("combobox",{name:"チャットのモデル"}).selectOption("local");
 await page.getByRole("button",{name:"チャット履歴"}).click();
 await page.getByRole("dialog",{name:"チャット履歴"}).getByRole("button",{name:"今日の売上はいくら？",exact:true}).click();
 await expect(page.locator(".reply").getByText("商品を登録する",{exact:true})).toBeVisible();
 await expect(page.getByText(/オフラインAIではこの質問に回答できません/)).toBeVisible();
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
 const picker=page.getByRole("combobox",{name:"チャットのモデル"});
 await expect(picker).toHaveValue("luna");
 await expect(picker.locator("option")).toHaveText(["クラウドAI","オフラインAI"]);
 await expect(page.getByText("以前の回答")).toBeVisible();
 await picker.selectOption("local");
 await expect(page.locator(".local-ruri-chat")).toBeVisible();
 await expect(page.getByText("以前の回答")).toHaveCount(0);
 await expect(page.getByRole("button",{name:/モデルをダウンロード/})).toBeVisible();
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
 await expect(page.getByText("本日残り9問 / 10問")).toBeVisible();
 await picker.selectOption("local");await expect(page.getByText("合成クラウド回答")).toHaveCount(0);
 await picker.selectOption("luna");
 await expect(page.getByRole("textbox",{name:"質問"})).toBeEnabled();
 await expect(page.getByText("以前の回答")).toHaveCount(0);
 await expect(page.getByText("合成クラウド回答")).toHaveCount(0);
 expect(asks).toBe(1);
});
