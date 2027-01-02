import {selectRegisterPickerProduct} from "./support/register-picker";
import {expect,test,type BrowserContext,type Page} from "@playwright/test";
import {skipOptionalCashOpening} from "./support/cash-opening";
test.beforeEach(async({page,context})=>{await skipOptionalCashOpening(page);context.on("page",p=>void skipOptionalCashOpening(p));});
test.use({serviceWorkers:"block",viewport:{width:375,height:667}});
const id="11111111-1111-4111-8111-111111111111", token="a".repeat(64);
const timeout="店舗の確認が止まりました。もう一度読み込むか、店舗を選び直してください。";
const shop={id,name:"架空確認店舗",role:"owner"};
const alternate={id:"22222222-2222-4222-8222-222222222222",name:"別の合成共有店舗",role:"owner"};
const now=Date.now();
const rows=Array.from({length:10_221},(_,i)=>({id:"P"+String(i+1).padStart(16,"0"),name:"架空商品"+i,productNumber:i+1,price:100,stock:10,taxRate:0,category:"",createdAt:1,updatedAt:1}));
const btn=(page:Page,name:string)=>page.getByRole("button",{name,exact:true});
const scan=(page:Page)=>btn(page,"QR・バーコードをスキャン");
type Fixture={holdAccount?:Promise<void>;holdRead?:Promise<void>;holdCheckout?:Promise<void>;checkoutIds?:string[];alternate?:boolean;role?:"owner"|"cashier";version:number;large?:boolean;pageDelay?:number;accounts:number;reads:number;pages:number;writes:number;grant?:boolean};
async function api(context:BrowserContext,f:Fixture){
  await context.route("https://neglegere.com/**",r=>r.abort());
  await context.route("https://neglegere.com/api/pos",async r=>{
    const headers={"access-control-allow-origin":"*","access-control-allow-headers":"authorization, content-type","access-control-allow-methods":"POST, OPTIONS"};
    if(r.request().method()==="OPTIONS")return r.fulfill({headers,status:204});
    const {action,store,payload}=r.request().postDataJSON();
    const reply=(json:unknown)=>r.fulfill({headers,json}).catch(()=>undefined);
    // Capture the response at request start, so a late old response remains
    // genuinely stale even after the synthetic server changes permission.
    const role=f.role??"owner",version=f.version;
    if(store!==id&&store!==undefined&&!(f.alternate&&store===alternate.id))throw Error("unexpected store");
    if(action==="account"){f.accounts++;const gate=f.holdAccount;if(gate)await gate;return reply({owner:role==="owner",name:"合成",stores:[{...shop,role},...(f.alternate?[alternate]:[])],members:[],invitations:[],deltaSync:true,offlineCheckout:f.grant===true});}
    if(action==="read"){
      f.reads++;const gate=f.holdRead;if(gate)await gate;
      const summary={role,version,serverTime:Date.now(),cursor:"v"+version};
      const grant=(products:typeof rows)=>f.grant?{offlineGrant:{actor:"synthetic-actor",issuedAt:now,expiresAt:now+3_600_000,proofs:Object.fromEntries(products.map(p=>[p.id,"synthetic-proof"]))}}:{};
      if(f.large&&!payload.cursor){
        if(payload.snapshot?.complete)return reply({...summary,data:{},...grant([])});
        if(payload.snapshot){f.pages++;if(f.pageDelay)await new Promise(resolve=>setTimeout(resolve,f.pageDelay));const products=rows.slice(payload.snapshot.offset,payload.snapshot.offset+500);return reply({...summary,data:{products},...grant(products)});}
        return reply({...summary,data:{},...grant([]),snapshotPlan:{token:"plan",collections:{products:rows.length},pageSize:500}});
      }
      const products=store===alternate.id?[{...rows[0],id:"P2222222222222222",name:"別店舗限定合成商品"}]:rows.slice(0,1);return reply({...summary,data:{products},...(payload.cursor?{delta:true,deleted:{}}:{}),...grant(products)});
    }
    if(action==="checkout"&&f.checkoutIds){f.writes++;f.checkoutIds.push(payload.id);if(f.holdCheckout)await f.holdCheckout;return reply({});}
    f.writes++;throw Error("unexpected mutation");
  });
}
async function select(page:Page){
  await page.addInitScript(({id,token})=>{if(!sessionStorage.getItem("watchdog-fixture")){sessionStorage.setItem("watchdog-fixture","1");localStorage.setItem("pos.remote",id);localStorage.setItem("pos.session",token);}Object.defineProperty(navigator,"standalone",{get:()=>true});},{id,token});
}
function wake(page:Page){return page.evaluate(()=>{window.dispatchEvent(new PageTransitionEvent("pagehide",{persisted:true}));window.dispatchEvent(new PageTransitionEvent("pageshow",{persisted:true}));document.dispatchEvent(new Event("visibilitychange"));});}
async function errorScreen(page:Page,message=timeout){
  await expect(page.getByRole("alert").filter({hasText:message})).toBeVisible({timeout:8500});
  await expect(btn(page,"もう一度読み込む")).toBeEnabled();
  await expect(btn(page,"店舗を選び直す")).toBeEnabled();
  await expect(page.locator(".loading-overlay[data-loading]")).toHaveCount(0);
  await expect(scan(page)).toHaveCount(0);
}
async function dataCount(page:Page,table:string){
  return page.evaluate(({id,table})=>new Promise<number>((resolve,reject)=>{
    const open=indexedDB.open("neglegere-pos-remote-"+id);
    open.onupgradeneeded=()=>open.transaction?.abort();open.onerror=()=>reject(open.error);
    open.onsuccess=()=>{const d=open.result;const tx=d.transaction(table,"readonly"),req=tx.objectStore(table).count();req.onsuccess=()=>{d.close();resolve(req.result)};req.onerror=()=>{d.close();reject(req.error)};};
  }),{id,table});
}

