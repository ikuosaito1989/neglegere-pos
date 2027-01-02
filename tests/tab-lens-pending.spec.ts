import {test,expect,type Page,type CDPSession} from "@playwright/test";
test.use({serviceWorkers:"block"});
const tabs=["商品","バーコード","レジ","売上","設定"] as const;
const tab=(page:Page,index:number)=>page.getByRole("navigation",{name:"メインメニュー"}).getByRole("button",{name:tabs[index],exact:true});
const marker=(page:Page)=>page.locator(".tab-marker");
const activeScreen=(page:Page)=>page.locator("body > main");
type Sample={position:number;current:number;screen:string|null;drag:boolean;pending:boolean;loading:boolean};
type Witness={catalogReads:number;release?:()=>void;samples:Sample[];record:boolean};
async function ready(page:Page,width:number){
  await page.setViewportSize({width,height:width===375?667:568});
  await page.addInitScript(()=>{
    localStorage.setItem("pos.tab","3");Object.defineProperty(navigator,"standalone",{value:true,configurable:true});
    const state:Witness={catalogReads:0,samples:[],record:false};(window as unknown as {tabLensWitness:Witness}).tabLensWitness=state;
    for(const key of ["openCursor","getAll"] as const){
      const original=IDBIndex.prototype[key] as (...args:unknown[])=>unknown;
      Object.defineProperty(IDBIndex.prototype,key,{configurable:true,writable:true,value:function(this:IDBIndex,...args:unknown[]){
        if(this.objectStore.name==="products"&&this.name==="updatedAt")state.catalogReads++;
        return original.apply(this,args);
      }});
    }
  });
  await page.goto("/");await expect(activeScreen(page)).toHaveAttribute("aria-label","売上");await expect(tab(page,3)).toHaveAttribute("aria-current","true");
  await expect(tab(page,1)).toBeEnabled({timeout:25000});await expect(page.locator("nav")).not.toHaveAttribute("inert","");
}
async function holdProducts(page:Page){
  // A genuine IndexedDB write transaction (read-only requests inside it,
  // never changing data) holds subsequent catalog transactions until release.
  await page.evaluate(()=>new Promise<void>((resolve,reject)=>{
    const state=(window as unknown as {tabLensWitness:Witness}).tabLensWitness;
    let held=true;state.release=()=>{held=false;};const req=indexedDB.open("neglegere-pos");req.onerror=()=>reject(req.error);
    req.onsuccess=()=>{const db=req.result,tx=db.transaction("products","readwrite"),store=tx.objectStore("products");tx.oncomplete=()=>db.close();tx.onerror=()=>reject(tx.error);
      let first=true;function keep(){const read=store.get("pending-lens-nonexistent-fixture");read.onsuccess=()=>{if(first){first=false;resolve();}if(held)keep();};}keep();};
  }));
}
const release=(page:Page)=>page.evaluate(()=>(window as unknown as {tabLensWitness:Witness}).tabLensWitness.release?.());
const reads=(page:Page)=>page.evaluate(()=>(window as unknown as {tabLensWitness:Witness}).tabLensWitness.catalogReads);
async function arm(page:Page){await page.evaluate(()=>{
  const state=(window as unknown as {tabLensWitness:Witness}).tabLensWitness;state.record=true;state.samples=[];
  function sample(){if(!state.record)return;const bar=document.querySelector("nav > div")!,mark=bar.querySelector(".tab-marker")!,buttons=Array.from(bar.querySelectorAll(":scope > button"));
    const a=mark.getBoundingClientRect(),base=buttons[0].getBoundingClientRect();state.samples.push({position:(a.x+a.width/2-base.x-base.width/2)/base.width,current:buttons.findIndex(b=>b.getAttribute("aria-current")==="true"),screen:document.querySelector("main")?.getAttribute("aria-label")??null,drag:bar.hasAttribute("data-dragging"),pending:mark.hasAttribute("data-glass-pending"),loading:!!document.querySelector(".navigation-preparation-overlay")});requestAnimationFrame(sample);}
  requestAnimationFrame(sample);
});}
async function finish(page:Page){return page.evaluate(()=>{const w=(window as unknown as {tabLensWitness:Witness}).tabLensWitness;w.record=false;return w.samples;});}
async function drag(client:CDPSession,page:Page,from:number,to:number){
 const a=(await tab(page,from).boundingBox())!,b=(await tab(page,to).boundingBox())!,y=a.y+a.height/2,start=a.x+a.width/2,end=b.x+b.width/2;
 await client.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x:start,y}]});
 for(const fraction of [.25,.5,.75,1])await client.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{x:start+(end-start)*fraction,y}]});
 await client.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
}
async function aligned(page:Page,index:number){await expect(activeScreen(page)).toHaveAttribute("aria-label",tabs[index]);await expect(tab(page,index)).toHaveAttribute("aria-current","true");
 await expect(marker(page)).not.toHaveAttribute("data-glass-pending","");await expect(marker(page)).not.toHaveAttribute("data-glass-moving","");
 await expect.poll(async()=>{const a=(await marker(page).boundingBox())!,b=(await tab(page,index).boundingBox())!;return Math.abs(a.x+a.width/2-b.x-b.width/2);}).toBeLessThan(2);
}

