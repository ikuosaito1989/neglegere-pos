import {test,expect} from "@playwright/test";
import {skipOptionalCashOpening} from "./support/cash-opening";

test("写真確認中のスキャン結果を閉じた時点で読取を取り消す",async({page})=>{
  test.setTimeout(90000);
  await skipOptionalCashOpening(page);
  await page.addInitScript(()=>{
    navigator.mediaDevices.getUserMedia=async()=>{
      const c=document.createElement("canvas");c.width=480;c.height=360;
      const ctx=c.getContext("2d")!;ctx.fillStyle="white";ctx.fillRect(0,0,480,360);
      const stream=c.captureStream(15);
      const timer=setInterval(()=>{if(stream.active)ctx.fillRect(0,0,480,360);else clearInterval(timer);},60);
      return stream;
    };
    const start=OscillatorNode.prototype.start;
    OscillatorNode.prototype.start=function(this:OscillatorNode,when?:number){
      const notes=JSON.parse(document.body.dataset.scanNotes??"[]");
      notes.push(this.frequency.value);document.body.dataset.scanNotes=JSON.stringify(notes);
      start.call(this,when);
    };
    // Run the original QR decoder and hold only its first successful photo
    // response. Live camera uses a transfer list; a photo does not.
    const OriginalWorker=window.Worker;
    window.Worker=new Proxy(OriginalWorker,{
      construct(target,args){
        const worker=Reflect.construct(target,args) as Worker;
        if(String(args[0])!=="/reader.js")return worker;
        let onmessage:((event:MessageEvent)=>void)|null=null, photo=false;
        const post=worker.postMessage.bind(worker);
        worker.postMessage=((...args:Parameters<Worker["postMessage"]>)=>{
          photo=args.length===1;
          Reflect.apply(post,worker,args);
        }) as Worker["postMessage"];
        Object.defineProperty(worker,"onmessage",{get:()=>onmessage,set:fn=>{onmessage=fn;}});
        worker.addEventListener("message",(event)=>{
          if(!photo||document.body.dataset.holdPhoto!=="yes"||!event.data.single){
            onmessage?.(event);return;
          }
          delete document.body.dataset.holdPhoto;
          document.body.dataset.heldPhotoCode=event.data.single;
          const observer=new MutationObserver(()=>{
            if(!document.querySelector(".scanSheet[data-sheet-closing]"))return;
            observer.disconnect();
            document.body.dataset.photoReleasedDuringDismiss="yes";
            onmessage?.(event);
          });
          observer.observe(document.body,{subtree:true,attributes:true,attributeFilter:["data-sheet-closing"]});
        });
        return worker;
      }
    });
  });
  await page.goto("/");
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  await button("商品").click();
  await button("商品を登録").click();
  await page.getByLabel("商品名",{exact:true}).fill("確認中の写真商品");
  await page.getByLabel("価格（円）").fill("100");
  const src=(await page.getByAltText("商品QR").getAttribute("src"))!;
  await button("保存する").click();
  await button("レジ").click();
  await button("QR・バーコードをスキャン").click();
  const camera=page.locator(".scanner[data-full=true]");
  const result=camera.getByRole("dialog",{name:"スキャン結果"});
  const notes=()=>page.evaluate(()=>JSON.parse(document.body.dataset.scanNotes??"[]"));
  const photo=camera.locator("input[type=file]");
  const file={name:"registered.png",mimeType:"image/png",buffer:Buffer.from(src.split(",")[1],"base64")};
  await expect(camera.locator("video")).toHaveAttribute("data-camera-ready","");
  await page.evaluate(()=>{document.body.dataset.holdPhoto="yes";});
  await photo.setInputFiles(file);
  await expect(result.getByText("写真を確認中…")).toBeVisible();
  await expect.poll(()=>page.evaluate(()=>document.body.dataset.heldPhotoCode)).toMatch(/^P/);
  expect(await notes()).toEqual([]);
  await result.getByRole("button",{name:"閉じる",exact:true}).click();
  await expect.poll(()=>page.evaluate(()=>document.body.dataset.photoReleasedDuringDismiss)).toEqual("yes");
  await expect(result).toHaveCount(0);
  await expect(camera).toBeVisible();
  await expect(camera.locator("video")).toHaveAttribute("data-camera-ready","");
  expect(await notes()).toEqual([]);
  await expect(button("カートを見る")).toHaveCount(0);

  await photo.setInputFiles(file);
  await expect(result).toContainText("確認中の写真商品");
  await expect.poll(notes).toEqual([2800]);
  await result.getByRole("button",{name:"カートに入れる",exact:true}).click();
  await expect(button("カートを見る")).toBeVisible();
  await button("カートを見る").click();
  await expect(camera).toHaveCount(0);
  await expect(page.getByRole("region",{name:"カート"})).toContainText("確認中の写真商品");
});
