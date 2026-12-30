import {test,expect} from "@playwright/test";
import QR from "qrcode";
test("スキャンのライト・写真・商品番号が小画面で重ならず操作できる",async({page},info)=>{
  await page.setViewportSize({width:375,height:667});
  await page.addInitScript(()=>Object.defineProperty(navigator,"standalone",{value:true,configurable:true}));
  await page.goto("/");
  // Install an own mediaDevices mock on the loaded document. Assigning an
  // inherited getUserMedia method during WebKit init can silently fail and
  // request a real camera, which this synthetic test must never do.
  await page.evaluate(()=>{
    const getUserMedia=async()=>{
      const canvas=document.createElement("canvas");canvas.width=480;canvas.height=360;
      const ctx=canvas.getContext("2d")!;ctx.fillStyle="white";ctx.fillRect(0,0,480,360);
      const image=new Image();image.src=String((window as unknown as {testQr?:string}).testQr??"");
      const stream=canvas.captureStream(15);
      // WebKit may return another JS wrapper for the same synthetic track
      // through video.srcObject. Mock the synthetic page's track methods on
      // the prototype so that wrapper cannot accidentally use hardware APIs.
      Object.defineProperty(MediaStreamTrack.prototype,"getCapabilities",{value:()=>({torch:true}),configurable:true});
      Object.defineProperty(MediaStreamTrack.prototype,"applyConstraints",{value:async()=>{},configurable:true});
      const timer=setInterval(()=>{if(!stream.active)clearInterval(timer);else {ctx.fillRect(0,0,480,360);if(image.complete&&image.naturalWidth)ctx.drawImage(image,180,84,120,120);}},60);
      return stream;
    };
    Object.defineProperty(navigator,"mediaDevices",{value:{getUserMedia},configurable:true});
  });
  const b=(name:string)=>page.getByRole("button",{name,exact:true});
  await b("商品").click();await b("商品を登録").click();
  await page.getByLabel("商品名",{exact:true}).fill("合成ライト確認商品");
  await page.getByLabel("価格（円）").fill("100");await b("保存する").click();
  await expect(page.getByText("合成ライト確認商品",{exact:true})).toBeVisible();
  const id=await page.evaluate(()=>new Promise<string>((resolve,reject)=>{
    const open=indexedDB.open("neglegere-pos");open.onerror=()=>reject(open.error);open.onsuccess=()=>{
      const req=open.result.transaction("products","readonly").objectStore("products").getAll();
      req.onsuccess=()=>{const p=req.result.find(row=>row.name==="合成ライト確認商品");open.result.close();resolve(p.id);};
      req.onerror=()=>reject(req.error);
    };
  }));
  const qr=await QR.toDataURL(id,{margin:4,scale:8});
  await page.evaluate(qr=>{(window as unknown as {testQr:string}).testQr=qr;},qr);
  await b("レジ").click();await b("QR・バーコードをスキャン").click();
  const camera=page.locator(".scanner[data-full=true] .scanCamera");
  await expect.poll(()=>camera.evaluate(host=>{const v=host.querySelector("video");if(!v)return false;const a=host.getBoundingClientRect(),b=v.getBoundingClientRect();return b.width>=a.width-1&&b.height>=a.height-1;})).toBe(true);
  await expect(page.getByRole("dialog",{name:"スキャン結果"})).toContainText("合成ライト確認商品");
  await b("カートに入れる").click();await expect(b("カートを見る")).toBeVisible();
  await expect(b("同じ商品を再スキャン")).toBeVisible();
  const light=page.getByRole("button",{name:"ライト",exact:true});
  const photo=page.locator(".scanTools label");
  const number=page.locator("#scan-product-number");
  await expect(light).toBeVisible();
  for(const [width,height] of [[320,568],[360,640],[375,667],[390,844],[412,732],[844,390]]){
    await page.setViewportSize({width,height});
    await expect(light).toBeVisible();
    await expect.poll(()=>light.evaluate(element=>{
      const r=element.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
      return Boolean(hit&&element.contains(hit));
    })).toBe(true);
    await expect.poll(()=>photo.evaluate(element=>{
      const r=element.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
      return r.width>=44&&r.height>=44&&Boolean(hit&&element.contains(hit));
    })).toBe(true);
    await light.tap();
    await expect(light).toHaveAttribute("aria-pressed","true");await expect(number).not.toBeFocused();
    await light.tap();await expect(light).toHaveAttribute("aria-pressed","false");
    const chooserPromise=page.waitForEvent("filechooser");
    await photo.tap();
    await (await chooserPromise).setFiles([]);
    await expect(number).not.toBeFocused();
    await expect(page.locator(".scanCart").getByRole("button",{name:"会計へ進む"})).toBeVisible();
    await page.screenshot({path:info.outputPath("scanner-"+width+".png")});
  }
});