test("下部レンズは遅い印刷準備中に旧タブへ往復せず、連打でも一回のDB読込から選択を確定",async({page,browserName})=>{
 test.skip(browserName!=="chromium","実CDPタッチ");test.setTimeout(90000);await ready(page,375);await holdProducts(page);
 const client=await page.context().newCDPSession(page);const before=await reads(page);
 try{
   await arm(page);await drag(client,page,3,1);
   await expect(marker(page)).toHaveAttribute("data-glass-pending","");await expect(page.locator(".navigation-preparation-overlay")).toBeVisible();
   await expect(tab(page,3)).toHaveAttribute("aria-current","true");await expect(activeScreen(page)).toHaveAttribute("aria-label","売上");
   await expect.poll(()=>reads(page)).toBe(before+1);
   const at=(await marker(page).boundingBox())!;
   await tab(page,1).tap();await tab(page,1).tap();
   await expect(marker(page)).toHaveAttribute("data-glass-pending","");await expect(page.locator(".navigation-preparation-overlay")).toBeVisible();
   expect(await reads(page)).toBe(before+1);
   const held=(await marker(page).boundingBox())!;expect(Math.abs(held.x-at.x)).toBeLessThan(2);
   await release(page);await aligned(page,1);
   const fs=await finish(page),first=fs.findIndex(f=>f.pending);expect(first).toBeGreaterThanOrEqual(0);
   const pending=fs.slice(first).filter(f=>f.screen==="売上");expect(pending.length).toBeGreaterThan(0);
   expect(pending.every(f=>f.current===3&&Math.abs(f.position-1)<.12),JSON.stringify(pending)).toBe(true);
   const loadingAt=pending.findIndex(f=>f.loading);expect(loadingAt).toBeGreaterThanOrEqual(0);expect(pending.slice(loadingAt).every(f=>f.loading)).toBe(true);
   expect(fs.some(f=>f.current===1&&f.screen==="バーコード")).toBe(true);
   expect(await reads(page)).toBe(before+1);
 }finally{await release(page);await client.detach();}
});

test("読込中の選択取消・7pxの小さなタップずれ・OS中断はレンズを残さない",async({page,browserName})=>{
 test.skip(browserName!=="chromium","実CDPタッチ");test.setTimeout(90000);await ready(page,320);await holdProducts(page);
 const client=await page.context().newCDPSession(page);
 try{
   await drag(client,page,3,1);await expect(marker(page)).toHaveAttribute("data-glass-pending","");await expect(page.locator(".navigation-preparation-overlay")).toBeVisible();
   await tab(page,3).tap();await aligned(page,3);await expect(page.locator(".navigation-preparation-overlay")).toHaveCount(0);
   await release(page);await page.waitForTimeout(400);await aligned(page,3);
   const a=(await tab(page,2).boundingBox())!,x=a.x+a.width/2,y=a.y+a.height/2;
   await client.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x,y}]});await client.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{x:x+7,y}]});
   await expect(page.locator("nav > div")).not.toHaveAttribute("data-dragging","");await client.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});await aligned(page,2);
   const b=(await tab(page,2).boundingBox())!,c=(await tab(page,4).boundingBox())!,py=b.y+b.height/2;
   await client.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x:b.x+b.width/2,y:py}]});await client.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{x:c.x+c.width/2,y:py}]});
   await expect(page.locator("nav > div")).toHaveAttribute("data-dragging","");await page.evaluate(()=>window.dispatchEvent(new Event("blur")));
   await expect(page.locator("nav > div")).not.toHaveAttribute("data-dragging","");await client.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});await aligned(page,2);
 }finally{await release(page);await client.detach();}
});
