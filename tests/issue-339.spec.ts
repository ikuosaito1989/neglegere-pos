import {selectRegisterPickerProduct} from "./support/register-picker";
import {expect,test,type Page,type Locator} from "@playwright/test";
import {skipOptionalCashOpening} from "./support/cash-opening";
test.use({serviceWorkers:"block",reducedMotion:"reduce"});
const b=(page:Page,name:string)=>page.getByRole("button",{name,exact:true});
const target="抹茶ラテ1";
async function seed(page:Page,count:number){
  await page.addInitScript(()=>Object.defineProperty(navigator,"standalone",{value:true,configurable:true}));
  await page.context().route("**/*",route=>["localhost","127.0.0.1"].includes(new URL(route.request().url()).hostname)?route.continue():route.abort());
  await page.goto("/");
  await expect(b(page,"商品一覧から追加")).toBeEnabled({timeout:30000});
  await page.evaluate(({count,name})=>new Promise<void>((resolve,reject)=>{
    const req=indexedDB.open("neglegere-pos");
    req.onerror=()=>reject(req.error);req.onsuccess=()=>{
      const db=req.result,tx=db.transaction(["products","paymentQrs"],"readwrite"),products=tx.objectStore("products");
      for(let i=1;i<=count;i++)products.add({
        id:"P"+String(i).padStart(16,"0"),productNumber:i,name:i===1?name:"合成商品"+i,category:"飲料",
        price:125,taxRate:0,stock:5,createdAt:i,updatedAt:i
      });
      const canvas=document.createElement("canvas");canvas.width=canvas.height=20;
      const ctx=canvas.getContext("2d")!;ctx.fillStyle="black";ctx.fillRect(0,0,20,20);
      tx.objectStore("paymentQrs").add({id:"synthetic-pay",name:"合成決済",src:canvas.toDataURL("image/jpeg"),createdAt:1,updatedAt:1});
      tx.oncomplete=()=>{db.close();resolve();};tx.onabort=()=>reject(tx.error);
    };
  }),{count,name:target});
  await page.reload();
  await expect(b(page,"商品一覧から追加")).toBeEnabled({timeout:30000});
}
async function hit(el:Locator){
  return el.evaluate(node=>{
    const r=node.getBoundingClientRect(),nav=document.querySelector("body>nav")?.getBoundingClientRect();
    return r.top>=0&&r.bottom<=innerHeight&&r.left>=0&&r.right<=innerWidth&&(!nav||r.bottom<=nav.top+1)&&
      [.2,.5,.8].every(x=>node.contains(document.elementFromPoint(r.left+r.width*x,r.top+r.height/2)));
  });
}
async function readSales(page:Page){
  return page.evaluate(()=>new Promise<{sales:number;items:number;stock:number}>((resolve,reject)=>{
    const r=indexedDB.open("neglegere-pos");r.onerror=()=>reject(r.error);r.onsuccess=()=>{
      const db=r.result,t=db.transaction(["sales","saleItems","products"],"readonly");
      const sales=t.objectStore("sales").count(),items=t.objectStore("saleItems").count(),p=t.objectStore("products").get("P0000000000000001");
      t.oncomplete=()=>{db.close();resolve({sales:sales.result,items:items.result,stock:p.result.stock});};
      t.onabort=()=>reject(t.error);
    };
  }));
}
test("H2: wide payment completion stays actually tappable without scroll correction, and checkout remains explicit",async({page})=>{
  await skipOptionalCashOpening(page);
  await page.setViewportSize({width:1024,height:768});
  await seed(page,1);
  await b(page,"商品一覧から追加").click();
  await selectRegisterPickerProduct(page,target);
  await b(page,"会計へ進む").click();
  const complete=b(page,"会計を完了");
  await expect(complete).toBeDisabled();
  await b(page,"丁度").click();
  for(const [width,height] of [[1024,768],[1280,800],[768,1024],[844,390],[320,568],[360,640],[375,667],[390,844],[412,915],[430,932]]){
    await page.setViewportSize({width,height});
    await expect.poll(()=>hit(complete),{message:`${width}x${height}`}).toBe(true);
  }
  await page.setViewportSize({width:1280,height:800});
  const method=page.getByLabel("支払い方法");
  for(const value of ["クレジットカード","synthetic-pay","その他","現金"]){
    await method.selectOption(value);
    if(value==="現金")await b(page,"丁度").click();
    await expect.poll(()=>hit(complete),{message:value}).toBe(true);
  }
  await page.getByLabel("お預かり（円）").focus();
  await page.setViewportSize({width:1280,height:460});
  await expect.poll(()=>hit(complete)).toBe(true);
  await page.getByLabel("お預かり（円）").blur();
  await page.setViewportSize({width:1280,height:800});
  expect(await readSales(page)).toEqual({sales:0,items:0,stock:5});
  await complete.click();
  await expect(page.getByText("会計完了",{exact:true})).toBeVisible();
  expect(await readSales(page)).toEqual({sales:1,items:1,stock:4});
});