test("5秒無進捗: 別タブWeb Lock待ちを中断し、解除後に同じ店舗を再試行",async({page,context})=>{
  const f:Fixture={version:1,accounts:0,reads:0,pages:0,writes:0};await api(context,f);
  const other=await context.newPage();await other.goto("/manual");
  await other.evaluate(id=>{const state={held:false,release:()=>{}};Object.defineProperty(window,"watchdogLock",{value:state});void navigator.locks.request("pos-shared-"+id,()=>new Promise<void>(resolve=>{state.held=true;state.release=resolve;}));},id);
  await expect.poll(()=>other.evaluate(()=>(window as unknown as {watchdogLock:{held:boolean}}).watchdogLock.held)).toBe(true);
  await select(page);await page.goto("/");
  const start=Date.now();await errorScreen(page);expect(Date.now()-start).toBeLessThan(10_000);expect(f.reads).toBe(0);
  await other.evaluate(()=>(window as unknown as {watchdogLock:{release:()=>void}}).watchdogLock.release());
  await btn(page,"もう一度読み込む").click();
  await expect(scan(page)).toBeEnabled({timeout:15000});expect(await dataCount(page,"products")).toBe(1);expect(f.writes).toBe(0);
  await other.close();
});
test("5秒無進捗: APIの旧応答を無効化し、再試行した新しい権限だけを反映",async({page,context})=>{
  const gate=Promise.withResolvers<void>();
  const f:Fixture={version:1,accounts:0,reads:0,pages:0,writes:0,holdRead:gate.promise};await api(context,f);
  await select(page);await page.goto("/");
  await expect.poll(()=>f.reads).toBeGreaterThan(0);
  await errorScreen(page);f.holdRead=undefined;f.role="cashier";f.version=2;
  await btn(page,"もう一度読み込む").click();
  await expect(scan(page)).toBeEnabled({timeout:15000});await expect(btn(page,"売上")).toBeDisabled();
  gate.resolve();await page.waitForTimeout(300);
  await expect(btn(page,"売上")).toBeDisabled();expect(await dataCount(page,"products")).toBe(1);expect(f.writes).toBe(0);
});
test("IDBが完了しない読取: 5秒で待機解除し、同一DBを消去せず復旧",async({page,context})=>{
  const f:Fixture={version:1,accounts:0,reads:0,pages:0,writes:0};await api(context,f);
  await select(page);
  await page.addInitScript(()=>{
    const fault={enabled:true,hits:0};Object.defineProperty(window,"watchdogIdb",{value:fault});
    const get=IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get=function(...args:Parameters<typeof get>){
      const request=get.apply(this,args);
      if(this.name!=="sharedSync"||!fault.enabled||this.transaction.mode!=="readonly")return request;
      fault.hits++;
      // Keep the true underlying storage read but simulate a WebKit event
      // never being delivered to the client callback.
      return new Proxy(request,{get(t,k){const value=Reflect.get(t,k,t);return typeof value==="function"?value.bind(t):value;},set(t,k,v){if(k==="onsuccess"||k==="onerror")return true;return Reflect.set(t,k,v,t);}});
    };
  });
  await page.goto("/");
  await expect.poll(()=>page.evaluate(()=>(window as unknown as {watchdogIdb:{hits:number}}).watchdogIdb.hits)).toBeGreaterThan(0);
  await errorScreen(page);
  await page.evaluate(()=>{(window as unknown as {watchdogIdb:{enabled:boolean}}).watchdogIdb.enabled=false;});
  await btn(page,"もう一度読み込む").click();await expect(scan(page)).toBeEnabled({timeout:15000});
  expect(await dataCount(page,"products")).toBe(1);expect(f.writes).toBe(0);
});
test("実10,221件の進捗が5秒を超えて続く初回同期を中断しない",async({page,context})=>{
  test.setTimeout(90000);
  const f:Fixture={version:1,accounts:0,reads:0,pages:0,writes:0,large:true,pageDelay:1300};await api(context,f);
  const diagnostics:string[]=[];page.on("console",message=>{if(message.text().startsWith("[pos store confirmation]"))diagnostics.push(message.text());});
  await select(page);const start=Date.now();await page.goto("/");
  await expect(page.getByText("店舗のデータを更新中",{exact:true})).toBeVisible({timeout:15000});
  try{await expect(scan(page)).toBeEnabled({timeout:45000});}catch(error){console.log(JSON.stringify({accounts:f.accounts,reads:f.reads,pages:f.pages,diagnostics}));throw error;}
  expect(Date.now()-start).toBeGreaterThan(5000);expect(f.pages).toBe(21);expect(await dataCount(page,"products")).toBe(10221);expect(f.writes).toBe(0);
});
test("初回同期の中止操作を出さず、無進捗タイムアウト後に安全に正常同期",async({page,context})=>{
  const gate=Promise.withResolvers<void>();
  const f:Fixture={version:1,accounts:0,reads:0,pages:0,writes:0,holdRead:gate.promise};await api(context,f);
  await select(page);await page.goto("/");await expect.poll(()=>f.reads).toBeGreaterThan(0);
  const overlay=page.locator(".loading-overlay[data-loading]");await expect(overlay).toBeVisible();
  await page.waitForTimeout(2500);await expect(overlay.getByRole("button",{name:"中止",exact:true})).toHaveCount(0);
  await errorScreen(page);
  f.holdRead=undefined;gate.resolve();
  await wake(page);await expect(scan(page)).toBeEnabled({timeout:15000});
  expect(await dataCount(page,"products")).toBe(1);expect(f.writes).toBe(0);
});
test("有効な同一scopeキャッシュだけタイムアウト後の会計に使い、再接続で権限を確認",async({page,context})=>{
  const f:Fixture={version:1,accounts:0,reads:0,pages:0,writes:0,grant:true};await api(context,f);
  await select(page);await page.goto("/");await expect(scan(page)).toBeEnabled({timeout:15000});
  const gate=Promise.withResolvers<void>();f.holdAccount=gate.promise;const before=f.accounts;
  await wake(page);await expect.poll(()=>f.accounts).toBeGreaterThan(before);
  await expect(page.getByText("オフライン（会計のみ）",{exact:true})).toBeVisible({timeout:12000});await expect(scan(page)).toBeEnabled();
  f.holdAccount=undefined;f.role="cashier";f.version=2;gate.resolve();
  await page.evaluate(()=>window.dispatchEvent(new Event("online")));
  await expect(page.getByText("オフライン（会計のみ）",{exact:true})).toHaveCount(0,{timeout:15000});
  await expect(btn(page,"売上")).toBeDisabled();expect(await dataCount(page,"products")).toBe(1);expect(f.writes).toBe(0);
});


