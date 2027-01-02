import {expect} from "@playwright/test";
import assert from "node:assert/strict";

// Both production Web/PWA and the actual embedded bundle run this scenario
// with synthetic stores and real Chromium touch events. The keyboard's
// visualViewport change is simulated; physical WKWebView bounce is not claimed.
export async function exerciseSearchScroll(page,{nativeKeyboard=false}={}){
 const b=name=>page.getByRole("button",{name,exact:true});
 await b("商品").click();
 await page.evaluate(()=>new Promise((resolve,reject)=>{
  const req=indexedDB.open("neglegere-pos");req.onerror=()=>reject(req.error);
  req.onsuccess=()=>{
   const db=req.result,tx=db.transaction("products","readwrite"),rows=tx.objectStore("products");
   tx.oncomplete=()=>{db.close();resolve()};tx.onabort=()=>reject(tx.error);
   for(let i=0;i<23;i++)rows.put({id:"P"+String(i+1).padStart(16,"0"),productNumber:i+1,name:i===0?"一味":i===1?"ココットカップ":"合成飲料"+i,category:i<2?"めし":"飲料",price:100,stock:10,taxRate:0,createdAt:i+1,updatedAt:i+1});
  };
 }));
 await page.reload();
 await b("商品").click();
 const input=page.getByRole("searchbox",{name:"商品検索"}),surface=page.locator(".search-focus-surface[data-search-focus]"),results=surface.locator(".search-focus-results");
 const rows=results.locator(".product-swipe-row");
 const initialOverflow=await page.locator("html").evaluate(el=>getComputedStyle(el).overflowY);
 let navigations=0;const navigated=frame=>{if(frame===page.mainFrame())navigations++};page.on("framenavigated",navigated);
 await input.evaluate(el=>{window.searchInputWitness=el});
 await input.fill("一味");
 await expect(rows).toHaveCount(1);
 // Keep layout viewport unchanged as in iOS WKWebView keyboard mode. The
 // result surface must size itself from the independently shrunken viewport.
 await page.evaluate(native=>{
  if(native)window.callbacks.keyboardDidShow({keyboardHeight:260});
  const viewport=window.visualViewport;
  Object.defineProperty(viewport,"height",{configurable:true,value:390});
  viewport.dispatchEvent(new Event("resize"));
 },nativeKeyboard);
 await expect(page.locator("html")).toHaveAttribute("data-pos-keyboard-open","");
 await expect(surface).toBeVisible();
 await expect.poll(()=>surface.evaluate(el=>el.getBoundingClientRect().height)).toBeLessThanOrEqual(391);
 const c=await page.context().newCDPSession(page);
 async function drag(x,y,dx,dy,fast=false){
  // Define the short deliberate flick with physical event timestamps rather
  // than letting CI IPC latency turn it into a slow release. Vertical and
  // row gestures retain their measured real movement/timing.
  const at=Date.now()/1000-.15,stamp=n=>fast?{timestamp:at+n*.016}:{};
  await c.send("Input.dispatchTouchEvent",{type:"touchStart",...stamp(0),touchPoints:[{x,y,id:1}]});
  for(let n=1;n<=6;n++){
   await c.send("Input.dispatchTouchEvent",{type:"touchMove",...stamp(n),touchPoints:[{x:x+dx*n/6,y:y+dy*n/6,id:1}]});
   await page.waitForTimeout(16);
  }
  await c.send("Input.dispatchTouchEvent",{type:"touchEnd",...stamp(7),touchPoints:[]});
  await page.waitForTimeout(90);
 }
 async function measureFrames(action){
  await page.evaluate(()=>{
   const record={active:true,frames:[]};window.searchScrollFrames=record;
   const sample=()=>{
    if(!record.active)return;
    const surface=document.querySelector(".search-focus-surface[data-search-focus]"),result=surface?.querySelector(".search-focus-results"),row=result?.querySelector(".product-swipe-row");
    if(surface&&result){
     const s=surface.getBoundingClientRect(),r=result.getBoundingClientRect();
     record.frames.push({surfaceY:s.y,resultY:r.y,rowY:row?.getBoundingClientRect().y??null,top:result.scrollTop,windowY:scrollY,exposed:!surface.contains(document.elementFromPoint(s.left+s.width/2,s.top+3))});
    }else record.frames.push({missing:true});
    requestAnimationFrame(sample);
   };
   sample();
  });
  await action();
  return page.evaluate(()=>{window.searchScrollFrames.active=false;return window.searchScrollFrames.frames});
 }
 async function blockedMove(dy){
  return results.evaluate((el,dy)=>{
   // Check cancelability in addition to Chromium's compositor coordinates.
   // Safari's rubber band is not directly reproducible in headless Chromium.
   const r=el.getBoundingClientRect(),x=r.left+8,y=r.top+8;
   const make=(type,delta)=>new TouchEvent(type,{bubbles:true,cancelable:true,touches:type==="touchend"?[]:[new Touch({identifier:31,target:el,clientX:x,clientY:y+delta})],changedTouches:[new Touch({identifier:31,target:el,clientX:x,clientY:y+delta})]});
   el.dispatchEvent(make("touchstart",0));
   const motion=make("touchmove",dy);
   el.dispatchEvent(motion);el.dispatchEvent(make("touchend",dy));
   return motion.defaultPrevented;
  },dy);
 }
 async function stable(count){
  await expect(rows).toHaveCount(count);
  await expect(results).toHaveAttribute("data-search-scrollable","false");
  assert.equal(await results.evaluate(el=>el.scrollTop),0);
  const box=await results.boundingBox();
  const x=box.x+box.width*.6,lo=box.y+Math.min(box.height*.23,45),hi=box.y+box.height-30;
  const expected=await measureFrames(async()=>{
   await drag(x,lo,0,Math.min(70,hi-lo));
   await drag(x,hi,0,-Math.min(70,hi-lo));
  });
  assert.ok(expected.length>=8);
  console.log("短い検索結果 "+count+"件: "+expected.length+" frames; panel/row/scroll displacement <= 1px");
  assert.ok(expected.every(f=>!f.missing&&!f.exposed&&Math.abs(f.surfaceY-expected[0].surfaceY)<=1&&Math.abs(f.resultY-expected[0].resultY)<=1&&Math.abs((f.rowY??0)-(expected[0].rowY??0))<=1&&f.top===0&&Math.abs(f.windowY-expected[0].windowY)<=1),JSON.stringify(expected));
  assert.equal(await blockedMove(70),true);
  assert.equal(await blockedMove(-70),true);
  await expect(input).toBeFocused();
  await expect(page.locator("html")).toHaveAttribute("data-pos-keyboard-open","");
 }
 await stable(1);
 // IME composition must not end because the user tries a vertical search drag.
 await input.dispatchEvent("compositionstart",{data:"み"});
 const r=await results.boundingBox();await drag(r.x+r.width*.6,r.y+30,0,70);
 await expect(input).toBeFocused();await expect(input).toHaveValue("一味");
 await input.dispatchEvent("compositionend",{data:"一味"});
 await input.fill("めし");await stable(2);
 await input.fill("zzqxyzz");await stable(0);
 await input.fill("");await expect(rows).toHaveCount(20);
 await expect(results).toHaveAttribute("data-search-scrollable","true");
 assert.equal(await blockedMove(65),true);
 assert.equal(await blockedMove(-65),false);
 const many=await results.boundingBox(),frames=await measureFrames(async()=>{await drag(many.x+many.width*.6,many.y+many.height-30,0,-Math.min(155,many.height-50));});
 await expect.poll(()=>results.evaluate(el=>el.scrollTop)).toBeGreaterThan(20);
 assert.ok(frames.every(f=>!f.missing&&!f.exposed&&Math.abs(f.surfaceY-frames[0].surfaceY)<=1&&Math.abs(f.resultY-frames[0].resultY)<=1&&Math.abs(f.windowY-frames[0].windowY)<=1));
 await expect(input).toBeFocused();
 // Same mounted panel returns to a fixed state after a formerly overflowing
 // result is filtered down, with no remount or leftover scroll offset.
 await input.fill("一味");await stable(1);
 const row=rows.first(),box=await row.boundingBox();
 await drag(box.x+box.width*.7,box.y+box.height/2,-70,0);
 await expect(row).toHaveAttribute("data-open","");
 await drag(box.x+box.width*.4,box.y+box.height/2,70,0);
 await expect(row).not.toHaveAttribute("data-open","");
 await expect(input).toHaveValue("一味");
 await expect(surface).toBeVisible();
 const blank=await results.boundingBox();
 await drag(blank.x+45,blank.y+blank.height-30,100,0,true);
 await expect(surface).toHaveCount(0);
 await expect(input).toHaveValue("一味");
 await expect(input).not.toBeFocused();
 // Closing the search releases the temporary root scroll lock.
 assert.equal(await page.locator("html").evaluate(el=>getComputedStyle(el).overflowY),initialOverflow);
 await expect(page.locator("[data-search-scrollable]")).toHaveCount(0);
 assert.equal(await input.evaluate(el=>window.searchInputWitness===el),true);
 assert.equal(navigations,0);page.off("framenavigated",navigated);
 if(nativeKeyboard)await page.evaluate(()=>window.callbacks.keyboardDidHide({}));
 await c.detach();
}
