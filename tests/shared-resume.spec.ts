import {test,expect,type Page} from "@playwright/test";

type Row={id:string;name:string;productNumber:number;price:number;stock:number;taxRate:number;category:string;createdAt:number;updatedAt:number};
type State={count:number;cursor?:string;revision?:string;role?:string;sales:number};
const total=10_221;
function localState(page:Page,id:string):Promise<State>{
  return page.evaluate(store=>new Promise<State>((resolve,reject)=>{
    const name="neglegere-pos-remote-"+store;
    const req=indexedDB.open(name);
    req.onupgradeneeded=()=>{req.transaction?.abort();};
    req.onerror=()=>reject(req.error);
    req.onsuccess=()=>{
      const db=req.result,tx=db.transaction(["products","sharedSync","sales"]);
      const products=tx.objectStore("products").count(),snapshot=tx.objectStore("sharedSync").get("snapshot"),sales=tx.objectStore("sales").count();
      tx.onerror=()=>{reject(tx.error);db.close();};
      tx.oncomplete=()=>{resolve({count:products.result,cursor:snapshot.result?.cursor,revision:snapshot.result?.revision,role:snapshot.result?.shop.role,sales:sales.result});db.close();};
    };
  }),id);
}

test("10,221件の共有店舗：通常復帰とIDB中断は差分のみ、期限失効と権限変更のみ全件",async({page,context})=>{
  test.setTimeout(240000);
  await page.setViewportSize({width:375,height:667});
  const shop={id:crypto.randomUUID(),name:"架空の大規模店舗",role:"owner"};
  const products:Row[]=Array.from({length:total},(_,i)=>({id:"P"+String(i+1).padStart(16,"0"),name:"合成商品"+String(i+1).padStart(5,"0"),productNumber:i+1,price:100,stock:10,taxRate:0,category:"",createdAt:1,updatedAt:1}));
  products[0].name="合成カフェラテ";
  const sale={id:"synthetic-sale",createdAt:1,updatedAt:1,total:100,discount:0,paid:100,method:"現金",void:false};
  let full=0,delta=0,pageReads=0,completionReads=0,accountReads=0,version=1,returnedProducts=0,expiry=false,changed=false,inject:false|"UnknownError"|"AbortError"|"persistent"=false;
  let pendingErrorName="UnknownError";
  const started=Date.now();
  await page.addInitScript(store=>{
    localStorage.setItem("pos.remote",store);localStorage.setItem("pos.session","e".repeat(64));
    Object.defineProperty(navigator,"standalone",{get:()=>true});
    const count=IDBObjectStore.prototype.count;
    const fault={remaining:0,name:"UnknownError",hits:0};
    Object.defineProperty(window,"sharedCountFault",{value:fault});
    IDBObjectStore.prototype.count=function(...args:Parameters<typeof count>){
      if(this.name==="pendingSales"&&this.transaction.mode==="readwrite"&&fault.remaining!==0){
        fault.hits++;if(fault.remaining>0)fault.remaining--;
        throw new DOMException("Attempt to get count from database without an in-progress transaction",fault.name);
      }
      return count.apply(this,args);
    };
  },shop.id);
  const headers={"access-control-allow-origin":"*","access-control-allow-headers":"authorization, content-type","access-control-allow-methods":"POST, OPTIONS"};
  let grant={actor:"synthetic-actor",issuedAt:started,expiresAt:started+3_600_000};
  await context.route("https://neglegere.com/api/pos",async route=>{
    if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers});
    const {action,store,payload}=route.request().postDataJSON();
    expect(store).toBe(shop.id);
    let json:unknown;
    const summary={role:shop.role,version,serverTime:Date.now(),cursor:"v"+version};
    const proof=(rows:Row[])=>Object.fromEntries(rows.map(row=>[row.id,"synthetic-proof"]));
    if(action==="account"){accountReads++;json={owner:shop.role==="owner",deltaSync:true,offlineCheckout:true,stores:[shop],members:[],invitations:[]};}
    else if(action==="read"){
      if(payload.snapshot?.complete){completionReads++;json={...summary,data:{},offlineGrant:{...grant,proofs:{}}};}
      else if(payload.snapshot){
        pageReads++;
        if(payload.snapshot.collection==="products"){
          const rows=products.slice(payload.snapshot.offset,payload.snapshot.offset+500);returnedProducts+=rows.length;
          json={...summary,data:{products:rows},offlineGrant:{...grant,proofs:proof(rows)}};
        }else if(payload.snapshot.collection==="sales")json={...summary,data:{sales:[sale]},offlineGrant:{...grant,proofs:{}}};
        else throw Error("unexpected collection");
      }else if(!payload.cursor||expiry){
        full++;expiry=false;
        grant={actor:"synthetic-actor",issuedAt:Date.now(),expiresAt:Date.now()+3_600_000};
        json={...summary,data:{},offlineGrant:{...grant,proofs:{}},snapshotPlan:{token:"full-"+full,collections:{products:total,...(shop.role==="owner"?{sales:1}:{})},pageSize:500}};
      }else{
        delta++;
        const rows=changed&&payload.cursor!==summary.cursor?products.slice(0,3):[];
        returnedProducts+=rows.length;
        if(inject){
          pendingErrorName=inject==="persistent"?"UnknownError":inject;
          const remaining=inject==="persistent"?-1:1;
          inject=false;
          await page.evaluate(({remaining,name})=>{const fault=(window as unknown as {sharedCountFault:{remaining:number;name:string}}).sharedCountFault;fault.remaining=remaining;fault.name=name;},{remaining,name:pendingErrorName});
        }
        json={...summary,delta:true,data:{products:rows},deleted:{},offlineGrant:{...grant,proofs:proof(rows)}};
      }
    }else throw Error("Unexpected write or API call: "+action);
    await route.fulfill({headers,json});
  });
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  const state=()=>localState(page,shop.id);
  const wake=()=>page.evaluate(()=>{
    window.dispatchEvent(new PageTransitionEvent("pagehide",{persisted:true}));
    window.dispatchEvent(new PageTransitionEvent("pageshow",{persisted:true}));
    document.dispatchEvent(new Event("visibilitychange"));
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.goto("/");
  await expect.poll(async()=>{try{return(await state()).count}catch{return 0}},{timeout:90000}).toBe(total);
  await expect(button("QR・バーコードをスキャン")).toBeEnabled({timeout:30000});
  const firstMs=Date.now()-started;
  expect(full).toBe(1);
  expect(pageReads).toBe(22);
  expect(completionReads).toBe(1);
  expect(returnedProducts).toBe(total);
  for(let i=0;i<3;i++){
    const before=delta,accounts=accountReads,revision=(await state()).revision;
    await wake();
    await expect.poll(()=>delta,{timeout:30000}).toBe(before+1);
    await expect.poll(async()=>(await state()).revision,{timeout:30000}).not.toBe(revision);
    // A completed delta has replaced the revision. Let both lifecycle
    // event handlers finish; neither should initiate a second request.
    await page.waitForTimeout(200);
    expect(delta).toBe(before+1);expect(accountReads).toBe(accounts+1);
    expect(full).toBe(1);expect(returnedProducts).toBe(total);
    await expect(page.getByText("店舗のデータを更新中",{exact:true})).toHaveCount(0);
  }
  version++;changed=true;products[0].price=120;products[0].name="期間限定抹茶ラテ";
  const beforeChange=delta;
  await wake();
  await expect.poll(async()=>(await state()).cursor).toBe("v2");
  expect(delta).toBe(beforeChange+1);expect(returnedProducts).toBe(total+3);
  changed=false;
  // Verify the accepted catalog, without causing another tab-triggered sync
  // during the strict previous wake/delta-count assertion.
  await button("商品").click();
  const search=page.getByRole("searchbox",{name:"商品検索"});
  await search.fill("合成かふぇらて");
  await expect(page.getByText("該当する商品はありません。",{exact:true})).toBeVisible();
  await search.fill("期間限定抹茶らて");
  await expect(page.getByText("期間限定抹茶ラテ",{exact:true})).toBeVisible();
  // Mobile search intentionally covers the bottom navigation while input
  // has focus. Complete the search like a real user before switching tabs.
  await button("検索を閉じる").click();
  await expect(button("レジ")).toBeVisible();
  await button("レジ").click();
  await expect(button("QR・バーコードをスキャン")).toBeEnabled();
  const beforeCold=delta,oldRevision=(await state()).revision;
  await page.reload();
  await expect.poll(()=>delta).toBeGreaterThan(beforeCold);
  await expect.poll(async()=>(await state()).revision).not.toBe(oldRevision);
  await expect(button("QR・バーコードをスキャン")).toBeEnabled({timeout:30000});
  expect(full).toBe(1);
  for(const name of ["UnknownError","AbortError"] as const){
    const before=delta,revision=(await state()).revision;inject=name;
    await wake();
    await expect.poll(()=>delta,{timeout:20000}).toBeGreaterThanOrEqual(before+2);
    await expect.poll(async()=>(await state()).revision,{timeout:20000}).not.toBe(revision);
    await expect(button("QR・バーコードをスキャン")).toBeEnabled({timeout:30000});
    await expect(page.getByText(/Attempt to get count|UnknownError|AbortError/)).toHaveCount(0);
    await expect(page.getByText("オフライン（会計のみ）",{exact:true})).toHaveCount(0);
    expect(await state()).toMatchObject({count:total,cursor:"v2",role:"owner"});
    expect(full).toBe(1);
  }
  inject="persistent";const beforePersistent=delta;
  await wake();
  await expect(button("もう一度読み込む")).toBeVisible({timeout:20000});
  await expect(page.getByRole("alert").filter({hasText:"店舗データを読み込めませんでした"})).toBeVisible();
  await expect(button("QR・バーコードをスキャン")).toHaveCount(0);
  await expect(page.getByText(/Attempt to get count|UnknownError/)).toHaveCount(0);
  expect(full).toBe(1);
  expect(delta).toBeLessThanOrEqual(beforePersistent+3);
  // Remove the storage fault, retry via the actual error screen and confirm
  // that all 10k rows and the last durable cursor are still present.
  await page.evaluate(()=>{(window as unknown as {sharedCountFault:{remaining:number}}).sharedCountFault.remaining=0;});
  expect(await state()).toMatchObject({count:total,cursor:"v2",role:"owner"});
  const beforeManual=(await state()).revision;
  await button("もう一度読み込む").click();
  await expect.poll(async()=>(await state()).revision,{timeout:30000}).not.toBe(beforeManual);
  await expect(button("QR・バーコードをスキャン")).toBeEnabled({timeout:30000});
  expect(full).toBe(1);
  // Server-side cursor/grant expiry can legitimately return a full plan.
  expiry=true;version++;
  await wake();
  await expect.poll(async()=>(await state()).cursor,{timeout:90000}).toBe("v3");
  expect(full).toBe(2);expect(returnedProducts).toBe(2*total+3);
  shop.role="cashier";version++;
  await wake();
  await expect.poll(async()=>(await state()).role,{timeout:90000}).toBe("cashier");
  await expect(button("売上")).toBeDisabled();
  expect(await state()).toMatchObject({count:total,cursor:"v4",role:"cashier",sales:0});
  expect(full).toBe(3);expect(returnedProducts).toBe(3*total+3);
  await button("商品一覧から追加").click();
  const cashierSearch=page.getByRole("searchbox",{name:"商品検索"});
  await cashierSearch.fill("合成カフェラテ");
  await expect(page.getByText("該当する商品はありません。",{exact:true}).filter({visible:true})).toBeVisible();
  await cashierSearch.fill("期間限定抹茶らて");
  await expect(page.getByText("期間限定抹茶ラテ",{exact:true}).filter({visible:true})).toBeVisible();
  console.log(JSON.stringify({firstMs,requests:{full,delta,pageReads,completionReads,accountReads},returnedProducts}));
});