test("回復画面から店舗選び直し: ロック未解除でも原本・未同期行を削除しない",async({page,context})=>{
  const f:Fixture={version:1,accounts:0,reads:0,pages:0,writes:0};
  const gate=Promise.withResolvers<void>();f.holdAccount=gate.promise;
  await api(context,f);await select(page);await page.goto("/");
  await expect.poll(()=>f.accounts).toBeGreaterThan(0);await errorScreen(page);
  // The store DB can be unreachable; the recovery path merely unselects the
  // namespace. No logout/deletion, no pending rows discarded.
  await Promise.all([page.waitForNavigation(),btn(page,"店舗を選び直す").click()]);
  await expect.poll(()=>page.evaluate(()=>localStorage.getItem("pos.remote"))).toBeFalsy();
  expect(await page.evaluate(()=>localStorage.getItem("pos.session"))).toBe(token);
  f.holdAccount=undefined;gate.resolve();await expect(btn(page,"設定")).toBeEnabled();expect(f.writes).toBe(0);
});

test("未同期会計の応答が止まっても確定扱いせず、同じUUIDを保護し直列で回復",async({page,context})=>{
  test.setTimeout(90000);
  const f:Fixture={version:1,accounts:0,reads:0,pages:0,writes:0,grant:true,checkoutIds:[]};
  await api(context,f);await select(page);await page.goto("/");
  await expect(scan(page)).toBeEnabled({timeout:15000});
  await context.setOffline(true);
  await expect(page.getByText("オフライン（会計のみ）",{exact:true})).toBeVisible({timeout:15000});
  await btn(page,"商品一覧から追加").click();
  await selectRegisterPickerProduct(page,"架空商品0");
  await btn(page,"会計へ進む").click();await btn(page,"丁度").click();await btn(page,"会計を完了").click();
  await expect.poll(()=>dataCount(page,"pendingSales")).toBe(1);
  const gate=Promise.withResolvers<void>();f.holdCheckout=gate.promise;
  await context.setOffline(false);
  await expect.poll(()=>f.checkoutIds!.length,{timeout:15000}).toBe(1);
  await expect(page.getByText("オフライン（会計のみ）",{exact:true})).toBeVisible({timeout:15000});
  await page.waitForTimeout(5300);
  expect(await dataCount(page,"pendingSales")).toBe(1);
  expect(f.checkoutIds).toHaveLength(1);
  // Even another resume request cannot duplicate a still-unanswered mutation.
  await page.evaluate(()=>window.dispatchEvent(new Event("online")));
  await page.waitForTimeout(300);
  expect(f.checkoutIds).toHaveLength(1);expect(await dataCount(page,"pendingSales")).toBe(1);
  f.holdCheckout=undefined;gate.resolve();
  // The prior acknowledgement may now be lost to its expired lease. A new
  // explicit confirmation can replay only the same durable idempotency key.
  await expect.poll(()=>f.checkoutIds!.length,{timeout:20000}).toBe(2);
  expect(new Set(f.checkoutIds).size).toBe(1);
  await expect.poll(()=>dataCount(page,"pendingSales"),{timeout:20000}).toBe(0);
});

