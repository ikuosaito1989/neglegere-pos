import {selectRegisterPickerProduct} from "./support/register-picker";
import {expect,test,type Page,type Locator,type BrowserContext} from "@playwright/test";
import {skipOptionalCashOpening} from "./support/cash-opening";
test.use({serviceWorkers:"block"});
const button=(page:Page,name:string)=>page.getByRole("button",{name,exact:true});
const scan=(page:Page)=>button(page,"QR・バーコードをスキャン");
// Linux WebKit's emulated network can leave onLine false after restoring
// connectivity. Use the same deterministic transport fixture and actual
// application offline/online events on that browser; Chromium additionally
// exercises native context.setOffline.
async function setFixtureOnline(page:Page,context:BrowserContext,browserName:string,online:boolean){
  if(browserName==="webkit"){
    await page.evaluate(online=>{
      Object.defineProperty(navigator,"onLine",{value:online,configurable:true});
      window.dispatchEvent(new Event(online?"online":"offline"));
    },online);
  }else await context.setOffline(!online);
}
test.beforeEach(async({page})=>{await skipOptionalCashOpening(page);});
async function hittable(el:Locator){
  return el.evaluate(node=>{
    const r=node.getBoundingClientRect();
    const nav=document.querySelector("body>nav")?.getBoundingClientRect();
    const hits=[[r.left+r.width/2,r.top+r.height/2],[r.left+5,r.top+r.height/2],[r.right-5,r.top+r.height/2]];
    return r.top>=0&&r.bottom<=innerHeight&&r.left>=0&&r.right<=innerWidth&&(!nav||r.bottom<=nav.top+1)&&hits.every(([x,y])=>{const hit=document.elementFromPoint(x,y);return !!hit&&node.contains(hit);});
  });
}
test("K01/K02: 小型・横向き・タブレットの会計操作を中央と両端でヒット確認",async({page},info)=>{
  await page.setViewportSize({width:375,height:667});
  await page.addInitScript(()=>Object.defineProperty(navigator,"standalone",{value:true,configurable:true}));
  await page.goto("/");
  await button(page,"商品").click();await button(page,"商品を登録").click();
  await page.getByLabel("商品名",{exact:true}).fill("合成会計商品");await page.getByLabel("価格（円）").fill("100");await button(page,"保存する").click();
  await expect(page.getByText("合成会計商品",{exact:true})).toBeVisible();
  await button(page,"レジ").click();await button(page,"商品一覧から追加").click();await selectRegisterPickerProduct(page,"合成会計商品");
  for(const [width,height] of [[320,568],[360,640],[375,667],[390,844],[412,915],[844,390],[768,1024]]){
    await page.setViewportSize({width,height});
    const next=button(page,"会計へ進む");
    if(width>660&&height>480)await next.scrollIntoViewIfNeeded();
    await expect.poll(()=>hittable(next),{message:"K01 "+width+"x"+height}).toBe(true);
    await expect(page.locator(".checkout-total-label")).toContainText("1点");
  }
  await page.setViewportSize({width:320,height:568});
  await button(page,"会計へ進む").tap();
  const complete=button(page,"会計を完了");
  await expect(complete).toBeDisabled();
  await button(page,"丁度").tap();
  for(const [width,height] of [[320,568],[360,640],[375,667],[390,844],[412,915],[844,390],[768,1024]]){
    await page.setViewportSize({width,height});
    await expect(complete).toBeEnabled();
    await expect.poll(()=>hittable(complete),{message:"K02 "+width+"x"+height}).toBe(true);
    await page.screenshot({path:info.outputPath("payment-"+width+".png")});
  }
  // The reduced keyboard viewport and focused input must not allow a
  // different control underneath the confirmation button to receive taps.
  await page.setViewportSize({width:375,height:667});
  await page.getByLabel("お預かり（円）").focus();
  await page.setViewportSize({width:375,height:360});
  await expect.poll(()=>hittable(complete)).toBe(true);
  await page.getByLabel("お預かり（円）").blur();
  await page.setViewportSize({width:375,height:667});await complete.tap();
  await expect(page.getByText(/会計完了/).first()).toBeVisible();
});

