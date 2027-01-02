import { expect, test } from "@playwright/test";
import { createHash } from "node:crypto";

test("マニュアル検索: 表記ゆれ・AND・同義語・厳格な誤字候補・IME・カテゴリを維持",async({page,context})=>{
  await page.setViewportSize({width:375,height:667});
  await page.goto("/");
  await page.evaluate(()=>navigator.serviceWorker.ready.then(()=>true));
  if(!await page.evaluate(()=>Boolean(navigator.serviceWorker.controller)))await page.reload();
  await page.goto("/manual#category=products");
  await expect(page.getByRole("heading",{name:"商品",exact:true})).toBeVisible();
  const search=page.getByRole("searchbox",{name:"機能名・操作で検索"});
  const row=(name:string)=>page.getByRole("link",{name:new RegExp(name)});
  await search.fill("ＣＳＶ　取り込む");
  await expect(row("商品CSVを一括で取り込む")).toBeVisible();
  await search.fill("CSV 量子");
  await expect(page.getByText(/該当する記事はありません/)).toBeVisible();
  await search.fill("ジャン");
  await expect(row("バーコードを商品に割り当てる")).toBeVisible();
  await search.fill("ばーこーと");
  await expect(row("バーコードを商品に割り当てる")).toBeVisible();
  await expect(row("横長シール・縦長タグの値札を作る")).toHaveCount(0);
  await search.fill("１２３４５６７８９０");
  await expect(page.getByText(/該当する記事はありません/)).toBeVisible();
  await search.fill("CSV");
  await expect(row("商品CSVを一括で取り込む")).toBeVisible();
  await search.dispatchEvent("compositionstart");
  await search.fill("ぜったいにない検索語");
  await expect(page.locator("[data-back-retained-front] .search-focus-results")).toHaveAttribute("inert","");
  await expect(page.getByText(/該当する記事はありません/)).toBeVisible();
  await search.dispatchEvent("compositionend",{data:"ぜったいにない検索語"});
  await expect(page.getByText(/該当する記事はありません/)).toBeVisible();
  await context.setOffline(true);
  await search.fill("ﾊﾞｰｺｰﾄﾞ");
  await expect(row("バーコードを商品に割り当てる")).toBeVisible();
  await row("バーコードを商品に割り当てる").click();
  await expect(page.getByRole("heading",{name:"バーコードを商品に割り当てる",exact:true})).toBeVisible();
  await page.getByRole("link",{name:"戻る",exact:true}).click();
  await expect(search).toHaveValue("ﾊﾞｰｺｰﾄﾞ");
});

