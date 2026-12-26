import { expect,test } from "@playwright/test";
test("capture real checkout camera and recognized sample",async({page},testInfo)=>{
 await page.setViewportSize({width:390,height:844});
 await page.goto("/");
 const button=(name:string)=>page.getByRole("button",{name,exact:true});
 await button("商品").click();await button("商品を登録").click();
 await page.getByLabel("商品名").fill("焼き菓子");
 await button("画像を追加").click();await button("絵文字を使う").click();await button("🍪").click();
 await page.getByLabel("価格（円）").fill("300");
 await page.getByLabel("在庫数").fill("10");
 await page.getByAltText("商品QR").evaluate(async el=>{
 const img=el as HTMLImageElement;await img.decode();
 const c=document.createElement("canvas");c.width=480;c.height=360;const ctx=c.getContext("2d")!;
 navigator.mediaDevices.getUserMedia=async()=>{
 let stream:MediaStream;
 const draw=()=>{
 ctx.fillStyle="#d7c6ac";ctx.fillRect(0,0,480,360);
 for(let y=0;y<360;y+=100){ctx.strokeStyle="#ad947040";ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(480,y);ctx.stroke();}
 const found=document.body.dataset.demoCenter==="yes";
 const y=found?144:61;
 ctx.save();ctx.translate(240,y);
 ctx.fillStyle="#a67e48";ctx.shadowColor="#5b473366";ctx.shadowBlur=18;ctx.shadowOffsetY=6;ctx.fillRect(-73,-82,146,153);ctx.shadowBlur=0;ctx.shadowOffsetY=0;
 ctx.strokeStyle="#c5a678";ctx.lineWidth=3;ctx.strokeRect(-68,-77,136,143);
 ctx.fillStyle="#faf6e9";ctx.fillRect(-56,-73,112,135);
 ctx.fillStyle="#4c402b";ctx.font="bold 14px sans-serif";ctx.textAlign="center";ctx.fillText("焼き菓子",0,-57);ctx.font="13px sans-serif";ctx.fillText("¥300",0,-43);
 ctx.imageSmoothingEnabled=false;ctx.drawImage(img,-43,-43,86,86);ctx.restore();
 };
 draw();const timer=setInterval(()=>{if(!stream?.active){clearInterval(timer);return;}draw()},60);
 stream=c.captureStream(15);return stream;
 };
 });
 await button("保存する").click();await button("レジ").click();
 await button("QR・バーコードをスキャン").click();const panel=page.locator(".scanner[data-full=true]");
 await expect(panel.locator("video")).toHaveAttribute("data-camera-ready","");
 await expect(panel.locator(".checkoutAim")).toBeVisible();
 await expect(button("カートに入れる")).toHaveCount(0);
 await page.waitForTimeout(400);await panel.screenshot({path:testInfo.outputPath("camera.jpg"),type:"jpeg",quality:90,animations:"disabled"});
 await page.evaluate(()=>document.body.dataset.demoCenter="yes");
 await expect(button("カートに入れる")).toBeVisible({timeout:15000});await expect(panel.getByRole("dialog")).toContainText("¥300");
 await expect(button("カートに入れる")).toBeVisible();
 await panel.screenshot({path:testInfo.outputPath("result.jpg"),type:"jpeg",quality:90,animations:"disabled"});
});