const store={id:"11111111-1111-4111-8111-111111111111",name:"合成オフライン店舗",role:"owner"};
const product={id:"P0000000000000001",name:"合成期限商品",price:100,stock:5,taxRate:0,category:"",createdAt:1,updatedAt:1,productNumber:1};
type Draft={checkoutId:string;status:string;cart:{q:number}[];payment?:{paid:number}};
async function rows<T>(page:Page,table:string){return page.evaluate(({id,table})=>new Promise<T[]>((resolve,reject)=>{
  const o=indexedDB.open("neglegere-pos-remote-"+id);o.onupgradeneeded=()=>o.transaction?.abort();o.onerror=()=>reject(o.error);o.onsuccess=()=>{
    const db=o.result,r=db.transaction(table,"readonly").objectStore(table).getAll();
    r.onsuccess=()=>{db.close();resolve(r.result);};r.onerror=()=>reject(r.error);
  };
}),{id:store.id,table});}
for(const [width,height] of [[320,568],[390,844]])test("F03: "+width+"px 期限切れは未確定のカートを保護し復帰後同一IDの会計のみ確定",async({page,context,browserName},info)=>{
  await page.setViewportSize({width,height});await page.clock.install();
  await page.addInitScript(({id,syntheticConnection})=>{localStorage.setItem("pos.remote",id);localStorage.setItem("pos.session","a".repeat(64));if(syntheticConnection)Object.defineProperty(navigator,"onLine",{value:true,configurable:true});},{id:store.id,syntheticConnection:browserName==="webkit"});
  const writes:string[]=[];let serverClock=Date.now(),issuedAt=serverClock,expiresAt=serverClock+3600000,stock=5;
  let sale:{id:string;total:number;paid:number;discount:number;method:string;void:boolean;createdAt:number;updatedAt:number}|undefined;
  await page.route("https://neglegere.com/**",r=>r.abort());
  let reachable=true;
  await page.route("https://neglegere.com/api/pos",async r=>{
    const headers={"access-control-allow-origin":"*","access-control-allow-headers":"authorization,content-type","access-control-allow-methods":"POST,OPTIONS"};
    if(!reachable)return r.abort();
    if(r.request().method()==="OPTIONS")return r.fulfill({status:204,headers});
    const {action,payload}=r.request().postDataJSON();
    if(action==="account")return r.fulfill({headers,json:{owner:true,name:"合成",stores:[store],members:[],invitations:[],offlineCheckout:true}});
    if(action==="read")return r.fulfill({headers,json:{role:"owner",version:sale?2:1,data:{products:[{...product,stock}],sales:sale?[sale]:[]},serverTime:serverClock,offlineGrant:{actor:"actor",issuedAt,expiresAt,proofs:{[product.id]:"proof"}}}});
    if(action==="checkout"){
      writes.push(payload.id);
      if(!sale){stock-=payload.lines[0].quantity;sale={id:payload.id,total:100,paid:payload.paid,discount:0,method:payload.method,void:false,createdAt:serverClock,updatedAt:serverClock};}
      return r.fulfill({headers,json:{}});
    }
    throw Error("unexpected API operation");
  });
  await page.goto("/");await expect(scan(page)).toBeEnabled({timeout:15000});
  reachable=false;await setFixtureOnline(page,context,browserName,false);await expect(page.getByText("オフライン（会計のみ）",{exact:true})).toBeVisible({timeout:15000});
  await button(page,"商品一覧から追加").click();await selectRegisterPickerProduct(page,product.name);await button(page,"会計へ進む").click();await button(page,"丁度").click();
  const before=(await rows<Draft>(page,"cartDrafts")).find(d=>d.status==="active");
  expect(before?.cart[0]?.q).toBe(1);expect(before?.checkoutId).toBeTruthy();
  const savedClock=(await rows<{receivedAt:number;serverTime?:number;grant:{issuedAt:number;expiresAt:number}}>(page,"sharedCache"))[0];
  const deadline=savedClock.receivedAt + savedClock.grant.expiresAt - (savedClock.serverTime??savedClock.grant.issuedAt);
  await page.clock.setFixedTime(new Date(deadline-1));
  await expect(page.getByText(/オフライン会計の利用期限/)).toBeVisible();
  await expect(button(page,"会計を完了")).toBeEnabled();
  await page.clock.setFixedTime(new Date(deadline+1));
  await expect(page.getByText(/オフライン会計の有効期限が切れました/).first()).toBeVisible({timeout:15000});
  await expect(page.getByText(/代金を受け取る前に/).first()).toBeVisible();
  await page.screenshot({path:info.outputPath("expired-"+width+".png")});
  const complete=button(page,"会計を完了");if(await complete.count())await expect(complete).toBeDisabled();
  await expect(page.getByText(/カートの会計は未確定です/)).toBeVisible({timeout:15000});
  expect(writes).toEqual([]);
  expect(await rows(page,"pendingSales")).toHaveLength(0);expect(await rows(page,"sales")).toHaveLength(0);
  expect((await rows<{stock:number}>(page,"products"))[0].stock).toBe(5);
  expect((await rows<Draft>(page,"cartDrafts")).find(d=>d.status==="active")?.checkoutId).toBe(before?.checkoutId);
  reachable=true;serverClock=deadline+1;issuedAt=serverClock;expiresAt=serverClock+3600000;await setFixtureOnline(page,context,browserName,true);
  await expect(scan(page)).toBeEnabled({timeout:20000});
  await expect(button(page,"会計へ進む")).toBeEnabled();
  expect(writes).toEqual([]);
  await button(page,"会計へ進む").click();await button(page,"丁度").click();await button(page,"会計を完了").click();
  await expect(page.getByText(/会計完了/).first()).toBeVisible({timeout:15000});
  await expect.poll(()=>rows(page,"pendingSales")).toHaveLength(0);
  expect(writes).toEqual([before?.checkoutId]);expect((await rows<{stock:number}>(page,"products"))[0].stock).toBe(4);
  expect((await rows<{id:string}>(page,"sales")).map(s=>s.id)).toEqual([before?.checkoutId]);
});