test("共有APIの別タブロック待ちも5秒で中断し固定診断段階だけを記録",async({page,context})=>{
  const f:Fixture={version:1,accounts:0,reads:0,pages:0,writes:0};await api(context,f);
  const other=await context.newPage();await other.goto("/manual");
  await other.evaluate(()=>{const state={held:false,release:()=>{}};Object.defineProperty(window,"watchdogApiLock",{value:state});void navigator.locks.request("pos-shared-api-flight",()=>new Promise<void>(resolve=>{state.held=true;state.release=resolve;}));});
  await expect.poll(()=>other.evaluate(()=>(window as unknown as {watchdogApiLock:{held:boolean}}).watchdogApiLock.held)).toBe(true);
  const diagnostics:string[]=[];page.on("console",m=>{if(m.text().startsWith("[pos store confirmation]"))diagnostics.push(m.text());});
  await select(page);await page.goto("/");await errorScreen(page);
  expect(diagnostics).toContain("[pos store confirmation] api-lock timeout");expect(f.accounts).toBe(0);
  await other.evaluate(()=>(window as unknown as {watchdogApiLock:{release:()=>void}}).watchdogApiLock.release());
  await btn(page,"もう一度読み込む").click();await expect(scan(page)).toBeEnabled({timeout:15000});expect(f.writes).toBe(0);
  await other.close();
});


