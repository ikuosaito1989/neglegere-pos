import {test,expect,type Page} from "@playwright/test";
test.use({viewport:{width:375,height:667},reducedMotion:"reduce",serviceWorkers:"block"});
const b=(page:Page,name:string)=>page.getByRole("button",{name,exact:true});
const rows=(page:Page)=>page.locator("main button.line.text-left");
const first=(page:Page)=>rows(page).first().locator("b").first();
async function filter(page:Page,name:string,value:string){
  await b(page,"絞り込み・並び替え").click();
  const sheet=page.getByRole("dialog",{name:"絞り込み・並び替え"});
  await sheet.getByLabel(name).selectOption(value);
  await sheet.getByRole("button",{name:/件の商品を表示|条件を適用/}).click();
}
async function finish(page:Page){
  const done=b(page,"完了");
  if(await done.isVisible())await done.click();
}
async function seed(page:Page){
  await page.addInitScript(()=>Object.defineProperty(navigator,"standalone",{value:true}));
  await page.context().route("**/*",route=>/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(route.request().url())?route.continue():route.abort());
  await page.goto("/");await expect(b(page,"商品一覧から追加")).toBeEnabled({timeout:30000});
  await page.evaluate(()=>new Promise<void>((resolve,reject)=>{
    const req=indexedDB.open("neglegere-pos");req.onerror=()=>reject(req.error);
    req.onsuccess=()=>{
      const db=req.result,tx=db.transaction("products","readwrite"),store=tx.objectStore("products");
      tx.oncomplete=()=>{db.close();resolve();};tx.onabort=()=>reject(tx.error);
      const add=(i:number,name:string,category:string,price:number,scanCode?:string)=>store.add({id:"P"+String(i).padStart(16,"0"),name,category,price,stock:3,taxRate:0,productNumber:i,scanCode:scanCode??null,createdAt:i,updatedAt:i});
      add(1,"ホットコーヒー","飲料",350,"4901234567894");add(2,"ホットコーヒー 大","飲料",450);add(3,"ホットコーヒー 小","飲料",250);
      add(4,"アイスコーヒー","飲料",320);add(5,"あめ2","菓子",80);add(6,"白いマグカップ","雑貨",700);
      const colors=["赤","白","青","紺","紫","茶","黄","金"],categories=["文具","布製品","玩具","家庭用品","食品","アクセサリー","日用品"],things=["鉛筆","消しゴム","ハンカチ","小皿","積み木","ボタン","ノート","リボン"];
      for(let i=7;i<=10020;i++)add(i,"合成"+colors[i%8]+things[Math.floor(i/8)%8]+" "+Math.floor(i/64)+"号",categories[i%7],100+i%900);
    };
  }));
  await page.reload();await expect(b(page,"商品")).toBeEnabled({timeout:30000});
}
test("1万商品一覧の正規化・順位・番号・絞込・並べ替え・IME・編集後更新",async({page},info)=>{
  test.setTimeout(150000);await seed(page);
  const start=await page.evaluate(()=>performance.now());await b(page,"商品").click();
  await expect(page.getByText("10,020件の商品",{exact:true})).toBeVisible({timeout:35000});
  const initialListMs=Math.round(await page.evaluate(()=>performance.now())-start);
  await expect(rows(page)).toHaveCount(20);await b(page,"次へ").click();await expect(page.getByText("2 / 501 ページ",{exact:true})).toBeVisible();
  const input=page.getByRole("searchbox",{name:"商品検索"}),timings:{query:string;elapsedMs:number}[]=[];
  async function measured(query:string,name:string){
    const start=await page.evaluate(()=>performance.now());await input.fill(query);await expect(first(page)).toHaveText(name);
    timings.push({query,elapsedMs:Math.round(await page.evaluate(()=>performance.now())-start)});
  }
  await measured("あめ２","あめ2");await expect(rows(page)).toHaveCount(1);
  await measured("ほっとこーひー","ホットコーヒー");await expect(rows(page)).toHaveCount(3);
  await filter(page,"並べ替え","price-asc");
  await expect(first(page)).toHaveText("ホットコーヒー");
  await expect(rows(page).nth(1).locator("b").first()).toHaveText("ホットコーヒー 小");
  await filter(page,"カテゴリーで絞り込む","category:雑貨");
  // A cold catalog may still be deriving readings from the local dictionary.
  // Do not confuse partial/no current rows with a verified zero-result search.
  const zeroStart=await page.evaluate(()=>performance.now());
  await expect(page.getByText("0件の商品",{exact:true})).toBeVisible({timeout:35000});
  await expect(page.getByText("読み方でも探しています…",{exact:true})).toHaveCount(0);
  await expect(page.getByText("該当する商品はありません。")).toBeVisible();
  await expect(rows(page)).toHaveCount(0);
  timings.push({query:"カテゴリー:雑貨の確定0件",elapsedMs:Math.round(await page.evaluate(()=>performance.now())-zeroStart)});
  await filter(page,"カテゴリーで絞り込む","all");
  const fuzzyStart=await page.evaluate(()=>performance.now());
  await input.fill("ホトコーヒー");await expect(rows(page).filter({hasText:"ホットコーヒー"}).first()).toBeVisible();
  timings.push({query:"ホトコーヒー",elapsedMs:Math.round(await page.evaluate(()=>performance.now())-fuzzyStart)});
  const rapidStart=await page.evaluate(()=>performance.now());
  for(const q of ["ホ","ホッ","ホット","ホトコーヒー","あめ２"])await input.fill(q);
  await expect(first(page)).toHaveText("あめ2");
  timings.push({query:"5連続入力",elapsedMs:Math.round(await page.evaluate(()=>performance.now())-rapidStart)});
  await input.dispatchEvent("compositionstart",{data:""});await input.fill("あ");
  await expect(page.locator("main [inert][aria-busy=true]")).toHaveCount(1);
  await expect(page.getByText("検索中…",{exact:true})).toBeVisible();
  await input.fill("あめ２");await input.dispatchEvent("compositionend",{data:"あめ２"});
  await expect(page.locator("main [inert][aria-busy=true]")).toHaveCount(0);await expect(first(page)).toHaveText("あめ2");
  await measured("Ｎｏ．００１","ホットコーヒー");await measured("4901234567894","ホットコーヒー");
  await input.fill("4901234567895");await expect(page.getByText("該当する商品はありません。")).toBeVisible();
  await measured("P0000000000000001","ホットコーヒー");
  await page.screenshot({path:info.outputPath("search-375.png"),animations:"disabled"});
  await rows(page).first().click();await page.getByLabel("商品名",{exact:true}).fill("更新した架空飲料");await b(page,"保存する").click();
  await expect(input).toHaveValue("P0000000000000001");await expect(first(page)).toHaveText("更新した架空飲料");
  await measured("更新した架空飲料","更新した架空飲料");
  const timing={catalog:10020,initialListMs,queryToSettledMs:timings};
  await info.attach("search-ui-timing.json",{body:JSON.stringify(timing),contentType:"application/json"});console.log("search-ui-timing",JSON.stringify(timing));
});
test("レジの検索・IME・番号・明示選択から加算、近似入力だけではカートに入れない",async({page},info)=>{
  test.setTimeout(120000);await seed(page);await b(page,"レジ").click();
  await expect(b(page,"商品一覧から追加")).toBeEnabled({timeout:35000});await b(page,"商品一覧から追加").click();
  const input=page.getByRole("searchbox",{name:"商品検索"}),cart=page.getByRole("region",{name:"カート",exact:true});
  await input.fill("ホトコーヒー");await expect(rows(page).filter({hasText:"ホットコーヒー"}).first()).toBeVisible();
  await expect(cart.getByText("カートは空です")).toBeAttached();
  await input.dispatchEvent("compositionstart",{data:""});await input.fill("あ");
  await expect(page.locator("main [inert][aria-busy=true]")).toHaveCount(1);
  await input.fill("あめ２");await input.dispatchEvent("compositionend",{data:"あめ２"});await expect(first(page)).toHaveText("あめ2");
  await filter(page,"カテゴリーで絞り込む","category:飲料");await expect(page.getByText("該当する商品はありません。")).toBeVisible();
  await filter(page,"カテゴリーで絞り込む","all");await input.fill("No.001");await expect(first(page)).toHaveText("ホットコーヒー");
  await expect(cart.getByText("カートは空です")).toBeAttached();await page.screenshot({path:info.outputPath("picker-375.png"),animations:"disabled"});
  await rows(page).first().click();await expect(cart.getByText("ホットコーヒー",{exact:true})).toBeVisible();
  await expect(cart.locator(".quantity.text-sm")).toHaveText("1 点");await expect(page.getByLabel("合計金額（円）")).toHaveValue("350");
});

