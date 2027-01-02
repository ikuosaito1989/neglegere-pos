import {test,expect} from "@playwright/test";
import {skipOptionalCashOpening} from "./support/cash-opening";
test("売上履歴一覧から実売上ダッシュボードへ戻る・固定ナビと同一スクロール",async({page})=>{
 test.setTimeout(90000);await skipOptionalCashOpening(page);
 await page.setViewportSize({width:375,height:667});await page.addInitScript(()=>Object.defineProperty(navigator,"standalone",{value:true}));
 await page.goto("/");await expect(page.getByRole("button",{name:"商品一覧から追加",exact:true})).toBeEnabled({timeout:30000});
 await page.evaluate(()=>new Promise<void>((resolve,reject)=>{
  const req=indexedDB.open("neglegere-pos");req.onerror=()=>reject(req.error);req.onsuccess=()=>{
   const tx=req.result.transaction(["sales","saleItems","reportTotals","reportLedger"],"readwrite"),now=Date.now();
   tx.objectStore("reportTotals").clear();tx.objectStore("reportLedger").clear();
   for(let i=0;i<6;i++){
    const id="synthetic-sales-back-"+i,createdAt=now-i*1000;
    tx.objectStore("sales").put({id,createdAt,updatedAt:createdAt,total:120,paid:120,discount:0,method:"現金",void:false});
    tx.objectStore("saleItems").put({id:id+"-item",saleId:id,name:"合成売上",taxRate:0,price:120,quantity:1,net:120,tracked:false,createdAt,updatedAt:createdAt});
   }
   tx.oncomplete=()=>{req.result.close();resolve()};tx.onabort=()=>reject(tx.error);
  };
 }));
 await page.reload();await page.getByRole("button",{name:"売上",exact:true}).click();
 const more=page.getByRole("button",{name:"すべて見る（6件）",exact:true});
 await expect(more).toBeVisible({timeout:30000});await more.scrollIntoViewIfNeeded();
 const before=await page.evaluate(()=>{
  const root=document.querySelector(".sales-overview")!.closest("[data-back-retained-pane]")!;
  Object.assign(window,{previousSalesScreen:root});
  return document.querySelector("body > main")!.scrollTop;
 });
 await more.click();
 const title=page.getByRole("heading",{name:"売上履歴一覧",exact:true}),nav=page.locator("body > nav");
 await expect(title).toBeVisible();await expect(page.locator("html")).not.toHaveAttribute("data-pos-detail-slide",/.*/);
 const origin=(await title.boundingBox())!,navOrigin=(await nav.boundingBox())!,client=await page.context().newCDPSession(page);
 const x=origin.x+24,y=origin.y+origin.height/2,dx=112,base=Date.now()/1000-.8;
 await client.send("Input.dispatchTouchEvent",{type:"touchStart",timestamp:base,touchPoints:[{x,y}]});
 await client.send("Input.dispatchTouchEvent",{type:"touchMove",timestamp:base+.55,touchPoints:[{x:x+dx,y}]});
 const back=page.locator("[data-back-retained-active]");
 await expect(back).toHaveCount(1);await expect(back).toHaveAttribute("inert","");
 expect(await back.evaluate(el=>el===(window as unknown as {previousSalesScreen:Element}).previousSalesScreen)).toBe(true);
 await expect.poll(()=>back.evaluate(el=>Number(getComputedStyle(el).filter.match(/brightness\(([\d.]+)\)/)?.[1]))).toBeGreaterThan(.86);
 await expect.poll(async()=>Math.abs((await title.boundingBox())!.x-origin.x-dx)).toBeLessThanOrEqual(2);
 expect(Math.abs((await nav.boundingBox())!.x-navOrigin.x)).toBeLessThanOrEqual(1);
 await page.screenshot({path:test.info().outputPath("sales-history-actual-parent.png"),scale:"css"});
 await client.send("Input.dispatchTouchEvent",{type:"touchEnd",timestamp:base+.56,touchPoints:[]});
 await expect(title).toBeVisible();await expect(back).toHaveCount(0);
 const fast=Date.now()/1000-.2;
 await client.send("Input.dispatchTouchEvent",{type:"touchStart",timestamp:fast,touchPoints:[{x,y}]});
 await client.send("Input.dispatchTouchEvent",{type:"touchMove",timestamp:fast+.07,touchPoints:[{x:x+40,y}]});
 await client.send("Input.dispatchTouchEvent",{type:"touchEnd",timestamp:fast+.08,touchPoints:[]});await client.detach();
 await expect(title).toBeHidden();await expect(more).toBeVisible();
 await expect.poll(()=>page.evaluate(()=>document.querySelector("body > main")!.scrollTop)).toBe(before);
});
