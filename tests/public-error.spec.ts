import {test,expect} from "@playwright/test";
test.use({serviceWorkers:"block"});
const rawSecret="CUSTOMER-SECRET-TEST-123456";
test("商品保存の端末エラーは安全な日本語を表示し、商品を失わず再試行",async({page})=>{
  await page.addInitScript(secret=>{
    Object.defineProperty(navigator,"standalone",{get:()=>true});
    const state=window as unknown as {testStorageError:boolean};
    state.testStorageError=false;
    const original=IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add=function(value:unknown,key?:IDBValidKey){
      if(state.testStorageError&&this.name==="products")throw new DOMException("Attempt to get count from database without an in-progress transaction "+secret,"UnknownError");
      return original.call(this,value,key);
    };
  },rawSecret);
  await page.setViewportSize({width:375,height:667});
  await page.route("https://neglegere.com/**",route=>route.abort());
  await page.goto("/");
  await page.getByRole("button",{name:"商品",exact:true}).click();
  await page.getByRole("button",{name:"商品を登録",exact:true}).click();
  await page.getByLabel("商品名").fill("合成テスト商品");
  await page.getByLabel("価格（円）").fill("150");
  await page.evaluate(()=>{(window as unknown as {testStorageError:boolean}).testStorageError=true;});
  await page.getByRole("button",{name:"保存する",exact:true}).click();
  const recovery=page.getByRole("dialog",{name:"操作の確認と回復"});
  await expect(recovery).toContainText("端末データの処理を完了できませんでした");
  await expect(recovery).not.toContainText(rawSecret);
  await expect(recovery).not.toContainText("UnknownError");
  await recovery.getByRole("button",{name:"戻る"}).click();
  await expect(page.getByLabel("商品名")).toHaveValue("合成テスト商品");
  await page.evaluate(()=>{(window as unknown as {testStorageError:boolean}).testStorageError=false;});
  await page.getByRole("button",{name:"保存する",exact:true}).click();
  await expect(page.getByText("合成テスト商品",{exact:true})).toBeVisible();
});

test("クラウドAIの技術エラー・秘密情報を表示せず、業務上の質問上限は維持",async({page})=>{
  let count=0;
  await page.route("https://neglegere.com/**",route=>route.abort());
  await page.route("https://neglegere.com/api/pos/help",async route=>{
    const body=route.request().postDataJSON();
    const headers={"Access-Control-Allow-Origin":new URL(page.url()).origin,"Access-Control-Allow-Credentials":"true"};
    if(body.check)return route.fulfill({headers,json:{remaining:10,limit:10}});
    count++;
    return route.fulfill({headers,status:count===1?500:429,json:{error:count===1?"SQL error: SELECT token "+rawSecret:"本日の10問に達しました"}});
  });
  await page.setViewportSize({width:375,height:667});
  await page.goto("/");
  await page.getByRole("button",{name:"設定",exact:true}).click();
  await page.getByRole("link",{name:/AIチャット/}).click();
  const q=page.getByRole("textbox",{name:"質問"}),send=page.getByRole("button",{name:"送信"});
  await q.fill("返品の方法は？");await send.click();
  const log=page.getByRole("log");
  await expect(log.getByRole("alert").last()).toContainText("送信できませんでした。もう一度お試しください。");
  await expect(log).not.toContainText(rawSecret);
  await expect(log).not.toContainText("SQL error");
  await q.fill("もう一度");await send.click();
  await expect(log.getByRole("alert").last()).toContainText("本日の10問に達しました");
  expect(count).toBe(2);
});

test("不明なページも日本語の復旧案内を表示",async({page})=>{
  await page.route("https://neglegere.com/**",route=>route.abort());
  const response=await page.goto("/missing-pos-test-page");
  expect(response?.status()).toBe(404);
  await expect(page.getByRole("heading",{name:"ページが見つかりません"})).toBeVisible();
  await expect(page.getByRole("link",{name:"ぽすへ戻る"})).toHaveAttribute("href","/");
  await expect(page.getByText("This page could not be found")).toHaveCount(0);
});

test("描画時の未知例外を日本語だけ表示し、再試行して保存済み商品を復元",async({page})=>{
  await page.route("https://neglegere.com/**",route=>route.abort());
  await page.setViewportSize({width:375,height:667});
  await page.goto("/");
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  await button("商品").click();
  await button("商品を登録").click();
  await page.getByLabel("商品名").fill("境界テスト商品");
  await page.getByLabel("価格（円）").fill("12345");
  await button("保存する").click();
  await expect(page.getByText("境界テスト商品",{exact:true})).toBeVisible();
  await button("設定").click();
  await page.evaluate(secret=>{
    const w=window as unknown as {restoreNumberFormat?:()=>void};
    const original=Number.prototype.toLocaleString;
    Number.prototype.toLocaleString=function(this:number,...args:Parameters<typeof original>){
      if(Number(this)===12345)throw new Error("unexpected render failure "+secret);
      return original.apply(this,args);
    };
    w.restoreNumberFormat=()=>{Number.prototype.toLocaleString=original;};
  },rawSecret);
  await button("商品").click();
  await expect(page.getByRole("heading",{name:"画面を表示できませんでした"})).toBeVisible();
  await expect(page.getByRole("alert").filter({hasText:"画面を表示できませんでした"})).toContainText("保存済みのデータは削除しません。");
  await expect(page.locator("body")).not.toContainText(rawSecret);
  await expect(page.locator("body")).not.toContainText("unexpected render failure");
  await page.evaluate(()=>{(window as unknown as {restoreNumberFormat:()=>void}).restoreNumberFormat();});
  await button("もう一度試す").click();
  await button("商品").click();
  await expect(page.getByText("境界テスト商品",{exact:true})).toBeVisible();
});
