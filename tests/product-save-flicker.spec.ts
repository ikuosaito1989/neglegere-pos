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
  let lose=false,revoked=false;
  await page.exposeFunction("revokeSyntheticCatalogOwner",()=>{revoked=true;});
  await page.context().route("https://neglegere.com/**",route=>route.abort());
  await page.context().route("https://neglegere.com/api/pos",async route=>{
    const headers={"access-control-allow-origin":"*","access-control-allow-headers":"authorization,content-type","access-control-allow-methods":"POST,OPTIONS"};
    if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers});
    const {action,payload}=route.request().postDataJSON();
    if(action==="account")return route.fulfill({headers,json:revoked?{owner:false,stores:[],members:[],invitations:[]}:{owner:true,stores:[store],members:[],invitations:[],productDetails:true,productScanCodes:true,offlineCheckout:true,deltaSync:true}});
    if(revoked&&action==="read")return route.fulfill({status:403,headers,json:{error:"店舗のアクセス権がありません"}});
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
    const trace={staged:0,delayed:0,arm:false,nextDelay:false,recoveryMutations:0,recoveryFrames:0,recoveryNames:[] as string[][],saveArmed:false,oldInventoryFrames:0,confirmedInventoryFrames:0,catalogReads:0,catalogCompleted:0,publishedProductGets:0,journalDeleted:false,revokeOnCanonicalRead:false,revocations:0,blockedVisibleFrames:0};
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
        trace.arm=false;trace.nextDelay=true;trace.journalDeleted=true;
      });
      return request;
    };
    const originalGet=IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get=function(...args:Parameters<IDBObjectStore["get"]>){
      if(trace.saveArmed&&this.name==="products"&&!trace.arm)trace.publishedProductGets++;
      const request=originalGet.apply(this,args);
      if(trace.revokeOnCanonicalRead&&trace.journalDeleted&&this.name==="products"&&this.transaction.mode==="readonly"&&args[0]==="P0000000000000001")request.addEventListener("success",()=>{
        if(!trace.revokeOnCanonicalRead)return;
        trace.revokeOnCanonicalRead=false;trace.revocations++;
        // Discover the old role is no longer authorized during the
        // post-commit PK lookup, before its UI projection is allowed.
        void (window as unknown as {revokeSyntheticCatalogOwner:()=>Promise<void>}).revokeSyntheticCatalogOwner();
        const key="pos.sharedScopeBlocked:"+id;
        localStorage.setItem(key,"1");
        window.dispatchEvent(new StorageEvent("storage",{key,newValue:"1",storageArea:localStorage}));
      });
      return request;
    };
    const trackCatalogRead=(tx:IDBTransaction)=>{
      trace.catalogReads++;
      let settled=false;
      const finish=()=>{if(!settled){settled=true;trace.catalogCompleted++;}};
      tx.addEventListener("complete",finish,{once:true});
      tx.addEventListener("abort",finish,{once:true});
    };
    const originalIndexCursor=IDBIndex.prototype.openCursor;
    IDBIndex.prototype.openCursor=function(...args:Parameters<IDBIndex["openCursor"]>){
      if(trace.saveArmed&&this.objectStore.name==="products"&&this.name==="updatedAt")trackCatalogRead(this.objectStore.transaction);
      return originalIndexCursor.apply(this,args);
    };
    const originalIndexGetAll=IDBIndex.prototype.getAll;
    IDBIndex.prototype.getAll=function(...args:Parameters<IDBIndex["getAll"]>){
      if(trace.saveArmed&&this.objectStore.name==="products"&&this.name==="updatedAt")trackCatalogRead(this.objectStore.transaction);
      return originalIndexGetAll.apply(this,args);
    };
    const originalGetAll=IDBObjectStore.prototype.getAll;
    IDBObjectStore.prototype.getAll=function(...args:Parameters<IDBObjectStore["getAll"]>){
      if(trace.saveArmed&&this.name==="products"&&args[0]===undefined)trackCatalogRead(this.transaction);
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
type Trace={staged:number;delayed:number;arm:boolean;nextDelay:boolean;recoveryMutations:number;recoveryFrames:number;recoveryNames:string[][];saveArmed:boolean;oldInventoryFrames:number;confirmedInventoryFrames:number;catalogReads:number;catalogCompleted:number;publishedProductGets:number;journalDeleted:boolean;revokeOnCanonicalRead:boolean;revocations:number;blockedVisibleFrames:number};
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
      if(trace.saveArmed){
        const list=document.querySelector<HTMLElement>(".product-list-layout:not([hidden])");
        const covered=Array.from(document.querySelectorAll(".loading-overlay[data-loading],.navigation-preparation-overlay")).some(node=>node.getClientRects().length>0);
        const row=list&&Array.from(list.querySelectorAll(".product-swipe-row")).find(node=>Array.from(node.querySelectorAll("b")).some(b=>b.textContent==="合成商品00001"));
        const status=row?.querySelector(".product-stock-status");
        if(trace.revocations&&localStorage.getItem("pos.sharedScopeBlocked:"+localStorage.getItem("pos.remote"))&&list&&list.getClientRects().length&&!covered&&status)trace.blockedVisibleFrames++;
        if(list&&list.getClientRects().length&&!covered&&status){
          if(status.textContent==="在庫 1")trace.confirmedInventoryFrames++;
          else trace.oldInventoryFrames++;
        }
      }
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
    await page.evaluate(()=>{const trace=(window as unknown as {__productSaveTrace:Trace}).__productSaveTrace;trace.arm=true;trace.saveArmed=true;});
    release();
    await expect(page.getByText("商品を保存しました",{exact:true})).toBeVisible({timeout:30000});
    await expect.poll(async()=>(await traceOf(page)).delayed,{timeout:10000}).toBeGreaterThan(0);
    await expect(page.getByText("10,000件の商品",{exact:true})).toBeVisible({timeout:30000});
    await expect(page.getByText("在庫 1",{exact:true})).toBeVisible();
    // The updated list must be the first actually exposed frame after the
    // confirmed save, not just eventually correct within an assertion retry.
    await expect.poll(async()=>(await traceOf(page)).confirmedInventoryFrames).toBeGreaterThan(0);
    // Observe past the actual indexed catalog transaction, not only the first
    // correct projected frame. A late stale observation may not revert it.
    await expect.poll(async()=>{const trace=await traceOf(page);return trace.catalogReads>0&&trace.catalogCompleted>=trace.catalogReads;},{timeout:15000}).toBe(true);
    await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    await expect(page.getByText("在庫 1",{exact:true})).toBeVisible();
    const value=await traceOf(page);
    expect(value.oldInventoryFrames).toBe(0);
    expect(value.publishedProductGets).toBeGreaterThan(0);
    expect(value.catalogReads).toBeLessThanOrEqual(3);
    console.log("confirmed catalog reads",JSON.stringify({full:value.catalogReads,pk:value.publishedProductGets,staleFrames:value.oldInventoryFrames,correctFrames:value.confirmedInventoryFrames}));
    expect(value.recoveryMutations).toBe(0);
    expect(value.recoveryFrames).toBe(0);
    expect(f.products.get(productID(1))?.stock).toBe(1);
  }finally{release();}
});

test("商品保存直後の認可失効では確定行も旧一覧も表示しない",async({page})=>{
  const f=await syntheticStore(page,2);
  await monitor(page);
  await page.getByText("合成商品00001",{exact:true}).click();
  await page.getByLabel("在庫を管理しない").uncheck();
  const release=f.delay();
  try{
    await f.button("保存する").click();
    await expect.poll(()=>f.writes).toBe(1);
    await expect.poll(async()=>(await traceOf(page)).staged).toBeGreaterThan(0);
    await page.evaluate(()=>{const trace=(window as unknown as {__productSaveTrace:Trace}).__productSaveTrace;trace.arm=true;trace.saveArmed=true;trace.revokeOnCanonicalRead=true;});
    release();
    await expect.poll(async()=>(await traceOf(page)).revocations,{timeout:15000}).toBe(1);
    await expect(page.locator(".product-list-layout:not([hidden]) .product-swipe-row").filter({hasText:"合成商品00001"})).toHaveCount(0,{timeout:15000});
    await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    expect((await traceOf(page)).blockedVisibleFrames).toBe(0);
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
