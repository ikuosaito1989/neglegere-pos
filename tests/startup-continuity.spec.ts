import {test,expect,type Page} from "@playwright/test";
test.use({serviceWorkers:"block",viewport:{width:375,height:667}});

type Audit={frames:number;loadingFrames:number;overlaps:number;uncovered:number;newOverlays:number;logoSkeleton:number;wrongTab:number;catalogReads:number;catalogWaits:number;done:boolean};
const audit=(page:Page)=>page.evaluate(()=>(window as unknown as {startAudit:Audit}).startAudit);

async function startup(page:Page,count:number,role:"owner"|"cashier"="owner",holdCatalog=false){
 const shop={id:crypto.randomUUID(),name:"架空の起動店舗",role};
 const rows=Array.from({length:count},(_,i)=>({id:"P"+String(i+1).padStart(16,"0"),name:"起動商品"+(i+1),productNumber:i+1,price:100,stock:10,taxRate:0,category:"",createdAt:1,updatedAt:i+1}));
 await page.addInitScript(({store,holdCatalog})=>{
   Object.defineProperty(navigator,"standalone",{value:true});
   localStorage.setItem("pos.remote",store);localStorage.setItem("pos.session","e".repeat(64));localStorage.setItem("pos.tab","0");
   const state:Audit={frames:0,loadingFrames:0,overlaps:0,uncovered:0,newOverlays:0,logoSkeleton:0,wrongTab:0,catalogReads:0,catalogWaits:0,done:false};
   Object.assign(window,{startAudit:state});
   let first:Element|undefined;
   function visible(node:Element){return node.getClientRects().length>0&&getComputedStyle(node).visibility!=="hidden";}
   function sample(){
     if(state.done)return;state.frames++;
     const overlays=Array.from(document.querySelectorAll(".loading-overlay")).filter(visible);
     const overlay=overlays[0];
     const complete=!!document.querySelector(".product-list-layout")||(!overlay&&!!document.querySelector("main[aria-label=\"レジ\"] .scanner"));
     if(overlay){
       state.loadingFrames++;
       if(!first)first=overlay;else if(first!==overlay){state.newOverlays++;first=overlay;}
       if(overlays.length>1)state.overlaps++;
       if(overlay.querySelector(".pos-logo[data-skeleton-image]"))state.logoSkeleton++;
       // Test the real hit surface: an old nav marker underneath must not
       // be exposed at any time before the selected tab is prepared.
       const point=document.elementFromPoint(innerWidth/2,innerHeight-30);
       if(point&&!overlay.contains(point))state.wrongTab++;
     }else if(first&&!complete)state.uncovered++;
     if(first&&complete&&!overlay)state.done=true;
     requestAnimationFrame(sample);
   }
   requestAnimationFrame(sample);
   // Queue a real lock on the post-auth catalog's three-table readonly
   // transaction. All server confirmation and writes are already committed.
   // No artificial delay inside React, no data mutation or synthetic result.
   const original=IDBDatabase.prototype.transaction;
   IDBDatabase.prototype.transaction=function(...args:Parameters<IDBDatabase["transaction"]>){
     const names=args[0];
     if(this.name==="neglegere-pos-remote-"+store&&args[1]==="readonly"&&Array.isArray(names)&&names.length===3&&["sharedSync","sharedCache","products"].every(n=>names.includes(n))&&state.catalogWaits===0){
       state.catalogWaits++;
       const lock=original.call(this,"products","readwrite"),table=lock.objectStore("products");
       const until=performance.now()+(holdCatalog?12000:1000);
       let released=false;
       Object.assign(window,{releaseStartupCatalog:()=>{released=true;}});
       function keep(){if(!released&&performance.now()<until){const req=table.get("synthetic-read-lock");req.onsuccess=keep;}}
       keep();
     }
     return original.apply(this,args);
   };
   for(const key of ["getAll","openCursor"] as const){
     const original=IDBIndex.prototype[key] as (...args:unknown[])=>unknown;
     Object.defineProperty(IDBIndex.prototype,key,{configurable:true,writable:true,value:function(this:IDBIndex,...args:unknown[]){
       if(this.objectStore.name==="products"&&this.name==="updatedAt")state.catalogReads++;
       return original.apply(this,args);
     }});
   }
 },{store:shop.id,holdCatalog});
 let release!:()=>void;
 const gate=new Promise<void>(resolve=>release=resolve);
 const headers={"access-control-allow-origin":"*","access-control-allow-headers":"authorization,content-type","access-control-allow-methods":"POST,OPTIONS"};
 await page.route("https://neglegere.com/api/pos",async route=>{
   if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers});
   const {action,store}=route.request().postDataJSON();
   expect(store).toBe(shop.id);
   if(action==="account")return route.fulfill({headers,json:{owner:role==="owner",stores:[shop],members:[],invitations:[]}});
   if(action==="read"){await gate;return route.fulfill({headers,json:{role,version:1,data:{products:role==="owner"?rows:[],categories:[],sales:[],saleItems:[],productImages:[],paymentQrs:[]}}});}
   throw Error("Unexpected fixture action "+action);
 });
 return release;
}

