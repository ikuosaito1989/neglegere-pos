import {test,expect,type Page} from "@playwright/test";
import {writeBarcode} from "zxing-wasm/writer";
import {RURI_ASSETS,RURI_CACHE,RURI_READY,RURI_REVISION} from "../lib/manual-ruri-model";
import vectors from "../lib/product-category-vectors.json";

const b=(page:Page,name:string)=>page.getByRole("button",{name,exact:true});
const nameField=(page:Page)=>page.getByLabel("商品名",{exact:true});
const category=(page:Page)=>page.getByLabel("カテゴリー",{exact:true});
async function openNew(page:Page){await b(page,"商品").click();await b(page,"商品を登録").click();await expect(page.getByRole("heading",{name:"新規商品"})).toBeVisible();}
async function save(page:Page){await page.getByLabel("価格（円）").fill("100");await b(page,"保存する").click();await expect(page.getByRole("heading",{name:"新規商品"})).toBeHidden();}
async function putCategories(page:Page,names:string[]){await page.evaluate(names=>new Promise<void>((resolve,reject)=>{const req=indexedDB.open("neglegere-pos");req.onerror=()=>reject(req.error);req.onsuccess=()=>{const db=req.result,tx=db.transaction("categories","readwrite");for(const name of names)tx.objectStore("categories").put({id:crypto.randomUUID(),name,createdAt:1,updatedAt:1});tx.oncomplete=()=>{db.close();resolve();};tx.onabort=()=>reject(tx.error);};}),names);}

test("320px新規商品は確かなカテゴリーを初期選択し、IME・明示なし・手動・編集・複製を守る",async({page})=>{
  await page.setViewportSize({width:320,height:720});await page.goto("/");await openNew(page);
  const name=nameField(page),cat=category(page);
  await name.fill("なっちゃん");await expect(cat).toHaveValue("category:飲料");
  await expect(page.getByText("（自動候補・変更可）")).toBeVisible();
  await name.fill("コーラ味グミ");await expect(cat).toHaveValue("category:食品");
  // Real IME lifecycle is represented by browser composition events here;
  // the OS Japanese keyboard itself remains a separate device test.
  await name.dispatchEvent("compositionstart");await name.fill("ジンジャエール");await expect(cat).toHaveValue("category:");
  await name.dispatchEvent("compositionend",{data:"ジンジャエール"});await expect(cat).toHaveValue("category:飲料");
  await name.fill("ｼﾞﾝｼﾞｬｰｴｰﾙ");await expect(cat).toHaveValue("category:飲料");
  await name.fill("コーラルピンク");await expect(cat).toHaveValue("category:");
  // Opening/choosing the already-selected blank is still an intentional choice.
  await cat.dispatchEvent("pointerdown",{pointerType:"touch",isPrimary:true});
  await name.fill("クッキー");await expect(cat).toHaveValue("category:");
  await cat.selectOption("new");const custom=page.getByLabel(/新しいカテゴリー名/);await custom.fill("店独自");
  await name.fill("ポカリ");await expect(cat).toHaveValue("new");await expect(custom).toHaveValue("店独自");
  await save(page);await expect(page.getByText("ポカリ",{exact:true})).toBeVisible();
  await page.getByRole("button",{name:/ポカリ No\./}).click();await expect(cat).toHaveValue("category:店独自");
  await name.fill("紅茶");await expect(cat).toHaveValue("category:店独自");await save(page);
  await page.getByRole("button",{name:/紅茶 No\./}).click();await b(page,"複製").click();
  await expect(page.getByRole("heading",{name:"新規商品"})).toBeVisible();
  await name.fill("ゴルフボール");await expect(cat).toHaveValue("category:店独自");
});

test("既存店舗の同義・具体的カテゴリーを優先して保存し、別カテゴリーを勝手に作らない",async({page})=>{
  await page.goto("/");await b(page,"商品").click();await expect(b(page,"商品を登録")).toBeVisible();await putCategories(page,["ドリンク","お菓子","店独自"]);await page.reload();
  await openNew(page);await nameField(page).fill("コーラ");await expect(category(page)).toHaveValue("category:ドリンク");await save(page);
  await openNew(page);await nameField(page).fill("手作りクッキー");await expect(category(page)).toHaveValue("category:お菓子");await save(page);
  const records=await page.evaluate(()=>new Promise<{cats:string[];rows:{name:string;category:string}[]}>((resolve,reject)=>{const req=indexedDB.open("neglegere-pos");req.onerror=()=>reject(req.error);req.onsuccess=()=>{const db=req.result,tx=db.transaction(["products","categories"]),r=tx.objectStore("products").getAll(),c=tx.objectStore("categories").getAll();tx.oncomplete=()=>{resolve({cats:c.result.map(x=>x.name),rows:r.result.map(x=>({name:x.name,category:x.category}))});db.close();};tx.onabort=()=>reject(tx.error);};}));
  expect(records.cats.sort()).toEqual(["お菓子","ドリンク","店独自"].sort());expect(records.rows).toEqual(expect.arrayContaining([{name:"コーラ",category:"ドリンク"},{name:"手作りクッキー",category:"お菓子"}]));
});

