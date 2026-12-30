import {expect,test,type Page} from "@playwright/test";
import type {Product} from "../lib/db";

test.use({serviceWorkers:"block",viewport:{width:375,height:667}});

const productID=(i:number)=>"P"+i.toString(16).toUpperCase().padStart(16,"0");
const recoveryTitle="商品保存結果の確認が必要です";

async function syntheticStore(page:Page,count:number){
  const store={id:crypto.randomUUID(),name:"合成試験店舗",role:"owner"};
  const now=Date.now()-1000;
  const products=new Map<string,Product>(Array.from({length:count},(_,i)=>{
    const id=productID(i+1);
    return [id,{id,name:"合成商品"+String(i+1).padStart(5,"0"),price:200,stock:null,taxRate:10,category:"",createdAt:now,updatedAt:now-i,productNumber:i+1}];
  }));
  let version=1, writes=0, releaseReply:()=>void=()=>{},gate:Promise<void>|undefined;
  let lose=false;
  await page.context().route("https://neglegere.com/**",route=>route.abort());
  await page.context().route("https://neglegere.com/api/pos",async route=>{
    const headers={"access-control-allow-origin":"*","access-control-allow-headers":"authorization,content-type","access-control-allow-methods":"POST,OPTIONS"};
    if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers});
    const {action,payload}=route.request().postDataJSON();
    if(action==="account")return route.fulfill({headers,json:{owner:true,stores:[store],members:[],invitations:[],productDetails:true,productScanCodes:true,offlineCheckout:true,deltaSync:true}});
    if(action==="read"){
      const cursor="v"+version, rows=payload?.cursor===cursor?[]:[...products.values()];
      return route.fulfill({headers,json:{role:"owner",version,cursor,serverTime:Date.now(),...(payload?.cursor?{delta:true}:{}),data:{products:rows},deleted:{},offlineGrant:{actor:"synthetic-actor",issuedAt:Date.now(),expiresAt:Date.now()+600000,proofs:Object.fromEntries(rows.map(p=>[p.id,"synthetic-proof"]))}}});
    }
    if(action==="product"){
      writes++;
      await gate;
      const p:Product={...payload.item,updatedAt:Date.now()+version,productNumber:products.get(payload.item.id)?.productNumber??products.size+1};
      products.set(p.id,p);version++;
      if(lose){lose=false;return route.abort();}
      return route.fulfill({headers,json:{product:p,image:null,version}});
    }
    throw Error("Unexpected synthetic action: "+action);
  });
  await page.addInitScript(id=>{
    localStorage.setItem("pos.remote",id);
    localStorage.setItem("pos.session","e".repeat(64));
    Object.defineProperty(navigator,"standalone",{get:()=>true});
    // Observe the real Dexie journal. After we have observed the staged row,
    // occasionally the authorized post-delete read finishes later than the UI
    // commit (e.g. busy mobile device/WebCrypto). Hold just that digest to
    // deterministically exercise this scheduling race without changing DB data.
    const trace={staged:0,delayed:0,arm:false,nextDelay:false,recoveryMutations:0,recoveryFrames:0,recoveryNames:[] as string[][]};
    Object.defineProperty(window,"__productSaveTrace",{value:trace});
    const originalPut=IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put=function(...args:Parameters<IDBObjectStore["put"]>){
      const request=originalPut.apply(this,args);
      if(this.name==="pendingProductSaves")request.addEventListener("success",()=>trace.staged++);
      return request;
    };
    const originalDelete=IDBObjectStore.prototype.delete;
    IDBObjectStore.prototype.delete=function(...args:Parameters<IDBObjectStore["delete"]>){
      const request=originalDelete.apply(this,args);
      if(this.name==="pendingProductSaves"&&trace.arm)request.addEventListener("success",()=>{
        trace.arm=false;trace.nextDelay=true;
      });
      return request;
    };
    const originalGetAll=IDBObjectStore.prototype.getAll;
    IDBObjectStore.prototype.getAll=function(...args:Parameters<IDBObjectStore["getAll"]>){
      const request=originalGetAll.apply(this,args);
      if(this.name==="pendingProductSaves")request.addEventListener("success",()=>{
        const rows=request.result;
        if(rows.length)trace.staged++;
      });
      return request;
    };
    const originalDigest=SubtleCrypto.prototype.digest;
    SubtleCrypto.prototype.digest=function(...args:Parameters<SubtleCrypto["digest"]>){
      const result=originalDigest.apply(this,args);
      if(!trace.nextDelay)return result;
      trace.nextDelay=false;trace.delayed++;
      return result.then(value=>new Promise<ArrayBuffer>(resolve=>setTimeout(()=>resolve(value),750)));
    };
  },store.id);
  await page.goto("/");
  await expect(page.getByRole("button",{name:"QR・バーコードをスキャン",exact:true})).toBeEnabled({timeout:30000});
  await page.getByRole("button",{name:"商品",exact:true}).click();
  await expect(page.getByText(count.toLocaleString("ja-JP")+"件の商品",{exact:true})).toBeVisible({timeout:30000});
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  return {store,products,button,get writes(){return writes},delay(){gate=new Promise<void>(r=>releaseReply=r);return ()=>{gate=undefined;releaseReply();};},lose(){lose=true;}};
}
type Trace={staged:number;delayed:number;arm:boolean;nextDelay:boolean;recoveryMutations:number;recoveryFrames:number;recoveryNames:string[][]};
const traceOf=(page:Page)=>page.evaluate(()=>(window as unknown as {__productSaveTrace:Trace}).__productSaveTrace);
async function monitor(page:Page){
  await page.evaluate(title=>{
    const trace=(window as unknown as {__productSaveTrace:Trace}).__productSaveTrace;
    const card=()=>Array.from(document.querySelectorAll("h2")).find(row=>row.textContent===title)?.parentElement;
    new MutationObserver(()=>{
      const node=card();
      if(!node)return;
      trace.recoveryMutations++;
      const names=Array.from(node.querySelectorAll("strong"),entry=>entry.textContent??"");
      if(JSON.stringify(trace.recoveryNames.at(-1))!==JSON.stringify(names))trace.recoveryNames.push(names);
    }).observe(document.body,{childList:true,subtree:true,characterData:true});
    const frame=()=>{
      if(card())trace.recoveryFrames++;
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  },recoveryTitle);
}

test("共有10,000商品編集：保存成功のフレームに未確定結果カードを出さない",async({page})=>{
  test.setTimeout(120000);
  const f=await syntheticStore(page,10000);
  await monitor(page);
  await page.getByText("合成商品00001",{exact:true}).click();
  await expect(page.getByRole("heading",{name:"商品を編集"})).toBeVisible({timeout:30000});
  await page.getByLabel("在庫を管理しない").uncheck();
  await expect(page.getByLabel("在庫数")).toHaveValue("1",{timeout:15000});
  const release=f.delay();
  try{
    await f.button("保存する").click();
    await expect.poll(()=>f.writes,{timeout:10000}).toBe(1);
    await expect.poll(async()=>(await traceOf(page)).staged,{timeout:10000}).toBeGreaterThan(0);
    // Keep the request genuinely in flight and the stale staged query
    // published. Delay the first post-commit journal authorization read.
    await expect(page.getByText("商品を保存中…",{exact:true})).toBeVisible();
    await page.evaluate(()=>{(window as unknown as {__productSaveTrace:Trace}).__productSaveTrace.arm=true;});
    release();
    await expect(page.getByText("商品を保存しました",{exact:true})).toBeVisible({timeout:30000});
    await expect.poll(async()=>(await traceOf(page)).delayed,{timeout:10000}).toBeGreaterThan(0);
    await expect(page.getByText("10,000件の商品",{exact:true})).toBeVisible({timeout:30000});
    await expect(page.getByText("在庫 1",{exact:true})).toBeVisible();
    const value=await traceOf(page);
    expect(value.recoveryMutations).toBe(0);
    expect(value.recoveryFrames).toBe(0);
    expect(f.products.get(productID(1))?.stock).toBe(1);
  }finally{release();}
});

test("一覧から共有商品削除：進行中の安全ジャーナルを保存未確定と描画しない",async({page})=>{
  const f=await syntheticStore(page,2);
  await monitor(page);
  const row=page.locator(".product-swipe-row").first();
  await row.locator(".product-swipe-content").focus();
  await page.keyboard.press("ArrowLeft");
  await expect(row).toHaveAttribute("data-open","");
  await f.button("合成商品00001を削除").click();
  const confirmation=page.getByRole("dialog",{name:"確認"});
  const release=f.delay();
  try{
    await confirmation.getByRole("button",{name:"続ける",exact:true}).click();
    await expect.poll(()=>f.writes,{timeout:10000}).toBe(1);
    await expect.poll(async()=>(await traceOf(page)).staged,{timeout:10000}).toBeGreaterThan(0);
    await expect(page.getByText("商品を削除中…",{exact:true})).toBeVisible();
    await expect(page.getByRole("heading",{name:recoveryTitle})).toHaveCount(0);
    await page.evaluate(()=>{(window as unknown as {__productSaveTrace:Trace}).__productSaveTrace.arm=true;});
    release();
    await expect(page.getByText("商品を削除しました",{exact:true})).toBeVisible({timeout:15000});
    await expect(page.getByText("1件の商品",{exact:true})).toBeVisible();
    await expect.poll(async()=>(await traceOf(page)).delayed,{timeout:10000}).toBeGreaterThan(0);
    const value=await traceOf(page);
    expect(value.recoveryMutations).toBe(0);
    expect(value.recoveryFrames).toBe(0);
    expect(f.products.get(productID(1))?.deleted).toBe(true);
  }finally{release();}
});

test("本当に応答不明の別商品と後続の同一ID保存は確認を維持する",async({page})=>{
  test.setTimeout(120000);
  const f=await syntheticStore(page,2);
  await page.getByText("合成商品00002",{exact:true}).click();
  await page.getByLabel("価格（円）").fill("301");
  f.lose();
  await f.button("保存する").click();
  const actual=page.getByRole("dialog",{name:"操作の確認と回復"});
  await expect(actual).toContainText("商品を保存したか確認できませんでした",{timeout:25000});
  await actual.getByRole("button",{name:"戻る"}).click();
  await page.reload();
  const card=page.getByRole("status").filter({hasText:recoveryTitle});
  await expect(card).toBeVisible({timeout:25000});
  await expect(card).toContainText("合成商品00002");
  await monitor(page);
  await page.locator(".product-swipe-content").filter({hasText:"合成商品00001"}).click();
  await page.getByLabel("価格（円）").fill("302");
  const release=f.delay();
  try{
    await f.button("保存する").click();
    await expect.poll(()=>f.writes).toBe(2);
    await expect.poll(async()=>(await traceOf(page)).staged,{timeout:10000}).toBeGreaterThan(0);
    release();
    await expect(page.getByText("商品を保存しました",{exact:true})).toBeVisible({timeout:15000});
    await expect(card).toContainText("合成商品00002");
    await expect(card).not.toContainText("合成商品00001");
    expect((await traceOf(page)).recoveryNames.every(names=>names.length===1&&names[0]==="合成商品00002")).toBe(true);
  }finally{release();}
  // A genuinely uncertain new save of the just-confirmed product must no
  // longer be masked by the earlier settled-read revision.
  await page.locator(".product-swipe-content").filter({hasText:"合成商品00001"}).click();
  await page.getByLabel("価格（円）").fill("303");
  f.lose();
  await f.button("保存する").click();
  await expect(actual).toBeVisible({timeout:25000});
  await actual.getByRole("button",{name:"戻る"}).click();
  await page.reload();
  await expect(card).toContainText("合成商品00001",{timeout:25000});
  await expect(card).toContainText("合成商品00002");
  expect(f.writes).toBe(3);
});