for(const view of ["商品","レジ","バーコード"] as const)test(`H1: ${view} keeps literal hits usable, pending kana is not a false zero, and resolves without typing again`,async({page,context})=>{
  test.setTimeout(120000);
  await page.setViewportSize({width:view==="商品"?320:390,height:view==="商品"?568:844});
  await seed(page,view==="商品"?10000:10);
  let release!:()=>void;
  const gate=new Promise<void>(resolve=>{release=resolve;});
  // Deliberately stall the actual dictionary, not the query or results.
  await context.route("**/readings/ipadic-readings-v1.txt.gz",async route=>{await gate;await route.continue().catch(()=>undefined);});
  try{
    await b(page,view).click();
    if(view==="レジ")await b(page,"商品一覧から追加").click();
    if(view==="バーコード")await b(page,"印刷する商品を選ぶ").click();
    const surface=view==="バーコード"?page.getByRole("dialog",{name:"印刷する商品"}):view==="レジ"?page.locator("section.search-focus-surface[data-back-retained-front]"):page.locator("main");
    const input=surface.getByRole("searchbox",{name:"商品検索"});
    await input.fill("抹茶");
    await expect(surface.getByText(target,{exact:true}).filter({visible:true})).toBeVisible();
    // Audit every painted result during the delayed query, not only the
    // settled state that Playwright's assertions would otherwise observe.
    await page.evaluate(()=>{
      const audit={active:true,frames:0,falseZero:0};
      (window as unknown as {readingAudit:typeof audit}).readingAudit=audit;
      const sample=()=>{
        if(!audit.active)return;
        const input=[...document.querySelectorAll<HTMLInputElement>("input[type=search]")].find(el=>el.getBoundingClientRect().width>0);
        if(input&&["まっちゃ","マッチャ"].includes(input.value)){
          audit.frames++;
          const surface=input.closest("dialog")??document.querySelector("main")!;
          const text=(surface as HTMLElement).innerText;
          if(/(^|\n)0件の商品($|\n)|該当する商品はありません。/.test(text))audit.falseZero++;
        }
        requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });
    await input.fill("まっちゃ");
    await expect(surface.getByText("読み方でも探しています…",{exact:true})).toBeVisible();
    await expect(surface.getByText("該当する商品はありません。",{exact:true})).toHaveCount(0);
    const toolbar=surface.locator(".search-list-toolbar");await expect(toolbar).not.toContainText("0件の商品");
    await input.fill("No.001");
    await expect(surface.getByText(target,{exact:true})).toBeVisible();
    await input.fill("マッチャ");
    await expect(surface.getByText("読み方でも探しています…",{exact:true})).toBeVisible();
    const started=Date.now();release();
    await expect(surface.getByText(target,{exact:true})).toBeVisible({timeout:45000});
    await expect(surface.getByText("読み方でも探しています…",{exact:true})).toHaveCount(0,{timeout:45000});
    const audit=await page.evaluate(()=>{
      const audit=(window as unknown as {readingAudit:{active:boolean;frames:number;falseZero:number}}).readingAudit;
      audit.active=false;return audit;
    });
    expect(audit.frames).toBeGreaterThan(0);expect(audit.falseZero).toBe(0);
    console.log("reading prepared",view,Date.now()-started,"ms",audit.frames,"frames");
    await input.fill("ほげほげ");
    await expect(surface.getByText("該当する商品はありません。",{exact:true})).toBeVisible();
  }finally{release();}
});
test("H1: unavailable dictionary gives an actionable fallback and retries the same query after reconnect",async({page,context})=>{
  await seed(page,10);
  let reachable=false;
  await context.route("**/readings/ipadic-readings-v1.txt.gz",route=>reachable?route.continue():route.abort());
  await b(page,"商品").click();
  const input=page.getByRole("searchbox",{name:"商品検索"});
  await input.fill("まっちゃ");
  await expect(page.getByText("読み方で検索できません。商品名・商品番号・コードで検索できます。",{exact:true})).toBeVisible({timeout:20000});
  await expect(page.getByText("該当する商品はありません。",{exact:true})).toHaveCount(0);
  await input.fill("抹茶");
  await expect(page.getByText(target,{exact:true})).toBeVisible();
  await input.fill("まっちゃ");
  reachable=true;
  await page.evaluate(()=>window.dispatchEvent(new Event("online")));
  await expect(page.getByText(target,{exact:true})).toBeVisible({timeout:30000});
  await expect(page.getByText("読み方でも探しています…",{exact:true})).toHaveCount(0,{timeout:30000});
  // Derived rows are local: a restart with the dictionary unavailable still
  // searches the already-prepared catalog, without a server or AI.
  reachable=false;
  await page.reload();
  await b(page,"商品").click();
  await page.getByRole("searchbox",{name:"商品検索"}).fill("まっちゃ");
  await expect(page.getByText(target,{exact:true})).toBeVisible({timeout:30000});
  await expect(page.getByText("読み方でも探しています…",{exact:true})).toHaveCount(0,{timeout:30000});
});

test("H1: switching stores while the reading index is pending cannot publish a former store result",async({page,context})=>{
  test.setTimeout(90000);
  await seed(page,10);
  let release!:()=>void;
  const gate=new Promise<void>(resolve=>{release=resolve;});
  await context.route("**/readings/ipadic-readings-v1.txt.gz",async route=>{await gate;await route.continue().catch(()=>undefined);});
  try{
    await b(page,"商品").click();
    await page.getByRole("searchbox",{name:"商品検索"}).fill("まっちゃ");
    await expect(page.getByText("読み方でも探しています…",{exact:true})).toBeVisible();
    if(await b(page,"完了").isVisible())await b(page,"完了").click();
    await page.locator(".shop-select").click();
    await b(page,"店舗管理").click();await b(page,"店舗を追加").click();
    await page.getByLabel("店舗名",{exact:true}).fill("合成新店舗");
    await Promise.all([page.waitForNavigation(),b(page,"追加して切り替え").click()]);
    release();
    await page.getByRole("dialog",{name:"はじめてガイド"}).getByRole("button",{name:"スキップ",exact:true}).click({timeout:20000});
    await b(page,"商品").click();await b(page,"商品を登録").click();
    await page.getByLabel("商品名",{exact:true}).fill("靴下");await page.getByLabel("価格（円）").fill("250");
    await b(page,"保存する").click();
    const input=page.getByRole("searchbox",{name:"商品検索"});
    await input.fill("まっちゃ");
    await expect(page.getByText("該当する商品はありません。",{exact:true})).toBeVisible({timeout:30000});
    await expect(page.getByText(target,{exact:true})).toHaveCount(0);
    await input.fill("くつした");
    await expect(page.getByText("靴下",{exact:true})).toBeVisible({timeout:30000});
    await expect(page.getByText(target,{exact:true})).toHaveCount(0);
  }finally{release();}
});