test("JANの正確な分類は名前だけでは不明でも優先、遅延候補と再反映は手動選択を上書きしない",async({page})=>{
  const code="4902102072618";let release!:()=>void;const gate=new Promise<void>(resolve=>release=resolve);let delayed=false;
  await page.route("https://opendata.neglegere.com/v1/**",async route=>{
    if(!route.request().url().includes("/open-facts-jan/by-key/"+code))return route.fulfill({status:404,headers:{"Access-Control-Allow-Origin":"*"}});
    if(delayed)await gate;
    return route.fulfill({json:[{code,product_name:"合成ブランドX",_source:"food",categories_tags:"en:beverages,en:colas"}],headers:{"Access-Control-Allow-Origin":"*"}});
  });
  await page.addInitScript(()=>{navigator.mediaDevices.getUserMedia=async()=>{const c=document.createElement("canvas");c.width=480;c.height=360;c.getContext("2d")!.fillRect(0,0,480,360);return c.captureStream(15);};});
  const {image}=await writeBarcode(code,{format:"EAN13",scale:5,addQuietZones:true});if(!image)throw Error("missing fixture");const buffer=Buffer.from(await image.arrayBuffer());
  await page.goto("/");await openNew(page);
  const scan=async()=>{await page.getByRole("button",{name:/商品バーコードをスキャン/}).click();await page.locator(".scanner[data-full=true] input[type=file]").setInputFiles({name:"jan.png",mimeType:"image/png",buffer});};
  await scan();await expect(nameField(page)).toHaveValue("合成ブランドX");await expect(category(page)).toHaveValue("category:飲料");
  await nameField(page).fill("コーラ味グミ");await expect(category(page)).toHaveValue("category:食品");
  await page.locator(".productMasterApply").click();await expect(category(page)).toHaveValue("category:飲料");
  await b(page,"商品コードを外す").click();await nameField(page).fill("");delayed=true;
  await scan();await expect(nameField(page)).toHaveAttribute("aria-busy","true");
  await category(page).selectOption("category:");release();
  await expect(page.locator(".productMasterApply")).toContainText("合成ブランドX");await page.locator(".productMasterApply").click();
  await expect(nameField(page)).toHaveValue("合成ブランドX");await expect(category(page)).toHaveValue("category:");
});

