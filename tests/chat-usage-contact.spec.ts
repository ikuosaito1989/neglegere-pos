import {test,expect} from "@playwright/test";
import {RURI_ASSETS,RURI_CACHE,RURI_READY,RURI_REVISION} from "../lib/manual-ruri-model";

test("設定の問い合わせ先は同幅の4項目、リンク先と新規タブ維持",async({page},testInfo)=>{
  await page.addInitScript(()=>Object.defineProperty(navigator,"standalone",{get:()=>true}));
  await page.setViewportSize({width:375,height:667});
  await page.goto("/");
  await page.getByRole("button",{name:"設定",exact:true}).click();
  await page.getByRole("button",{name:"お問い合わせ・運営",exact:true}).click();
  const links=page.locator(".contact-settings-rows a");
  await expect(links).toHaveCount(4);
  const names=["利用規約","プライバシーポリシー","お問い合わせ","運営情報"];
  const urls=["https://neglegere.com/terms#pos","https://neglegere.com/privacy#pos","https://neglegere.com/contact","https://festive-yonath-a04e1e.netlify.app/"];
  for(let i=0;i<4;i++){
    const item=links.nth(i);
    await expect(item).toHaveText(names[i]);
    await expect(item).toHaveAttribute("href",urls[i]);
    await expect(item).toHaveAttribute("target","_blank");
    await expect(item).toHaveAttribute("rel","noopener noreferrer");
    expect((await item.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await expect(item.locator("svg")).toHaveCount(2);
  }
  const boxes=await links.evaluateAll(rows=>rows.map(row=>{const b=row.getBoundingClientRect();return {x:b.x,y:b.y,w:b.width};}));
  expect(new Set(boxes.map(b=>b.x)).size).toBe(1);
  expect(new Set(boxes.map(b=>b.w)).size).toBe(1);
  expect(boxes.map(b=>b.y)).toEqual([...boxes.map(b=>b.y)].sort((a,b)=>a-b));
  for(const theme of ["light","dark"]){
    await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);
    await expect(links.first()).toBeInViewport();
    await expect(links.last()).toBeInViewport();
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await page.screenshot({path:testInfo.outputPath("contact-"+theme+".png")});
  }
});

test("クラウドとオフラインの文字数は100文字・回数は分離され、利用回数へのローカル回答に外部通信不要",async({page,context},testInfo)=>{
  let asks=0;
  await page.route("https://neglegere.com/**",route=>route.abort());
  await page.route("https://neglegere.com/api/pos/help",async route=>{
    const headers={"Access-Control-Allow-Origin":new URL(page.url()).origin,"Access-Control-Allow-Credentials":"true"};
    const body=route.request().postDataJSON();
    if(body.check)return route.fulfill({headers,json:{viewer:"a".repeat(64),remaining:9,limit:10}});
    if(body.thread==="list")return route.fulfill({headers,json:{threads:[],more:false,locked:false}});
    if(body.thread==="open")return route.fulfill({headers,json:{messages:[]}});
    asks++;
    return route.fulfill({status:500,headers,json:{}});
  });
  await page.addInitScript(({assets,cache,ready,revision})=>{
    const Original=Worker;
    class MockWorker {
      onmessage:((e:MessageEvent)=>void)|null=null;
      terminate(){}
      async postMessage(m:{id:number;operation:string;download?:boolean;query?:string}){
        if(m.operation==="load"){
          if(m.download){const c=await caches.open(cache);for(const a of assets)await c.put(new URL(a.url,location.origin).href,new Response("mock"));}
          this.onmessage?.(new MessageEvent("message",{data:{id:m.id,kind:"ready"}}));
        }else if(m.operation==="search"){
          this.onmessage?.(new MessageEvent("message",{data:{id:m.id,kind:"result",results:["new-product"],scores:[0.9]}}));
        }
      }
    }
    window.Worker=new Proxy(Original,{construct(target,args){return String(args[0]).includes("manual-ruri-worker.js")?new MockWorker():Reflect.construct(target,args);}}) as typeof Worker;
    if(localStorage.getItem(ready)===revision)return;
  },{assets:RURI_ASSETS,cache:RURI_CACHE,ready:RURI_READY,revision:RURI_REVISION});
  await page.addInitScript(()=>Object.defineProperty(navigator,"standalone",{get:()=>true}));
  await page.setViewportSize({width:375,height:667});
  await page.goto("/");
  await page.evaluate(()=>navigator.serviceWorker.ready.then(()=>true));
  if(!await page.evaluate(()=>!!navigator.serviceWorker.controller))await page.reload();
  await page.getByRole("button",{name:"設定",exact:true}).click();
  await page.getByRole("link",{name:/AIチャット/}).click();
  const input=page.getByRole("textbox",{name:"質問"}),send=page.getByRole("button",{name:"送信"});
  await expect(page.getByText("本日残り9問 / 10問")).toBeVisible();
  await expect(page.getByText("0/100文字",{exact:true})).toBeVisible();
  await input.fill("🧾".repeat(100));
  await expect(page.getByText("100/100文字",{exact:true})).toBeVisible();await expect(send).toBeEnabled();
  await input.fill("🧾".repeat(101));await expect(page.getByText("101/100文字",{exact:true})).toBeVisible();await expect(send).toBeDisabled();
  await input.fill("");
  await page.getByRole("combobox",{name:"AIの種類"}).selectOption("local");
  await page.getByRole("button",{name:/オフラインAIを使えるようにする/}).click();
  await expect(input).toBeVisible();
  await context.setOffline(true);
  await expect(page.getByText("質問回数制限なし",{exact:true})).toBeVisible();
  await expect(page.getByText("本日残り9問 / 10問")).not.toBeVisible();
  await input.fill("あ".repeat(101));await expect(page.getByText("101/100文字",{exact:true})).toBeVisible();await expect(send).toBeDisabled();
  await input.fill("AIチャットって何回使えるの？");await send.click();
  const latest=page.locator(".local-ruri-chat .reply").last();
  await expect(latest.getByText("オフラインAIには1日の質問回数の制限はありません。")).toBeVisible();
  await expect(latest.getByText("オフラインAIからクラウドAIの残り回数や店舗データは確認できません。")).toBeVisible();
  await expect(latest.getByRole("link")).toHaveAttribute("href","/manual#article=ai-chat-usage");
  for(const theme of ["light","dark"]){
    await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);
    await page.screenshot({path:testInfo.outputPath("usage-"+theme+".png")});
  }
  await input.fill("今日の売上はいくら？");await send.click();
  await expect(latest.getByText(/オフラインAIではこの質問に回答できません/)).toBeVisible();
  await input.fill("売り物の登録方法は？");await send.click();
  await expect(latest.getByText("商品を登録する",{exact:true})).toBeVisible();
  expect(asks).toBe(0);
  await page.setViewportSize({width:320,height:380});await input.fill("質問回数制限は？");
  await expect(send).toBeInViewport();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});