test("F03: サーバー確定・応答消失後の期限切れではクラウド保存未確認を明示し同一IDだけ再照合",async({page,context,browserName})=>{
  await page.setViewportSize({width:375,height:667});await page.clock.install();
  await page.addInitScript(({id,syntheticConnection})=>{localStorage.setItem("pos.remote",id);localStorage.setItem("pos.session","a".repeat(64));if(syntheticConnection)Object.defineProperty(navigator,"onLine",{value:true,configurable:true});},{id:store.id,syntheticConnection:browserName==="webkit"});
  let reachable=true, serverClock=Date.now(),issuedAt=serverClock,expiresAt=serverClock+3600000,stock=5;
  let sale:{id:string;total:number;paid:number;discount:number;method:string;void:boolean;createdAt:number;updatedAt:number}|undefined;
  const writes:{id:string;replay:boolean}[]=[];
  await page.route("https://neglegere.com/**",r=>r.abort());
  await page.route("https://neglegere.com/api/pos",async r=>{
    if(!reachable)return r.abort();
    const headers={"access-control-allow-origin":"*","access-control-allow-headers":"authorization,content-type","access-control-allow-methods":"POST,OPTIONS"};
    if(r.request().method()==="OPTIONS")return r.fulfill({status:204,headers});
    const {action,payload}=r.request().postDataJSON();
    if(action==="account")return r.fulfill({headers,json:{owner:true,name:"合成",stores:[store],members:[],invitations:[],offlineCheckout:true}});
    if(action==="read")return r.fulfill({headers,json:{role:"owner",version:sale?2:1,data:{products:[{...product,stock}],sales:sale?[sale]:[]},serverTime:serverClock,offlineGrant:{actor:"actor",issuedAt,expiresAt,proofs:{[product.id]:"proof"}}}});
    if(action==="checkout"){
      writes.push({id:payload.id,replay:Boolean(payload.offline)});
      if(!sale){
        stock-=payload.lines[0].quantity;sale={id:payload.id,total:100,paid:payload.paid,discount:0,method:payload.method,void:false,createdAt:serverClock,updatedAt:serverClock};
        reachable=false;return r.abort(); // The server has committed; only its response is lost.
      }
      if(payload.id!==sale.id)throw Error("duplicate sale");
      return r.fulfill({headers,json:{}});
    }
    throw Error("unexpected API operation");
  });
  await page.goto("/");await expect(scan(page)).toBeEnabled({timeout:15000});
  await button(page,"商品一覧から追加").click();await selectRegisterPickerProduct(page,product.name);
  await button(page,"会計へ進む").click();await button(page,"丁度").click();await button(page,"会計を完了").click();
  await expect.poll(()=>rows(page,"pendingSales"),{timeout:15000}).toHaveLength(1);
  await expect(page.getByText("オフライン（会計のみ）",{exact:true}).filter({visible:true})).toBeVisible({timeout:15000});
  await setFixtureOnline(page,context,browserName,false);
  await expect.poll(()=>rows<Draft>(page,"cartDrafts")).toHaveLength(0);
  const prior=writes[0].id;expect(writes).toEqual([{id:prior,replay:false}]);expect(stock).toBe(4);
  await page.clock.fastForward(3600100);
  await expect(page.getByText(/オフライン会計の有効期限が切れました/).first()).toBeVisible({timeout:15000});
  await expect(page.getByText(/クラウド保存結果は未確認です/)).toBeVisible();
  await expect(page.getByText(/カートの会計は未確定です/)).toHaveCount(0);
  expect((await rows<{id:string}>(page,"pendingSales")).map(p=>p.id)).toEqual([prior]);
  expect(writes).toEqual([{id:prior,replay:false}]);
  reachable=true;serverClock=Date.now()+3600100;issuedAt=serverClock;expiresAt=serverClock+3600000;
  await setFixtureOnline(page,context,browserName,true);
  await expect.poll(()=>rows(page,"pendingSales"),{timeout:20000}).toHaveLength(0);
  await expect(scan(page)).toBeEnabled({timeout:20000});
  expect(writes).toEqual([{id:prior,replay:false},{id:prior,replay:true}]);expect(stock).toBe(4);
  expect((await rows<{id:string}>(page,"sales")).map(s=>s.id)).toEqual([prior]);
});