test("自動同期の応答待ちでもスタッフ権限保存後は新しいアカウントだけを確認する",async({page})=>{
  test.setTimeout(60000);
  const store={id:crypto.randomUUID(),name:"架空スタッフ店舗",role:"owner"};
  const member={staff:crypto.randomUUID(),store:store.id,name:"架空スタッフ",role:"staff"};
  let accounts=0,reads=0,writes=0,holdNext=false,held=false;
  const gate=Promise.withResolvers<void>();
  await page.addInitScript(id=>{localStorage.setItem("pos.remote",id);localStorage.setItem("pos.session","f".repeat(64));},store.id);
  await page.route("https://neglegere.com/api/pos",async route=>{
    const {action,payload}=route.request().postDataJSON();
    let json:unknown;
    if(action==="account"){
      accounts++;
      json={owner:true,stores:[store],members:[{...member}],invitations:[],deltaSync:true};
    }else if(action==="read"){
      reads++;
      if(holdNext){holdNext=false;held=true;await gate.promise;}
      json={role:"owner",version:1,cursor:"same",serverTime:Date.now(),...(payload.cursor?{delta:true}:{}),data:{products:[]},deleted:{}};
    }else if(action==="access"){
      expect(payload).toMatchObject({staff:member.staff,role:"cashier"});
      member.role="cashier";writes++;json={};
    }else throw Error("Unexpected API call: "+action);
    await route.fulfill({json,headers:{"access-control-allow-origin":"*"}});
  });
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  await page.goto("/");
  await expect(button("QR・バーコードをスキャン")).toBeEnabled({timeout:20000});
  await button("設定").click();
  await button("スタッフ・招待").click();
  await page.getByRole("button",{name:/スタッフ一覧/}).click();
  await page.getByRole("button",{name:/架空スタッフ.*スタッフ.*権限を編集/}).click();
  await page.getByRole("group",{name:"スタッフの権限"}).getByRole("radio",{name:/レジのみ/}).check();
  holdNext=true;
  await page.evaluate(()=>document.dispatchEvent(new Event("visibilitychange")));
  await expect.poll(()=>held).toBe(true);
  const heldAccounts=accounts,heldReads=reads;
  try{
    await button("変更を保存").click();
    await expect.poll(()=>writes).toBe(1);
    // The original account response predates the mutation. Do not navigate
    // to a seemingly-confirmed roster from that response. A fresh account
    // read must follow the held read after it releases the store lock.
    expect(accounts).toBe(heldAccounts);
    expect(reads).toBe(heldReads);
  }finally{gate.resolve();}
  await expect(page.getByRole("button",{name:/架空スタッフ.*レジのみ.*権限を編集/})).toBeVisible({timeout:20000});
  expect(accounts).toBeGreaterThan(heldAccounts);
  expect(reads).toBe(heldReads);
  expect(writes).toBe(1);
});