test("店舗切替で旧店舗の検索索引を再利用しない",async({page})=>{
  await page.addInitScript(()=>Object.defineProperty(navigator,"standalone",{value:true}));
  await page.context().route("**/*",route=>/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(route.request().url())?route.continue():route.abort());
  await page.goto("/");
  await expect(b(page,"商品")).toBeEnabled({timeout:30000});
  await b(page,"商品").click();
  async function add(name:string){
    await b(page,"商品を登録").click();
    await page.getByLabel("商品名",{exact:true}).fill(name);
    await page.getByLabel("価格（円）").fill("300");
    await b(page,"保存する").click();
    await expect(page.getByText(name,{exact:true})).toBeVisible();
  }
  await add("合成カフェラテ");
  const search=page.getByRole("searchbox",{name:"商品検索"});
  await search.fill("合成かふぇらて");
  await expect(page.getByText("合成カフェラテ",{exact:true})).toBeVisible();
  await finish(page);
  await page.locator(".shop-select").click();
  await b(page,"店舗管理").click();await b(page,"店舗を追加").click();
  await page.getByLabel("店舗名",{exact:true}).fill("合成支店");
  await Promise.all([page.waitForNavigation(),b(page,"追加して切り替え").click()]);
  await page.getByRole("dialog",{name:"はじめてガイド"}).getByRole("button",{name:"スキップ",exact:true}).click({timeout:20000});
  await expect(page.locator(".shop-select span")).toHaveText("合成支店");
  expect(await page.evaluate(()=>localStorage.getItem("pos.remote"))).toBe("");
  await b(page,"商品").click();
  await add("合成カフェラッテ支店");
  await add("靴下");
  await search.fill("合成カフェラテ");
  await expect(page.getByText("合成カフェラテ",{exact:true})).toHaveCount(0);
  await expect(page.getByText("合成カフェラッテ支店",{exact:true})).toBeVisible();
  await search.fill("くつした");
  await expect(page.getByText("靴下",{exact:true})).toBeVisible({timeout:30000});
  await finish(page);
  await page.locator(".shop-select").click();
  await Promise.all([page.waitForNavigation(),b(page,"店舗1").click()]);
  await expect(page.locator(".shop-select span")).toHaveText("店舗1");
  await b(page,"商品").click();
  await search.fill("合成カフェラテ");
  await expect(page.getByText("合成カフェラテ",{exact:true})).toBeVisible();
  await expect(page.getByText("合成カフェラッテ支店",{exact:true})).toHaveCount(0);
  await search.fill("くつした");
  await expect(page.getByText("靴下",{exact:true})).toHaveCount(0);
});

