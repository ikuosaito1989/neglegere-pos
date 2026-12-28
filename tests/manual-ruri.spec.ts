import {test,expect} from "@playwright/test";
import {RURI_ASSETS,RURI_CACHE,RURI_READY,RURI_REVISION} from "../lib/manual-ruri-model";
test("端末内AIは任意導入・言い換えからマニュアル候補・オフライン検索",async({page,context})=>{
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
     this.onmessage?.(new MessageEvent("message",{data:{id:m.id,kind:"result",results}}));
    }
   }
  }
  window.Worker=new Proxy(Original,{construct(target,args){return String(args[0]).includes("manual-ruri-worker.js")?new MockWorker():Reflect.construct(target,args);}}) as typeof Worker;
  // No model is downloaded simply by opening the app.
  if(localStorage.getItem(ready)===revision) return;
 },{assets:RURI_ASSETS,cache:RURI_CACHE,ready:RURI_READY,revision:RURI_REVISION});
 await page.goto("/");await page.evaluate(()=>navigator.serviceWorker.ready.then(()=>true));
 if(!await page.evaluate(()=>!!navigator.serviceWorker.controller))await page.reload();
 await page.goto("/manual#ai=1");
 await expect(page.getByRole("button",{name:/モデルをダウンロード/})).toBeVisible();
 expect(await page.evaluate(async name=>(await caches.keys()).includes(name),RURI_CACHE)).toBe(false);
 await page.getByRole("button",{name:/モデルをダウンロード/}).click();
 await expect(page.getByRole("searchbox",{name:"端末内AIへの質問"})).toBeVisible();
 await context.setOffline(true);
 await page.reload();
 const q=page.getByRole("searchbox",{name:"端末内AIへの質問"});
 await q.fill("売り物の登録方法は？");
 await page.getByRole("button",{name:"意味で検索"}).click();
 await expect(page.getByRole("link",{name:/商品を登録する/})).toBeVisible();
 await page.getByRole("link",{name:/商品を登録する/}).click();
 await expect(page.getByRole("heading",{name:"商品を登録する",exact:true})).toBeVisible();
});