test("別タブの共有店舗切替は元店舗の表示と操作を安全停止し、別店舗に誤転送しない",async({page,context})=>{
  const f:Fixture={version:1,accounts:0,reads:0,pages:0,writes:0,alternate:true};await api(context,f);
  await select(page);await page.goto("/");await expect(scan(page)).toBeEnabled({timeout:15000});
  await btn(page,"商品").click();await expect(page.getByText("架空商品0",{exact:true})).toBeVisible();
  const other=await context.newPage();await other.goto("/");await expect(other.locator(".shop-select")).toContainText("架空確認店舗",{timeout:15000});
  await other.locator(".shop-select").click();
  await Promise.all([other.waitForNavigation(),btn(other,"別の合成共有店舗 ・ 管理者").click()]);
  await expect(other.locator(".shop-select")).toContainText("別の合成共有店舗");
  await btn(other,"商品").click();await expect(other.getByText("別店舗限定合成商品",{exact:true})).toBeVisible();
  await expect(other.getByText("架空商品0",{exact:true})).toHaveCount(0);
  await page.bringToFront();await page.evaluate(()=>document.dispatchEvent(new Event("visibilitychange")));
  await errorScreen(page,"店舗またはログイン状態が変更されました");
  await expect(page.getByText("架空商品0",{exact:true})).toHaveCount(0);
  await expect(page.getByText("別店舗限定合成商品",{exact:true})).toHaveCount(0);
  expect(await dataCount(page,"products")).toBe(1);
  expect(f.writes).toBe(0);
  await other.close();
});

test("別タブの共有店舗選択変更で開いていたAIモーダルと旧履歴の表示を閉じる",async({page,context})=>{
  const f:Fixture={version:1,accounts:0,reads:0,pages:0,writes:0,alternate:true};await api(context,f);
  let questions=0;
  await context.route("https://neglegere.com/api/pos/help",async route=>{
    const headers={"access-control-allow-origin":new URL(page.url()).origin,"access-control-allow-credentials":"true","access-control-allow-headers":"content-type,x-pos-store,x-pos-session","access-control-allow-methods":"POST, OPTIONS"};
    if(route.request().method()==="OPTIONS")return route.fulfill({headers,status:204});
    const body=route.request().postDataJSON();
    if(body.question)questions++;
    return route.fulfill({headers,status:401,json:{}});
  });
  await select(page);await page.goto("/");await expect(scan(page)).toBeEnabled({timeout:15000});
  await btn(page,"AIチャット").click();
  const chat=page.getByRole("dialog",{name:"AIチャット",exact:true});
  await expect(chat).toBeVisible();
  await chat.getByRole("combobox",{name:"AIの種類"}).selectOption("local");
  await expect(chat.locator(".local-ruri-chat")).toBeVisible();
  // No question, history mutation, or model download is performed.
  const other=await context.newPage();await other.goto("/");await expect(other.locator(".shop-select")).toContainText("架空確認店舗",{timeout:15000});
  await other.locator(".shop-select").click();
  await Promise.all([other.waitForNavigation(),btn(other,"別の合成共有店舗 ・ 管理者").click()]);
  await expect(other.locator(".shop-select")).toContainText("別の合成共有店舗");
  await page.bringToFront();await page.evaluate(()=>document.dispatchEvent(new Event("visibilitychange")));
  await expect(chat).toBeHidden({timeout:10000});
  await expect.poll(()=>page.evaluate(()=>Boolean(history.state?.posAiHelp))).toBe(false);
  await errorScreen(page,"店舗またはログイン状態が変更されました");
  expect(questions).toBe(0);expect(f.writes).toBe(0);
  await other.close();
});