test("日本語の読み／在庫フィルタ／縮小した検索画面／印刷検索を共通操作", async({page},info)=>{
  test.setTimeout(90000);
  const width=info.project.name.includes("390")?390:375,height=width===390?844:667;
  await page.setViewportSize({width,height});
  await page.addInitScript(()=>Object.defineProperty(navigator,"standalone",{value:true}));
  await page.route("**/*",r=>new URL(r.request().url()).origin===new URL(info.project.use.baseURL!).origin?r.continue():r.abort());
  await page.goto("/");
  await expect(b(page,"商品")).toBeEnabled({timeout:30000});
  await page.evaluate(()=>new Promise<void>((resolve,reject)=>{
    const req=indexedDB.open("neglegere-pos");
    req.onerror=()=>reject(req.error);
    req.onsuccess=()=>{
      const db=req.result,tx=db.transaction("products","readwrite"),store=tx.objectStore("products");
      [["靴下",0],["牛乳",3],["抹茶",null],["靴下セット",2]].forEach(([name,stock],i)=>store.add({
        id:"P"+String(i+1).padStart(16,"0"),productNumber:i+1,name,category:i===1||i===2?"飲料":"雑貨",price:100*(i+1),stock,taxRate:0,createdAt:i+1,updatedAt:i+1
      }));
      tx.oncomplete=()=>{db.close();resolve();};tx.onabort=()=>reject(tx.error);
    };
  }));
  await page.reload();
  await b(page,"商品").click();
  const input=page.getByRole("searchbox",{name:"商品検索"});
  await input.fill("くつ");
  await expect(page.getByText("靴下",{exact:true})).toBeVisible({timeout:30000});
  await expect(page.getByText("靴下セット",{exact:true})).toBeVisible();
  await expect(page.getByRole("button",{name:"完了",exact:true})).toBeVisible();
  await page.setViewportSize({width,height:390});
  await expect(page.locator(".search-focus-surface[data-search-focus]")).toBeVisible();
  const region=await page.locator(".search-focus-surface[data-search-focus]").boundingBox();
  expect(region?.height).toBeLessThanOrEqual(405);
  await page.screenshot({path:info.outputPath(`316-search-${width}.png`),animations:"disabled"});
  await page.setViewportSize({width,height});
  await expect(page.getByRole("button",{name:"完了",exact:true})).toBeHidden();
  await b(page,"絞り込み・並び替え").click();
  const sheet=page.getByRole("dialog",{name:"絞り込み・並び替え"});
  await sheet.getByRole("button",{name:"在庫なし",exact:true}).click();
  await expect(sheet.getByRole("button",{name:"1件の商品を表示"})).toBeVisible();
  await page.screenshot({path:info.outputPath(`316-stock-${width}.png`),animations:"disabled"});
  await sheet.getByRole("button",{name:"1件の商品を表示"}).click();
  await expect(rows(page)).toHaveCount(1);
  await expect(page.getByText("在庫なし",{exact:true})).toBeVisible();
  await page.screenshot({path:info.outputPath(`316-stock-result-${width}.png`),animations:"disabled"});
  await b(page,"絞り込み・並び替え").click();
  await sheet.getByRole("button",{name:"リセット",exact:true}).click();
  await sheet.getByRole("button",{name:"2件の商品を表示"}).click();
  await b(page,"レジ").click();
  await b(page,"商品一覧から追加").click();
  await page.getByRole("searchbox",{name:"商品検索"}).fill("ぎゅうにゅう");
  await expect(page.getByText("牛乳",{exact:true}).filter({visible:true})).toBeVisible({timeout:30000});
  await page.screenshot({path:info.outputPath(`316-register-search-${width}.png`),animations:"disabled"});
  await finish(page);await b(page,"バーコード").click();await b(page,"印刷する商品を選ぶ").click();
  const picker=page.getByRole("dialog",{name:"印刷する商品"});
  await picker.getByRole("searchbox",{name:"商品検索"}).fill("まっちゃ");
  await expect(picker.getByText("抹茶",{exact:true})).toBeVisible({timeout:30000});
  await page.screenshot({path:info.outputPath(`316-print-search-${width}.png`),animations:"disabled"});
  await picker.getByRole("button",{name:"完了",exact:true}).click();
  await expect(picker.getByRole("button",{name:"決定",exact:true})).toBeVisible();
});