// The user recording showed a successful item-add notification sitting
// directly over the fixed checkout button, despite pointer-events:none.
for(const [width,height] of [[320,568],[375,667]]){
  test("商品追加の通知中でも会計へ進むが見えて押せる "+width,async({page},info)=>{
    await page.setViewportSize({width,height});
    await page.addInitScript(()=>Object.defineProperty(navigator,"standalone",{value:true,configurable:true}));
    await page.goto("/");
    await button(page,"商品").click();await button(page,"商品を登録").click();
    const name="合成通知確認商品";
    await page.getByLabel("商品名",{exact:true}).fill(name);
    await page.getByLabel("価格（円）").fill("100");await button(page,"保存する").click();
    await button(page,"レジ").click();
    const quick=page.getByRole("group",{name:"売れ筋商品"});
    const product=quick.getByRole("button").filter({hasText:name});
    await expect(product).toBeVisible();
    await product.tap();
    const toast=page.getByRole("status").filter({hasText:name+" を追加しました"});
    const cta=button(page,"会計へ進む");
    await expect(toast).toBeVisible();await expect(cta).toBeEnabled();
    // Hit testing alone would pass because the old snackbar ignored pointer
    // events; verify the painted rectangles don't overlap in the same frame.
    expect(await page.evaluate(()=>{
      const toast=document.querySelector(".notification-toast")?.getBoundingClientRect();
      const bar=document.querySelector(".checkout-sticky-cart")?.getBoundingClientRect();
      const nav=document.querySelector("body>nav")?.getBoundingClientRect();
      if(!toast||!bar||!nav)return false;
      return toast.top>=0&&toast.bottom<=innerHeight&&toast.bottom<=bar.top&&bar.bottom<=nav.top+2;
    })).toBe(true);
    await expect(page.locator(".checkout-total-label")).toContainText("1点");
    await expect(page.getByLabel("合計金額（円）")).toHaveValue("100");
    await page.screenshot({path:info.outputPath("checkout-notice-"+width+".png")});
    await expect(toast).toBeVisible();
    await cta.tap();
    await expect(page.getByRole("heading",{name:"お支払い"})).toBeVisible();
    await expect(button(page,"会計を完了")).toBeDisabled();
  });
}
