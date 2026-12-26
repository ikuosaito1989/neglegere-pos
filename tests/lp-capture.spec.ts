import {expect,test} from "@playwright/test";
import {mkdirSync} from "node:fs";
test.use({viewport:{width:390,height:844},deviceScaleFactor:2,colorScheme:"light",reducedMotion:"reduce"});
test("LP synthetic QR read result from real camera scanner",async({page})=>{
  await page.addInitScript(()=>Object.defineProperty(navigator,"standalone",{value:true}));
  await page.goto("/");
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  await button("商品").click();await button("商品を登録").click();
  await page.getByLabel("商品名").fill("手づくりクッキー");
  await page.getByLabel("価格（円）").fill("300");
  await page.getByLabel("在庫数").fill("12");
  await button("画像を追加").click();await button("絵文字を使う").click();await button("🍪").click();
  const code=await page.getByAltText("商品QR").getAttribute("src");
  if(!code)throw Error("missing sample QR");
  await button("保存する").click();
  await page.evaluate(async src=>{
    const image=new Image();image.src=src;await image.decode();
    const canvas=document.createElement("canvas");canvas.width=960;canvas.height=720;
    const ctx=canvas.getContext("2d")!;
    Object.defineProperty(HTMLElement.prototype,"requestFullscreen",{value:undefined});
    navigator.mediaDevices.getUserMedia=async()=>{
      const draw=()=>{ctx.fillStyle="#e9e3d4";ctx.fillRect(0,0,960,720);ctx.fillStyle="white";ctx.fillRect(386,205,188,188);ctx.imageSmoothingEnabled=false;ctx.drawImage(image,397,216,166,166)};
      draw();setInterval(draw,60);
      return canvas.captureStream(15);
    };
  },code);
  await button("レジ").click();await button("QR・バーコードをスキャン").click();
  const panel=page.locator(".scanner[data-full=true]");
  await expect(panel).toBeVisible();await expect(button("カートに入れる")).toBeVisible({timeout:20000});
  await expect(panel.getByText("手づくりクッキー",{exact:true})).toBeVisible();
  await expect(page.locator(".notification-toast")).toHaveCount(0,{timeout:15000});
  mkdirSync("lp-captures",{recursive:true});await page.screenshot({path:"lp-captures/scan-result.png",animations:"disabled"});
});
