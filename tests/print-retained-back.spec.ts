import {test,expect,type Page} from "@playwright/test";
test.use({serviceWorkers:"block"});
const b=(page:Page,name:string)=>page.getByRole("button",{name,exact:true});
const preview=(page:Page)=>page.locator("#preview");
const setting=(page:Page)=>page.locator("main .split").filter({has:page.locator("h2").filter({hasText:"印刷設定"})});
async function prepare(page:Page){
 await b(page,"バーコード").click();await b(page,"印刷する商品を選ぶ").click();
 const dialog=page.getByRole("dialog",{name:"印刷する商品"});
 await dialog.getByLabel("印刷検証商品の枚数").fill("2");await b(page,"決定").click();
 await expect(page.locator(".print-picker-entry")).toContainText("1商品を選択中・2枚");
 await page.getByLabel("余白（mm）").selectOption("10");
 const create=b(page,"プレビューを作成（2点）");
 await create.scrollIntoViewIfNeeded();
 const prior=await page.evaluate(()=>({top:document.documentElement.hasAttribute("data-ios-standalone")?document.querySelector("body > main")!.scrollTop:scrollY}));
 await setting(page).evaluate(el=>{(window as unknown as {printSettingsWitness:Element}).printSettingsWitness=el});
 await create.click();
 await expect(preview(page)).toBeVisible({timeout:30000});
 await expect(setting(page)).toHaveAttribute("hidden","");
 await expect(setting(page)).toHaveAttribute("inert","");
 await expect(setting(page)).toHaveAttribute("data-back-retained",/.+/);
 await expect.poll(()=>preview(page).locator("#sheets img").evaluate(el=>(el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
 await expect(page.locator("html")).not.toHaveAttribute("data-pos-detail-slide",/.+/);
 return prior.top;
}
async function startDrag(page:Page,dx:number){
 const front=preview(page);
 const heading=front.getByRole("heading",{name:"印刷プレビュー",exact:true});
 await heading.scrollIntoViewIfNeeded();
 const initialFront=(await front.boundingBox())!;
 const box=(await heading.boundingBox())!,x=Math.max(44,box.x+6),y=box.y+box.height/2;
 const c=await page.context().newCDPSession(page);
 await c.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x,y}]});
 for(let i=1;i<=5;i++){await c.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{x:x+dx*i/5,y}]});await page.waitForTimeout(30);}
 await expect(setting(page)).toHaveAttribute("data-back-retained-active","");
 const rear=await setting(page).evaluate(el=>({same:(window as unknown as {printSettingsWitness:Element}).printSettingsWitness===el,display:getComputedStyle(el).display,inert:el.hasAttribute("inert"),width:el.getBoundingClientRect().width}));
 expect(rear.same&&rear.display!=="none"&&rear.inert&&rear.width>200).toBeTruthy();
 // The foreground itself must be painted above the opaque backing paper,
 // never a blank right side while the actual settings appear on the left.
 const painted=await front.evaluate(el=>{const style=getComputedStyle(el),rect=el.getBoundingClientRect(),image=el.querySelector("#sheets img") as HTMLImageElement|null;return {x:rect.x,position:style.position,z:style.zIndex,image:!!image?.naturalWidth&&image.getClientRects().length>0}});
 expect(painted.x-initialFront.x).toBeGreaterThan(10);
 expect(painted.position).not.toBe("static");expect(painted.z).toBe("3");expect(painted.image).toBe(true);
 await expect(page.locator("main [data-back-retained-active]")).toHaveCount(1);
 return c;
}
for(const width of [320,375])test(`印刷プレビュー ${width}px：実設定DOMを指追従の背面に保持・取消・戻り位置復元`,async({page},info)=>{
 test.setTimeout(90000);
 await page.setViewportSize({width,height:width===320?568:667});
 await page.addInitScript(()=>Object.defineProperty(navigator,"standalone",{value:true}));
 const origin=new URL(info.project.use.baseURL!).origin;
 await page.route("**/*",r=>new URL(r.request().url()).origin===origin||r.request().url().startsWith("blob:")?r.continue():r.abort());
 await page.goto("/");await b(page,"商品").click();await b(page,"商品を登録").click();
 await page.getByLabel("商品名").fill("印刷検証商品");await page.getByLabel("価格（円）").fill("250");await b(page,"保存する").click();
 const prior=await prepare(page);
 let c=await startDrag(page,52);
 await page.waitForTimeout(180); // slow short pull, never a fast flick
 await c.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});await c.detach();
 await expect(setting(page)).not.toHaveAttribute("data-back-retained-active","");
 await expect(preview(page)).toBeVisible();
 c=await startDrag(page,Math.round(width*.55));
 await page.screenshot({path:info.outputPath("print-retained-"+width+".png"),animations:"disabled"});
 await c.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});await c.detach();
 await expect(preview(page)).toHaveCount(0);
 await expect(setting(page)).toBeVisible();
 await expect(page.locator("html")).not.toHaveAttribute("data-pos-detail-slide",/.+/);
 expect(await setting(page).evaluate(el=>(window as unknown as {printSettingsWitness:Element}).printSettingsWitness===el)).toBe(true);
 await expect.poll(()=>page.evaluate(()=>document.querySelector("body > main")!.scrollTop)).toBeCloseTo(prior,0);
 await expect(page.getByLabel("余白（mm）")).toHaveValue("10");
 await expect(page.locator(".print-picker-entry")).toContainText("1商品を選択中・2枚");
 await b(page,"印刷する商品を選ぶ").click();
 await expect(page.getByRole("dialog",{name:"印刷する商品"}).getByLabel("印刷検証商品の枚数")).toHaveValue("2");
});
test("共有印刷プレビューをスワイプ中に別セッションへ変更しても旧印刷設定・画像を公開しない",async({page,context},info)=>{
 test.setTimeout(90000);
 const store={id:crypto.randomUUID(),name:"共有印刷検証店",role:"owner"};
 const origin=new URL(info.project.use.baseURL!).origin,cors={"access-control-allow-origin":"*","access-control-allow-headers":"authorization, content-type","access-control-allow-methods":"POST, OPTIONS"};
 await context.route("**/*",r=>new URL(r.request().url()).origin===origin||r.request().url().startsWith("blob:")?r.continue():r.abort());
 await page.addInitScript(id=>{localStorage.setItem("pos.remote",id);localStorage.setItem("pos.session","e".repeat(64));Object.defineProperty(navigator,"standalone",{value:true})},store.id);
 let revoked=false;
 await context.route("https://neglegere.com/api/pos",async route=>{
  if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers:cors});
  const {action,store:target}=route.request().postDataJSON();expect(target).toBe(store.id);
  const product={id:"P0000000000000001",productNumber:1,name:"印刷検証商品",price:250,stock:10,taxRate:0,category:"",createdAt:1,updatedAt:1};
  if(action==="account")return route.fulfill({headers:cors,json:{owner:!revoked,stores:revoked?[]:[store],members:[],invitations:[]}});
  if(action==="read")return route.fulfill({headers:cors,json:{role:"owner",version:1,data:{products:[product],productImages:[],categories:[],sales:[],saleItems:[],paymentQrs:[],cashSessions:[],cashMovements:[]}}});
  throw Error("unexpected synthetic action "+action);
 });
 await page.goto("/");await expect(b(page,"バーコード")).toBeEnabled({timeout:30000});
 await prepare(page);
 const url=await preview(page).locator("#sheets img").getAttribute("src");
 const c=await startDrag(page,100);
 revoked=true;
 await page.evaluate(()=>{localStorage.setItem("pos.session","f".repeat(64));window.dispatchEvent(new StorageEvent("storage",{key:"pos.session",oldValue:"e".repeat(64),newValue:"f".repeat(64)}))});
 await expect(page.locator("[data-back-retained-active]")).toHaveCount(0);
 await expect(preview(page)).toHaveCount(0);
 expect(await page.evaluate(async url=>{try{return (await fetch(url!)).ok;}catch{return false;}},url)).toBe(false);
 await c.send("Input.dispatchTouchEvent",{type:"touchCancel",touchPoints:[]});await c.detach();
 await expect(page.getByRole("button",{name:"PDFを保存",exact:true})).toHaveCount(0);
});
