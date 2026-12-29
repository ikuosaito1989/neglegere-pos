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
  await expect(row("商品CSVを一括で取り込む")).toBeVisible();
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
  await page.getByRole("combobox",{name:"チャットのモデル"}).selectOption("local");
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
        const titles=["バーコード","バーコード設定","商品バーコード手順","バーコート","まったく違うタイトル",...Array.from({length:24},(_,i)=>"売上確認の会話"+(i+1))];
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
  await expect(title("バーコード")).toBeVisible();
  await q.dispatchEvent("compositionend",{data:"本文だけの秘密語"});
  await expect(dialog.getByText("該当する履歴はありません")).toBeVisible();
  await q.fill("売上確認");
  await expect(title("売上確認の会話1")).toBeVisible();
  await expect(title("売上確認の会話24")).toHaveCount(0);
  await dialog.getByRole("button",{name:/さらに表示/}).click();
  await expect(title("売上確認の会話24")).toBeVisible();
  await q.fill("バーコード");
  await title("バーコード").click();
  await expect(page.getByText("本文だけの秘密語",{exact:true})).toBeVisible();
  expect(questions).toBe(0);expect(historyCalls).toBe(before);
});