test("オフライン履歴のタイトルだけを検索し、スコープとページング・IMEを維持",async({page,context})=>{
  await page.setViewportSize({width:375,height:667});
  let questions=0, historyCalls=0;
  await page.route("https://neglegere.com/api/pos/help",async route=>{
    const body=route.request().postDataJSON();
    const headers={"Access-Control-Allow-Origin":new URL(page.url()).origin,"Access-Control-Allow-Credentials":"true"};
    if(body.check)return route.fulfill({headers,json:{viewer:"a".repeat(64),limit:10,remaining:10}});
    if(body.thread==="list"){historyCalls++;return route.fulfill({headers,json:{threads:[],more:false,locked:false}});}
    questions++;return route.fulfill({headers,status:400,json:{}});
  });
  await page.goto("/");
  await page.getByRole("button",{name:"設定",exact:true}).click();
  await page.getByRole("link",{name:/AIチャット/}).click();
  await page.getByRole("combobox",{name:"AIの種類"}).selectOption("local");
  await page.getByRole("button",{name:"チャット履歴"}).click();
  const dialog=page.getByRole("dialog",{name:"チャット履歴"});
  await expect(dialog.getByText("まだ履歴はありません")).toBeVisible();
  await dialog.getByRole("button",{name:"履歴を閉じる"}).click();
  const stamp=await page.evaluate(()=>{
    const reg=JSON.parse(localStorage.getItem("neglegere-pos:registry")||"null");
    const active=localStorage.getItem(reg?.generation?"neglegere-pos:active:"+reg.generation:"neglegere-pos:active")||reg?.active||"default";
    return JSON.stringify([localStorage.getItem("pos.remote")||"",localStorage.getItem("pos.session")||"",reg?.generation||"",active]);
  });
  const scope=createHash("sha256").update(stamp).digest("hex");
  await page.evaluate(async scope=>{
    await new Promise<void>((resolve,reject)=>{
      const request=indexedDB.open("neglegere-pos-ruri-chat");
      request.onerror=()=>reject(request.error);
      request.onsuccess=()=>{
        const db=request.result, tx=db.transaction("threads","readwrite"), store=tx.objectStore("threads");
        tx.oncomplete=()=>{db.close();resolve();};tx.onerror=()=>reject(tx.error);
        const titles=["バーコード","バーコード設定","商品バーコード手順","バーコート","まったく違うタイトル","库存📦 返品","ＡＢＣ 商品登録",...Array.from({length:24},(_,i)=>"売上確認の会話"+(i+1))];
        titles.forEach((title,i)=>store.put({scope,id:"a-"+i,title,updated:new Date(Date.now()-i*1000).toISOString(),revision:1,messages:[{id:"q",q:"本文だけの秘密語",article:"new-product"}]}));
        store.put({scope:"test-foreign-scope",id:"foreign",title:"バーコード他店舗",updated:new Date().toISOString(),revision:1,messages:[]});
      };
    });
  },scope);
  await page.evaluate(()=>navigator.serviceWorker.ready.then(()=>true));
  await context.setOffline(true);
  const before=historyCalls;
  await page.getByRole("button",{name:"チャット履歴"}).click();
  const q=dialog.getByRole("searchbox",{name:"履歴を検索"});
  await q.fill("ﾊﾞｰｺｰﾄﾞ");
  const title=(name:string)=>dialog.getByRole("button",{name,exact:true});
  await expect(title("バーコード")).toBeVisible();
  await expect(title("バーコード設定")).toBeVisible();
  await expect(title("商品バーコード手順")).toBeVisible();
  await expect(title("バーコート")).toBeVisible();
  await expect(title("バーコード他店舗")).toHaveCount(0);
  const ordered=await dialog.locator(".thread-item button:first-child span").allTextContents();
  expect(ordered.indexOf("バーコード")).toBeLessThan(ordered.indexOf("バーコード設定"));
  expect(ordered.indexOf("バーコード設定")).toBeLessThan(ordered.indexOf("商品バーコード手順"));
  expect(ordered.indexOf("商品バーコード手順")).toBeLessThan(ordered.indexOf("バーコート"));
  await q.dispatchEvent("compositionstart");
  await q.fill("本文だけの秘密語");
  await page.waitForTimeout(400);
  await expect(dialog.locator(".thread-results")).toHaveAttribute("inert","");
  await expect(dialog.getByText("該当する履歴はありません")).toBeVisible();
  await q.dispatchEvent("compositionend",{data:"本文だけの秘密語"});
  await expect(dialog.getByText("該当する履歴はありません")).toBeVisible();
  await q.fill("売上確認");
  await expect(title("売上確認の会話1")).toBeVisible();
  await expect(title("売上確認の会話24")).toHaveCount(0);
  await dialog.getByRole("button",{name:/さらに表示/}).click();
  await expect(title("売上確認の会話24")).toBeVisible();
  await q.fill("库存📦");
  await expect(title("库存📦 返品")).toBeVisible();
  await q.fill("abc　商品登録");
  await expect(title("ＡＢＣ 商品登録")).toBeVisible();
  await q.fill("バーコード");
  await dialog.getByRole("button",{name:"バーコード のメニュー",exact:true}).click();
  await dialog.getByRole("button",{name:"名前を変更",exact:true}).click();
  await dialog.getByLabel("新しい名前").fill("バーコード名称変更");
  await dialog.getByRole("button",{name:"保存",exact:true}).click();
  await expect(title("バーコード名称変更")).toBeVisible();
  await expect(title("バーコード")).toHaveCount(0);
  await dialog.getByRole("button",{name:"バーコート のメニュー",exact:true}).click();
  await dialog.getByRole("button",{name:"削除",exact:true}).click();
  await dialog.getByRole("button",{name:"削除する",exact:true}).click();
  await expect(title("バーコート")).toHaveCount(0);
  await title("バーコード名称変更").click();
  await expect(page.getByText("本文だけの秘密語",{exact:true})).toBeVisible();
  expect(questions).toBe(0);expect(historyCalls).toBe(before);
  await page.getByRole("button",{name:"「ぽす」へ戻る",exact:true}).click();
  await page.locator(".shop-select").click();
  await page.getByRole("button",{name:"店舗管理",exact:true}).click();
  await page.getByRole("button",{name:"店舗を追加",exact:true}).click();
  const addScreen=page.locator(".shop-management-screen").filter({has:page.getByRole("heading",{name:"店舗を追加",exact:true})});
  await expect(addScreen).toBeVisible();
  await expect(page.locator("html")).not.toHaveAttribute("data-pos-detail-slide",/.+/);
  const newShop=addScreen.getByRole("textbox",{name:"店舗名",exact:true});
  await newShop.fill("合成新店舗");
  await expect(newShop).toHaveValue("合成新店舗");
  await Promise.all([page.waitForNavigation(),addScreen.getByRole("button",{name:"追加して切り替え",exact:true}).click()]);
  await page.getByRole("dialog",{name:"はじめてガイド"}).getByRole("button",{name:"スキップ",exact:true}).click({timeout:20000});
  await expect(page.locator(".shop-select span")).toHaveText("合成新店舗");
  await page.getByRole("button",{name:"設定",exact:true}).click();
  await page.getByRole("link",{name:/AIチャット/}).click();
  await page.getByRole("combobox",{name:"AIの種類"}).selectOption("local");
  await page.getByRole("button",{name:"チャット履歴"}).click();
  await expect(dialog.getByText("まだ履歴はありません")).toBeVisible();
  await dialog.getByRole("searchbox",{name:"履歴を検索"}).fill("バーコード");
  await expect(dialog.getByText("該当する履歴はありません")).toBeVisible();
  expect(questions).toBe(0);

});