test("冷起動の共有店舗確認から10,040商品表示まで同じロゴ付きオーバーレイを継続する",async({page})=>{
 test.setTimeout(120000);
 const release=await startup(page,10040);
 const overlay=page.locator(".loading-overlay[data-startup-loading]");
 try{
   await page.goto("/");
   await expect(overlay).toBeVisible();
   await expect(overlay).toContainText("店舗を確認中…");
   await expect(overlay.getByRole("button",{name:"中止"})).toHaveCount(0);
   await expect(overlay.locator(".pos-logo")).not.toHaveAttribute("data-skeleton-image",/.+/);
   const node=await overlay.elementHandle();
   await page.waitForTimeout(400);release();
   await expect(overlay).toContainText("商品を読み込んでいます…",{timeout:60000});
   expect(await node!.evaluate(el=>el.isConnected&&el===document.querySelector(".loading-overlay[data-startup-loading]"))).toBe(true);
   await expect(page.getByText("10,040件の商品",{exact:true})).toBeVisible({timeout:60000});
   await expect(overlay).toHaveCount(0);
   await expect(page.getByRole("navigation",{name:"メインメニュー"}).getByRole("button",{name:"商品",exact:true})).toHaveAttribute("aria-current","true");
   await expect.poll(async()=>(await audit(page)).done).toBe(true);
   const result=await audit(page);
   expect(result.loadingFrames).toBeGreaterThan(5);
   expect(result).toMatchObject({overlaps:0,uncovered:0,newOverlays:0,logoSkeleton:0,wrongTab:0,catalogReads:1,catalogWaits:1});
   console.log("startup frame audit",JSON.stringify(result));
 }finally{release();}
});

test("起動後のカタログ読み取りだけ安全に中止できる・認証中は中止しない",async({page})=>{
 const release=await startup(page,50,"owner",true);
 const overlay=page.locator(".loading-overlay[data-startup-loading]");
 try{
   await page.goto("/");
   await expect(overlay).toContainText("店舗を確認中…");
   await page.waitForTimeout(2100);
   await expect(overlay.getByRole("button",{name:"中止"})).toHaveCount(0);
   release();
   await expect(overlay).toContainText("商品を読み込んでいます…",{timeout:20000});
   await expect.poll(async()=>(await audit(page)).catalogWaits).toBe(1);
   await overlay.getByRole("button",{name:"中止"}).click({timeout:10000});
   await page.evaluate(()=>(window as unknown as {releaseStartupCatalog?:()=>void}).releaseStartupCatalog?.());
   await expect(overlay).toHaveCount(0);
   await expect(page.getByRole("main",{name:"レジ"})).toBeVisible();
   await expect(page.getByText("起動商品50",{exact:true})).toHaveCount(0);
   await expect(page.getByRole("button",{name:"QR・バーコードをスキャン"})).toBeEnabled({timeout:15000});
 }finally{release();await page.evaluate(()=>(window as unknown as {releaseStartupCatalog?:()=>void}).releaseStartupCatalog?.()).catch(()=>{});}
});

test("保存済み商品タブの権限が失効した起動では許可されたレジだけ表示する",async({page})=>{
 const release=await startup(page,50,"cashier");
 try{
   await page.goto("/");
   await expect(page.locator(".loading-overlay[data-startup-loading]")).toBeVisible();
   release();
   await expect(page.getByRole("button",{name:"QR・バーコードをスキャン"})).toBeEnabled({timeout:20000});
   await expect(page.locator(".loading-overlay[data-startup-loading]")).toHaveCount(0);
   await expect(page.getByRole("button",{name:"商品",exact:true})).toBeDisabled();
   await expect(page.getByRole("button",{name:"レジ",exact:true})).toHaveAttribute("aria-current","true");
   expect((await audit(page)).catalogReads).toBe(0);
   expect((await audit(page)).catalogWaits).toBe(0);
 }finally{release();}
});
