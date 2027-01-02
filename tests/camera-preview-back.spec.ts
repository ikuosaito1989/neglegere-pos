import {test,expect,type Page,type Locator} from "@playwright/test";
import {skipOptionalCashOpening} from "./support/cash-opening";

const button=(p:Page,name:string)=>p.getByRole("button",{name,exact:true});
const scanner=(p:Page)=>p.locator("body > .scanner.active");
async function installCamera(page:Page){
  // Never request the user's camera. A live blank synthetic track still
  // exercises the actual reader, video composition, crop and stream stop.
  await page.evaluate(()=>{
    const witness=window as unknown as {mediaBackStreams:MediaStream[]};
    witness.mediaBackStreams=[];
    Object.defineProperty(navigator,"mediaDevices",{configurable:true,value:{getUserMedia:async()=>{
      const canvas=document.createElement("canvas");canvas.width=480;canvas.height=360;
      const ctx=canvas.getContext("2d")!;ctx.fillStyle="white";ctx.fillRect(0,0,480,360);
      const stream=canvas.captureStream(15);witness.mediaBackStreams.push(stream);
      const timer=setInterval(()=>{if(!stream.active)clearInterval(timer);else ctx.fillRect(0,0,480,360);},60);
      return stream;
    }}});
  });
}
async function liveCamera(page:Page){
  await button(page,"QR・バーコードをスキャン").click();
  await expect(scanner(page)).toBeVisible();
  await expect(scanner(page).locator("video[data-camera-ready]")).toBeVisible({timeout:30000});
  await expect.poll(()=>page.evaluate(()=>{const streams=(window as unknown as {mediaBackStreams:MediaStream[]}).mediaBackStreams;return streams.at(-1)?.getVideoTracks().some(t=>t.readyState==="live");})).toBe(true);
}
async function touchPoint(surface:Locator,xFraction=.32,yFraction=.5){
  return surface.evaluate((el,{xFraction,yFraction})=>{
    const box=el.getBoundingClientRect(),x=box.x+box.width*xFraction,y=box.y+box.height*yFraction;
    const hit=document.elementFromPoint(x,y);
    if(!hit||!el.contains(hit))throw Error("media gesture missed surface: "+hit?.outerHTML.slice(0,120));
    return{x,y,tag:hit.tagName};
  },{xFraction,yFraction});
}
async function drag(page:Page,point:{x:number;y:number},dx:number,dy=0,check?:()=>Promise<void>,cancel=false){
  const c=await page.context().newCDPSession(page),base=Date.now()/1000-.2;
  await c.send("Input.dispatchTouchEvent",{type:"touchStart",timestamp:base,touchPoints:[{x:point.x,y:point.y}]});
  for(const part of [.25,.7,1])await c.send("Input.dispatchTouchEvent",{type:"touchMove",timestamp:base+.1*part,touchPoints:[{x:point.x+dx*part,y:point.y+dy*part}]});
  await check?.();
  await c.send("Input.dispatchTouchEvent",{type:cancel?"touchCancel":"touchEnd",timestamp:base+.11,touchPoints:[]});await c.detach();
}
async function ended(page:Page){
  await expect(scanner(page)).toHaveCount(0);
  await expect.poll(()=>page.evaluate(()=>(window as unknown as {mediaBackStreams:MediaStream[]}).mediaBackStreams.every(s=>s.getTracks().every(t=>t.readyState==="ended")))).toBe(true);
  await expect(button(page,"QR・バーコードをスキャン")).toBeVisible();
}
for(const mode of [{w:320,h:568,pwa:false},{w:375,h:667,pwa:true}])test(`カメラ中央・映像余白の右スワイプは正規戻り、読み取り・入力・結果は保護 ${mode.w}`,async({page,browserName})=>{
  test.skip(browserName!=="chromium","実CDPタッチで確認");test.setTimeout(90000);
  await skipOptionalCashOpening(page);await page.setViewportSize({width:mode.w,height:mode.h});
  if(mode.pwa)await page.addInitScript(()=>Object.defineProperty(navigator,"standalone",{value:true,configurable:true}));
  await page.goto("/");await installCamera(page);
  await button(page,"商品").click();await button(page,"商品を登録").click();
  await page.getByLabel("商品名",{exact:true}).fill("カメラ戻り検証商品");await page.getByLabel("価格（円）").fill("250");await button(page,"保存する").click();
  await button(page,"レジ").click();await liveCamera(page);
  const frame=scanner(page).locator(".target"),camera=scanner(page).locator(".scanCamera");
  const point=await touchPoint(frame),dx=Math.round(mode.w*.42);expect(point.tag).not.toBe("VIDEO");
  await drag(page,point,12);await expect(scanner(page)).toBeVisible();
  await drag(page,point,-55);await expect(scanner(page)).toBeVisible();
  await drag(page,point,15,90);await expect(scanner(page)).toBeVisible();
  // A cancelled swipe must not move the live crop or stop its track.
  const crop=await frame.boundingBox();
  await drag(page,point,dx,0,async()=>{
    const now=await frame.boundingBox();expect(now).toEqual(crop);
    await expect(scanner(page)).not.toHaveAttribute("data-back-live","");
  },true);await expect(scanner(page)).toBeVisible();
  const number=scanner(page).locator("#scan-product-number");await expect(number).toBeEnabled();await number.focus();
  await expect(scanner(page)).toHaveAttribute("data-number-entry","true");
  await drag(page,await touchPoint(frame),dx);await expect(scanner(page)).toBeVisible();
  // Real number recognition still opens its protected result; a horizontal
  // gesture inside that confirmation cannot add or close the camera.
  await number.fill("001");const result=page.getByRole("dialog",{name:"スキャン結果"});await expect(result).toContainText("カメラ戻り検証商品");
  const heading=result.getByRole("heading",{name:"カメラ戻り検証商品"});
  await drag(page,await touchPoint(heading,.2,.5),Math.round(mode.w*.32));await expect(result).toBeVisible();
  await result.getByRole("button",{name:"キャンセル"}).click();await expect(result).toHaveCount(0);
  await drag(page,await touchPoint(frame),dx);await ended(page);
  await expect(page.getByRole("region",{name:"カート"})).toContainText("カートは空です");
  await liveCamera(page);
  const background=await touchPoint(camera,.18,.18);expect(background.tag).not.toBe("VIDEO");
  await drag(page,background,Math.round(mode.w*.48));await ended(page);
  await expect(page.getByRole("region",{name:"カート"})).toContainText("カートは空です");
  if(mode.pwa){
    // Registration uses the same portal, but must return to the existing
    // dirty form without opening (or silently accepting) an unsaved warning.
    await button(page,"商品").click();await button(page,"商品を登録").click();
    const draft=page.getByLabel("商品名",{exact:true});await draft.fill("まだ保存しない商品");
    await button(page,"商品バーコードをスキャン").click();
    await expect(scanner(page).locator("video[data-camera-ready]")).toBeVisible({timeout:30000});
    await drag(page,await touchPoint(scanner(page).locator(".target")),dx);
    await expect(scanner(page)).toHaveCount(0);
    await expect(draft).toHaveValue("まだ保存しない商品");
    await expect(page.getByRole("dialog",{name:"変更を破棄しますか？"})).toHaveCount(0);
    await expect.poll(()=>page.evaluate(()=>(window as unknown as {mediaBackStreams:MediaStream[]}).mediaBackStreams.every(s=>s.getTracks().every(t=>t.readyState==="ended")))).toBe(true);
  }
});
