import {test,expect,type Page,type BrowserContext} from "@playwright/test";
test.use({serviceWorkers:"block",viewport:{width:375,height:667}});
const tokenA="a".repeat(64),tokenB="b".repeat(64);
const storeA="11111111-1111-4111-8111-111111111111",storeB="22222222-2222-4222-8222-222222222222";
const remotePrefix="neglegere-pos-remote-";
const protection=["pendingSales","cartDrafts","sharedImports","pendingProductSaves","pendingSettingsSaves"];
const marker="pos.sharedLogout";
function btn(page:Page,name:string){return page.getByRole("button",{name,exact:true});}
async function mock(context:BrowserContext,state:{logouts:number;failFirst?:boolean}){
  const a={id:storeA,name:"合成共有A",role:"owner"},b={id:storeB,name:"合成共有B",role:"cashier"};
  await context.route("https://neglegere.com/**",r=>r.abort());
  await context.route("https://neglegere.com/api/pos",async r=>{
    const {action,store}=r.request().postDataJSON();
    const isB=r.request().headers()["authorization"]==="Bearer "+tokenB;
    const headers={"access-control-allow-origin":"*"};
    if(action==="logout"){
      state.logouts++;
      if(state.failFirst&&state.logouts===1)return r.abort("failed");
      if(state.failFirst)return r.fulfill({headers,status:400,json:{error:"ログインまたは再招待が必要です"}});
      return r.fulfill({headers,json:{}});
    }
    if(action==="account")return r.fulfill({headers,json:{owner:!isB,name:"合成担当",stores:isB?[b]:[a,b],members:[],invitations:[]}});
    if(action==="read"){
      const role=store===storeA?"owner":"cashier";
      const product={id:"P1000000000000000",name:isB?"新アカウント商品":"合成旧アカウント商品",price:100,taxRate:10,stock:10,category:"",productNumber:10001,createdAt:1,updatedAt:2};
      return r.fulfill({headers,json:{role,version:1,data:{products:[product],categories:[],productImages:[],sales:[],saleItems:[],paymentQrs:[],cashSessions:[],cashMovements:[]}}});
    }
    return r.fulfill({headers,json:{}});
  });
}
async function loginLocal(page:Page){
  await page.goto("/");
  await page.evaluate(token=>localStorage.setItem("pos.session",token),tokenA);
  await page.reload();
  await btn(page,"設定").click();
  await btn(page,"アカウント管理").click();
  await expect(btn(page,"ログアウト")).toBeVisible();
}
async function startLogout(page:Page){
  await btn(page,"ログアウト").click();
  await page.getByRole("dialog",{name:"確認"}).getByRole("button",{name:"続ける"}).click();
}
async function seedRemote(page:Page,name:string,rows=1,protectedTable?:string){
  await page.evaluate(async ({name,rows,protectedTable,protection})=>{
    await new Promise<void>((resolve,reject)=>{
      const open=indexedDB.open(name,1);
      open.onupgradeneeded=()=>{
        const d=open.result;
        d.createObjectStore("products",{keyPath:"id"});
        for(const t of protection)d.createObjectStore(t,{keyPath:"id"});
      };
      open.onerror=()=>reject(open.error);
      open.onsuccess=()=>{
        const d=open.result,tx=d.transaction(["products",...protection],"readwrite");
        for(let i=0;i<rows;i++)tx.objectStore("products").put({id:"cached-"+i,name:"private-cache"});
        if(protectedTable)tx.objectStore(protectedTable).put({id:"durable-safety"});
        tx.oncomplete=()=>{d.close();resolve();};tx.onerror=()=>{d.close();reject(tx.error);};
      };
    });
  },{name,rows,protectedTable,protection});
}
async function count(page:Page,name:string,table:string){
  return page.evaluate(async ({name,table})=>new Promise<number>((resolve,reject)=>{
    const req=indexedDB.open(name);
    req.onupgradeneeded=()=>req.transaction?.abort();
    req.onerror=()=>reject(req.error);req.onsuccess=()=>{
      const d=req.result;
      const transaction=d.transaction(table,"readonly"),query=transaction.objectStore(table).count();
      query.onsuccess=()=>{d.close();resolve(query.result);};
      query.onerror=()=>{d.close();reject(query.error);};
    };
  }),{name,table});
}
async function names(page:Page){return page.evaluate(async()=> (await indexedDB.databases()).map(d=>d.name));}
test("全共有店舗の1万件キャッシュ・認証履歴を削除し、別画面・端末内・ゲスト・次回認証を保護",async({page,context})=>{
  test.setTimeout(120000);
  const state={logouts:0};await mock(context,state);
  await loginLocal(page);
  await btn(page,"商品").click();await btn(page,"商品を登録").click();
  await page.getByLabel("商品名").fill("端末内の残す商品");await page.getByLabel("価格（円）").fill("100");
  await btn(page,"保存する").click();await expect(page.getByText("端末内の残す商品",{exact:true})).toBeVisible();
  await seedRemote(page,remotePrefix+storeB,10221);
  await page.evaluate(async ({storeA,storeB,tokenA})=>{
    const hash=async(v:string)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(v))),x=>x.toString(16).padStart(2,"0")).join("");
    const guest=await hash(JSON.stringify(["","","","default"]));
    const oldAuth=await hash(JSON.stringify([storeB,tokenA,"","default"]));
    await new Promise<void>((resolve,reject)=>{
      const req=indexedDB.open("neglegere-pos-ruri-chat",10);
      req.onupgradeneeded=()=>{const t=req.result.createObjectStore("threads",{keyPath:"id"});t.createIndex("scope","scope");t.createIndex("updated","updated");};
      req.onerror=()=>reject(req.error);req.onsuccess=()=>{
        const d=req.result,tx=d.transaction("threads","readwrite"),t=tx.objectStore("threads");
        t.put({id:"guest",scope:guest,updated:"2026-01-01",messages:[]});
        t.put({id:"legacy-auth",scope:oldAuth,updated:"2026-01-01",messages:[]});
        t.put({id:"auth",scope:"old-auth",authenticated:true,updated:"2026-01-01",messages:[]});
        t.put({id:"unknown",scope:"unidentified-legacy",updated:"2026-01-01",messages:[]});
        tx.oncomplete=()=>{d.close();resolve();};tx.onerror=()=>{d.close();reject(tx.error);};
      };
    });
    localStorage.setItem("pos.receiptIssuer.neglegere-pos.local","local-data");
    localStorage.setItem("pos.lastPayment.local:"+JSON.stringify(["neglegere-pos","local:neglegere-pos"]),JSON.stringify({id:"その他"}));
    localStorage.setItem("pos.lastPayment.shared:"+JSON.stringify(["neglegere-pos-remote-"+storeB,"actor:old:cashier"]),JSON.stringify({id:"クレジットカード"}));
    localStorage.setItem("pos.receiptIssuer.neglegere-pos-remote-"+storeB+".hash","remote-data");
    localStorage.setItem("pos.sharedScopeBlocked:"+storeB,"old");
    localStorage.setItem("pos.sharedConfirmedRole:"+storeB,"cashier");
    localStorage.setItem("pos.remote",storeA);
  },{storeA,storeB,tokenA});
  const other=await context.newPage();await other.goto("/");
  await other.evaluate(({storeA,tokenA})=>{sessionStorage.setItem("pos.remote",storeA);sessionStorage.setItem("pos.session",tokenA);},{storeA,tokenA});
  await expect(other.locator(".shop-select")).toContainText("合成共有A");
  await btn(other,"商品").click();await expect(other.getByText("合成旧アカウント商品",{exact:true})).toBeVisible();
  await btn(page,"設定").click();await btn(page,"アカウント管理").click();
  const completed=page.waitForEvent("framenavigated",{predicate:f=>f===page.mainFrame(),timeout:30000});
  await startLogout(page);await completed;await page.waitForLoadState("domcontentloaded");
  await expect(btn(page,"設定")).toBeVisible();
  expect(await page.evaluate(()=>localStorage.getItem("pos.session"))).toBeNull();
  expect(await page.evaluate(k=>localStorage.getItem(k),marker)).toBeNull();
  expect(state.logouts).toBe(1);
  await expect(other.getByText("合成旧アカウント商品",{exact:true})).toHaveCount(0);
  await expect.poll(()=>other.evaluate(()=>sessionStorage.getItem("pos.remote")).catch(()=>"navigation"),{timeout:20000}).toBeNull();
  expect((await names(page)).filter(n=>n?.startsWith(remotePrefix))).toEqual([]);
  expect(await count(page,"neglegere-pos","products")).toBe(1);
  const persisted=await page.evaluate(async()=>new Promise<string[]>((resolve,reject)=>{
    const req=indexedDB.open("neglegere-pos-ruri-chat");req.onerror=()=>reject(req.error);
    req.onsuccess=()=>{const d=req.result,q=d.transaction("threads","readonly").objectStore("threads").getAllKeys();q.onsuccess=()=>{d.close();resolve(q.result.map(String).sort());};q.onerror=()=>{d.close();reject(q.error);};};
  }));
  expect(persisted).toEqual(["guest","unknown"]);
  const keys=await page.evaluate(({storeB})=>({
    local:localStorage.getItem("pos.receiptIssuer.neglegere-pos.local"),
    remote:localStorage.getItem("pos.receiptIssuer.neglegere-pos-remote-"+storeB+".hash"),
    blocked:localStorage.getItem("pos.sharedScopeBlocked:"+storeB),
    role:localStorage.getItem("pos.sharedConfirmedRole:"+storeB),
    localPayment:localStorage.getItem("pos.lastPayment.local:"+JSON.stringify(["neglegere-pos","local:neglegere-pos"])),
    sharedPayment:localStorage.getItem("pos.lastPayment.shared:"+JSON.stringify(["neglegere-pos-remote-"+storeB,"actor:old:cashier"])),
  }),{storeB});
  expect(keys).toEqual({local:"local-data",remote:null,blocked:null,role:null,localPayment:JSON.stringify({id:"その他"}),sharedPayment:null});
  await page.evaluate(({storeB,tokenB})=>{localStorage.setItem("pos.session",tokenB);localStorage.setItem("pos.remote",storeB);},{storeB,tokenB});
  await page.reload();await expect(page.locator(".shop-select")).toContainText("合成共有B");
  await expect(btn(page,"商品")).toBeDisabled();
  expect(await count(page,remotePrefix+storeB,"products")).toBe(1);
  expect(await count(page,"neglegere-pos","products")).toBe(1);
  await other.close();
});
for(const table of protection){
  test("別共有店舗の "+table+" が残る場合はサーバーログアウト・DB削除を拒否",async({page,context})=>{
    const state={logouts:0};await mock(context,state);await loginLocal(page);
    await seedRemote(page,remotePrefix+storeA,1);
    await seedRemote(page,remotePrefix+storeB,1,table);
    await startLogout(page);
    await expect(page.getByText(/共有店舗に未同期の会計・保留・未確定の保存があります/)).toBeVisible();
    expect(state.logouts).toBe(0);
    expect(await page.evaluate(()=>localStorage.getItem("pos.session"))).toBe(tokenA);
    expect(await count(page,remotePrefix+storeB,table)).toBe(1);
    expect(await count(page,remotePrefix+storeA,"products")).toBe(1);
    expect(await page.evaluate(k=>localStorage.getItem(k),marker)).toBeNull();
  });
}
test("ログアウト応答欠落時は消さず、再起動後の失効済み応答で安全に再試行",async({page,context})=>{
  test.setTimeout(90000);
  const state={logouts:0,failFirst:true};await mock(context,state);await loginLocal(page);
  await seedRemote(page,remotePrefix+storeA,1);await startLogout(page);
  await expect(page.getByText(/ログアウトの完了を確認できませんでした/)).toBeVisible();
  expect(await count(page,remotePrefix+storeA,"products")).toBe(1);
  expect(await page.evaluate(()=>localStorage.getItem("pos.session"))).toBe(tokenA);
  await page.reload();await expect(page.getByRole("heading",{name:"ログアウト処理中"})).toBeVisible();
  const completed=page.waitForEvent("framenavigated",{predicate:f=>f===page.mainFrame(),timeout:30000});
  await btn(page,"もう一度試す").click();await completed;await page.waitForLoadState("domcontentloaded");
  await expect(btn(page,"設定")).toBeVisible();
  expect(await page.evaluate(k=>localStorage.getItem(k),marker)).toBeNull();
  expect(state.logouts).toBe(2);
  expect(await page.evaluate(()=>localStorage.getItem("pos.session"))).toBeNull();
  expect((await names(page)).filter(n=>n?.startsWith(remotePrefix))).toEqual([]);
});
test("別画面のDB削除が保留されたら成功表示せず、閉じて再試行",async({page,context})=>{
  test.setTimeout(90000);
  const state={logouts:0};await mock(context,state);await loginLocal(page);
  await seedRemote(page,remotePrefix+storeA,1);
  const other=await context.newPage();await other.goto("/lp");
  await other.evaluate(name=>new Promise<void>((resolve,reject)=>{
    const req=indexedDB.open(name);req.onsuccess=()=>{
      // Hold a native connection that intentionally ignores versionchange.
      (window as unknown as {heldDb:IDBDatabase}).heldDb=req.result;
      resolve();
    };req.onerror=()=>reject(req.error);
  }),remotePrefix+storeA);
  await startLogout(page);
  await expect(page.getByText(/ログアウトの完了を確認できませんでした/)).toBeVisible({timeout:20000});
  expect(state.logouts).toBe(1);
  expect(await page.evaluate(()=>localStorage.getItem("pos.session"))).toBeNull();
  expect(await page.evaluate(k=>JSON.parse(localStorage.getItem(k)!).phase,marker)).toBe("cleanup");
  await other.evaluate(()=>{(window as unknown as {heldDb:IDBDatabase}).heldDb.close();});
  const completed=page.waitForEvent("framenavigated",{predicate:f=>f===page.mainFrame(),timeout:30000});
  await btn(page,"もう一度試す").click();await completed;await page.waitForLoadState("domcontentloaded");
  await expect(btn(page,"設定")).toBeVisible();
  expect(await page.evaluate(k=>localStorage.getItem(k),marker)).toBeNull();
  expect(state.logouts).toBe(1);
  expect((await names(page)).filter(n=>n?.startsWith(remotePrefix))).toEqual([]);
  await other.close();
});