test.describe("クラウドAPIモック（SW非介在）",()=>{
  test.use({serviceWorkers:"block"});
test("クラウド履歴: 元の検索語をサーバーへ送り順位ページング、IME・古い応答・アカウント切替を保護",async({page})=>{
  await page.setViewportSize({width:375,height:667});
  const a="a".repeat(64),b="b".repeat(64);
  let viewer=a, questions=0;
  const requested:{viewer:string;search:string;offset:number}[]=[];
  const rows=Array.from({length:125},(_,i)=>({id:"ordered-"+i,revision:1,title:"バーコード "+String(i+1).padStart(3,"0"),updated:new Date(Date.now()-i*60000).toISOString()}));
  const stale={id:"stale",title:"古い応答で出てはいけない",revision:1,updated:new Date().toISOString()};
  let releaseOld!:()=>void, releaseAccount!:()=>void;
  const old=new Promise<void>(resolve=>releaseOld=resolve),account=new Promise<void>(resolve=>releaseAccount=resolve);
  await page.route("https://neglegere.com/api/pos/help",async route=>{
    const body=route.request().postDataJSON();
    const headers={"Access-Control-Allow-Origin":new URL(page.url()).origin,"Access-Control-Allow-Credentials":"true"};
    const reply=(json:unknown)=>route.fulfill({headers,json});
    if(body.check)return reply({viewer,limit:10,remaining:10});
    if(body.thread!=="list"){questions++;return route.fulfill({headers,status:400,json:{}});}
    requested.push({viewer:body.viewer,search:body.search,offset:body.offset});
    if(body.viewer===a&&body.search==="遅い検索"){await old;return reply({threads:[stale],more:false,locked:false});}
    if(body.viewer===a&&body.search==="切替中検索"){await account;return reply({threads:[stale],more:false,locked:false});}
    if(body.viewer===a&&body.search==="ﾊﾞｰｺｰﾄﾞ"){
      return reply({threads:rows.slice(body.offset,body.offset+50),more:body.offset+50<rows.length,locked:false});
    }
    return reply({threads:[],more:false,locked:false});
  });
  try{
    await page.goto("/");
    await page.getByRole("button",{name:"AIチャット",exact:true}).click();
    await page.getByRole("button",{name:"チャット履歴",exact:true}).click();
    const dialog=page.getByRole("dialog",{name:"チャット履歴"});
    const q=dialog.getByRole("searchbox",{name:"履歴を検索"});
    await expect(dialog.getByText("まだ履歴はありません")).toBeVisible();
    await q.fill("遅い検索");
    await expect.poll(()=>requested.map(r=>r.search),{timeout:15000}).toContain("遅い検索");
    await q.fill("ﾊﾞｰｺｰﾄﾞ");
    await expect(dialog.getByRole("button",{name:"バーコード 001",exact:true})).toBeVisible();
    releaseOld();
    await expect(dialog.getByRole("button",{name:"バーコード 050",exact:true})).toBeVisible();
    await expect(dialog.getByText(stale.title)).toHaveCount(0);
    await dialog.getByRole("button",{name:"さらに表示",exact:true}).click();
    await expect(dialog.getByRole("button",{name:"バーコード 100",exact:true})).toBeVisible();
    await dialog.getByRole("button",{name:"さらに表示",exact:true}).click();
    await expect(dialog.getByRole("button",{name:"バーコード 125",exact:true})).toBeVisible();
    expect(await dialog.locator(".thread-item button:first-child span").allTextContents()).toEqual(rows.map(r=>r.title));
    expect(requested.filter(r=>r.search==="ﾊﾞｰｺｰﾄﾞ").map(r=>r.offset)).toEqual([0,50,100]);
    const count=requested.length;
    await q.dispatchEvent("compositionstart");
    await q.fill("切替中検索");
    await page.waitForTimeout(400);
    expect(requested.length).toBeGreaterThan(count);
    await expect(dialog.locator(".thread-results")).toHaveAttribute("inert","");
    await q.dispatchEvent("compositionend",{data:"切替中検索"});
    await expect.poll(()=>requested.map(r=>r.search),{timeout:15000}).toContain("切替中検索");
    viewer=b;
    await page.evaluate(()=>window.dispatchEvent(new Event("focus")));
    await expect(dialog).toHaveCount(0);
    releaseAccount();
    await page.getByRole("button",{name:"チャット履歴",exact:true}).click();
    await expect(dialog.getByText("まだ履歴はありません")).toBeVisible();
    await q.fill("ﾊﾞｰｺｰﾄﾞ");
    await expect(dialog.getByText("該当する履歴はありません")).toBeVisible();
    await expect.poll(()=>requested.at(-1)).toEqual({viewer:b,search:"ﾊﾞｰｺｰﾄﾞ",offset:0});
    await expect(dialog.getByText("該当する履歴はありません")).toBeVisible();
    await expect(dialog.getByText(stale.title)).toHaveCount(0);
    expect(questions).toBe(0);
  }finally{releaseOld();releaseAccount();}
});

});