test("準備済みRuriは確信の高い候補だけ初期選択、低信頼は選択肢、手動操作後の遅延結果は無効",async({page,context,browserName})=>{
  test.skip(browserName==="webkit","合成キャッシュのChromiumモック。物理キーボード・WebKitは別途");
  const drink=vectors.rows.find(r=>r.category==="飲料")!.vector,food=vectors.rows.find(r=>r.category==="食品")!.vector;
  const avg=drink.map((v,i)=>v+food[i]),norm=Math.hypot(...avg),ambiguous=avg.map(v=>v/norm);
  await page.addInitScript(({drink,ambiguous})=>{
    const w=window as unknown as {categoryRuriCalls:unknown[]};w.categoryRuriCalls=[];const Original=Worker;
    class MockWorker{onmessage:((e:MessageEvent)=>void)|null=null;onerror=null;onmessageerror=null;terminate(){};
      postMessage(m:{id:number;operation:string;download?:boolean;texts?:string[];document?:boolean}){
        w.categoryRuriCalls.push(m);
        const r=m.operation==="load"?{id:m.id,kind:"ready"}:{id:m.id,kind:"result",vectors:[m.texts?.[0]?.includes("曖昧")?ambiguous:drink]};
        // Intentionally deliver a late message even after terminate: the
        // app's own generation/selection guards must reject it.
        setTimeout(()=>this.onmessage?.(new MessageEvent("message",{data:r})),m.operation==="load"?0:1200);
      }
    }
    window.Worker=new Proxy(Original,{construct(target,args){return String(args[0]).includes("manual-ruri-worker.js")?new MockWorker():Reflect.construct(target,args);}}) as typeof Worker;
  },{drink,ambiguous});
  await context.route("**/*",route=>["localhost","127.0.0.1"].includes(new URL(route.request().url()).hostname)?route.continue():route.abort());
  await page.goto("/");await b(page,"商品").click();await putCategories(page,["ドリンク"]);
  await page.evaluate(async({assets,cache,ready,revision})=>{const c=await caches.open(cache);for(const a of assets)await c.put(new URL(a.url,location.href).href,new Response("model-fixture"));localStorage.setItem(ready,revision);},{assets:RURI_ASSETS,cache:RURI_CACHE,ready:RURI_READY,revision:RURI_REVISION});
  await page.reload();
  await openNew(page);const name=nameField(page),cat=category(page);
  await name.fill("特製ミニボトル");await expect(cat).toHaveValue("category:ドリンク",{timeout:10000});
  await name.fill("曖昧な特製セット");await expect(cat).toHaveValue("category:");
  await expect(cat.locator('optgroup[label="商品名からの候補（自動選択なし）"] option')).toHaveCount(3,{timeout:10000});await expect(cat).toHaveValue("category:");
  await expect(page.getByRole("group",{name:"商品名からのカテゴリー候補"}).getByRole("button")).toHaveCount(3);
  await name.fill("特製限定ボトル");
  await expect.poll(()=>page.evaluate(()=>(window as unknown as {categoryRuriCalls:{texts?:string[]}[]}).categoryRuriCalls.some(m=>m.texts?.[0]==="特製限定ボトル"))).toBe(true);
  await cat.selectOption("category:");await page.waitForTimeout(1500);await expect(cat).toHaveValue("category:");
  await name.fill("コーラ");await expect(cat).toHaveValue("category:");
  const calls=await page.evaluate(()=>(window as unknown as {categoryRuriCalls:{operation:string;download?:boolean;document?:boolean;texts?:string[]}[]}).categoryRuriCalls);
  expect(calls.filter(c=>c.operation==="load").every(c=>c.download===false)).toBe(true);
  expect(calls.filter(c=>c.operation==="embed").every(c=>c.document===false&&c.texts?.length===1)).toBe(true);
});


test("モデル未準備でも曖昧な作品名の候補3つを表示、明示選択と既存店舗のカテゴリーを優先",async({page})=>{
  await page.setViewportSize({width:320,height:720});
  await page.goto("/");await b(page,"商品").click();await putCategories(page,["玩具","財布"]);await page.reload();
  await openNew(page);
  const name=nameField(page),cat=category(page),choices=page.getByRole("group",{name:"商品名からのカテゴリー候補"});
  await name.fill("星のカービィ");
  await expect(cat).toHaveValue("category:");
  await expect(choices.getByRole("button")).toHaveCount(3);
  await expect(choices.getByRole("button",{name:"玩具",exact:true})).toBeVisible();
  await expect(choices.getByRole("button",{name:"キャラクターグッズ",exact:true})).toBeVisible();
  await expect(choices.getByRole("button",{name:"本・CD",exact:true})).toBeVisible();
  await choices.getByRole("button",{name:"玩具",exact:true}).click();
  await expect(cat).toHaveValue("category:玩具");await expect(choices).toHaveCount(0);
  await name.fill("長財布");await expect(cat).toHaveValue("category:玩具");
  await save(page);await openNew(page);
  await nameField(page).fill("長財布");await expect(category(page)).toHaveValue("category:財布");
  await nameField(page).fill("商品番号123");await expect(category(page)).toHaveValue("category:");await expect(choices).toHaveCount(0);
});


test("新しい5標準カテゴリーは新規だけに適用し、既存値・独自値と既存同義語を守る",async({page})=>{
  await page.goto("/");await b(page,"商品").click();await putCategories(page,["雑貨","家具","アニメグッズ","店独自"]);await page.reload();
  await openNew(page);
  const name=nameField(page),cat=category(page);
  for(const [value,expected] of [["長財布","バッグ・財布"],["アクリルスタンド","アニメグッズ"],["充電器","家電・電子機器"],["ソファ","家具"],["ボールペン","文房具"]]){
    await name.fill(value);await expect(cat).toHaveValue("category:"+expected);
  }
  await cat.selectOption("category:雑貨");await save(page);
  await page.getByRole("button",{name:/ボールペン No\./}).click();await expect(cat).toHaveValue("category:雑貨");
  await name.fill("充電器");await expect(cat).toHaveValue("category:雑貨");
});