test("サーバー失効直後の旧画面による未同期記録を保護し、元アカウントで再確認できる",async({page,context})=>{
  test.setTimeout(90000);
  const name=remotePrefix+storeA;
  const state={logouts:0};
  await mock(context,state);
  await context.route("https://neglegere.com/api/pos",async route=>{
    const body=route.request().postDataJSON();
    if(body.action!=="logout")return route.fallback();
    state.logouts++;
    // An old browser document that did not observe the new marker could
    // have already persisted data when the revocation was acknowledged.
    await page.evaluate(async name=>new Promise<void>((resolve,reject)=>{
      const q=indexedDB.open(name);
      q.onsuccess=()=>{const d=q.result,tx=d.transaction("pendingSales","readwrite");tx.objectStore("pendingSales").put({id:"late-protected"});tx.oncomplete=()=>{d.close();resolve();};tx.onerror=()=>{d.close();reject(tx.error);};};
      q.onerror=()=>reject(q.error);
    }),name);
    return route.fulfill({headers:{"access-control-allow-origin":"*"},json:{}});
  });
  await loginLocal(page);await seedRemote(page,name,1);await startLogout(page);
  await expect(page.getByText(/データを保護して処理を停止しています/)).toBeVisible();
  expect(await count(page,name,"pendingSales")).toBe(1);
  expect(await count(page,name,"products")).toBe(1);
  expect(state.logouts).toBe(1);
  const completed=page.waitForEvent("framenavigated",{predicate:f=>f===page.mainFrame(),timeout:30000});
  await btn(page,"元のアカウントで処理を確認").click();await completed;await page.waitForLoadState("domcontentloaded");
  expect(await page.evaluate(k=>localStorage.getItem(k),marker)).toBeNull();
  expect(await page.evaluate(()=>localStorage.getItem("pos.session"))).toBeNull();
  expect(await count(page,name,"pendingSales")).toBe(1);
});