test("HTMLや不明JSONの403でも署名付き旧キャッシュを表示せずデータを保持する",async({page,context})=>{
  test.setTimeout(60000);
  const store={id:crypto.randomUUID(),name:"架空権限店舗",role:"owner"};
  const product={id:"P0000000000000001",name:"架空商品",productNumber:1,price:100,stock:5,taxRate:0,category:"",createdAt:1,updatedAt:1};
  let denial:"html"|"invalid"|null=null,rejected=0;
  const grant={actor:"synthetic-actor",issuedAt:Date.now(),expiresAt:Date.now()+600000,proofs:{[product.id]:"synthetic-proof"}};
  await page.addInitScript(id=>{localStorage.setItem("pos.remote",id);localStorage.setItem("pos.session","d".repeat(64));},store.id);
  await context.route("https://neglegere.com/api/pos",async route=>{
    if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers:{"access-control-allow-origin":"*","access-control-allow-headers":"authorization,content-type","access-control-allow-methods":"POST,OPTIONS"}});
    const {action,payload}=route.request().postDataJSON();
    const headers={"access-control-allow-origin":"*"};
    if(action==="account"&&denial){
      rejected++;
      return denial==="html"?route.fulfill({status:403,headers,contentType:"text/html",body:"<h1>Forbidden: synthetic-secret</h1>"}):route.fulfill({status:403,headers,json:{message:"synthetic-secret"}});
    }
    const json=action==="account"?{owner:true,stores:[store],members:[],invitations:[],offlineCheckout:true,deltaSync:true}
      :action==="read"?{role:"owner",version:1,serverTime:Date.now(),cursor:"v1",...(payload.cursor?{delta:true}:{}),data:{products:payload.cursor?[]:[product]},offlineGrant:grant}:undefined;
    if(!json)throw Error("Unexpected API call");
    await route.fulfill({headers,json});
  });
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  const wake=()=>page.evaluate(()=>document.dispatchEvent(new Event("visibilitychange")));
  await page.goto("/");
  await expect(button("QR・バーコードをスキャン")).toBeEnabled({timeout:20000});
  const state=()=>localState(page,store.id);
  await expect.poll(async()=>(await state()).cursor).toBe("v1");
  for(const kind of ["html","invalid"] as const){
    denial=kind;const before=rejected;
    await wake();
    await expect.poll(()=>rejected).toBeGreaterThan(before);
    await expect(button("もう一度読み込む")).toBeVisible();
    await expect(button("QR・バーコードをスキャン")).toHaveCount(0);
    await expect(page.getByText(/Forbidden|synthetic-secret|UnknownError/)).toHaveCount(0);
    await expect(page.getByText("オフライン（会計のみ）",{exact:true})).toHaveCount(0);
    expect(await state()).toMatchObject({count:1,cursor:"v1",role:"owner"});
    await context.setOffline(true);
    // A real outage after a denied response must not reactivate the still
    // unexpired signed grant. Its durable rows remain for valid reauth.
    await expect(button("もう一度読み込む")).toBeVisible();
    await expect(button("QR・バーコードをスキャン")).toHaveCount(0);
    denial=null;await context.setOffline(false);
    await expect(button("QR・バーコードをスキャン")).toBeEnabled({timeout:20000});
    await expect.poll(async()=>(await state()).cursor).toBe("v1");
  }
});
