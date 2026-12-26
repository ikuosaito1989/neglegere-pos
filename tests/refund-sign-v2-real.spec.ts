import { test, expect } from "@playwright/test";

/** Test-only: execute the exact candidate POS at its real origin via a local
 * build, and load only the already-published, read-only Neglegere signer.
 * No real API/account/receipt is used, or written. */
test.use({serviceWorkers:"block",deviceScaleFactor:3});
const posOrigin="https://pos.neglegere.com";
const editorOrigin="https://neglegere.com";
for(const variant of [{width:375,height:667,rotate:false,fallback:false,rejectFirst:false},{width:375,height:667,rotate:false,fallback:true,rejectFirst:false},{width:390,height:844,rotate:true,fallback:true,rejectFirst:true}]){
  test(`actual separate-origin receipt signer ${variant.width}px rotate=${variant.rotate} fallback=${variant.fallback} retry=${variant.rejectFirst}`,async({page,context,baseURL})=>{
    test.setTimeout(90000);
    await page.setViewportSize({width:variant.width,height:variant.height});
    const externalWrites:string[]=[];
    // Block all uncontrolled network by default; never call the live POS API.
    await context.route("**/*",async route=>{
      const request=route.request(),url=new URL(request.url());
      if(url.origin===editorOrigin && ["GET","HEAD"].includes(request.method()) && !url.pathname.startsWith("/api/")){
        await route.continue();return;
      }
      if(url.origin===editorOrigin && !["GET","HEAD","OPTIONS"].includes(request.method()) && request.frame().url().startsWith(editorOrigin)) externalWrites.push(url.pathname);
      await route.abort();
    });
    // Same exact parent origin as production, but every document/asset is the
    // candidate local build. No real pos.neglegere.com request is made.
    await context.route(posOrigin+"/**",async route=>{
      const request=route.request(),url=new URL(request.url());
      if(!["GET","HEAD"].includes(request.method())){await route.abort();return;}
      const response=await route.fetch({url:baseURL+url.pathname+url.search});
      await route.fulfill({response});
    });
    await page.goto(posOrigin+"/");
    const btn=(name:string)=>page.getByRole("button",{name,exact:true});
    await btn("商品").click();await btn("商品を登録").click();
    await page.getByLabel("商品名",{exact:true}).fill("Synthetic real signer");await page.getByLabel("価格（円）").fill("100");await page.getByLabel("在庫数").fill("2");
    await btn("保存する").click();await btn("レジ").click();await btn("商品一覧から追加").click();
    await page.getByRole("button",{name:/Synthetic real signer/}).click();await btn("会計へ進む").click();await btn("丁度").click();await btn("会計を完了").click();await expect(page.getByText(/会計完了/)).toBeVisible();
    await btn("売上").click();await page.locator("summary").filter({hasText:"¥100"}).click();await btn("商品を返品").click();await btn("Synthetic real signerの返品数量を増やす").click();await btn("返品内容を確認").click();
    // Exercise the iPhone failure path without touching arbitrary browser data.
    // The child is in a different origin, so this only applies to parent decode.
    await page.evaluate(({fallback,rejectFirst})=>{
      Blob.prototype.arrayBuffer=()=>Promise.reject(new Error("iOS cross-origin Blob transfer unreadable"));
      const create=URL.createObjectURL.bind(URL);
      URL.createObjectURL=value=>{if(value instanceof Blob && value.type==="image/png")throw Error("iOS synthetic Blob URL failure");return create(value);};
      Image.prototype.decode=()=>Promise.reject(new DOMException("Loading error","EncodingError"));
      if(fallback){
        let pending=true;
        const descriptor=Object.getOwnPropertyDescriptor(HTMLImageElement.prototype,"src")!;
        Object.defineProperty(HTMLImageElement.prototype,"src",{...descriptor,set(this:HTMLImageElement,value:string){
          if(pending&&value.startsWith("data:image/png;base64,")){
            pending=false;setTimeout(()=>this.dispatchEvent(new Event("error")),0);return;
          }
          descriptor.set!.call(this,value);
        }});
        const nativeBitmap=window.createImageBitmap;
        let firstBitmap=true;
        window.createImageBitmap=(function(...args:unknown[]){if(firstBitmap){firstBitmap=false;return Promise.reject(new Error("iOS local bitmap decode failed"));}return Reflect.apply(nativeBitmap,window,args);}) as typeof createImageBitmap;
      }
      if(rejectFirst){
        const nativeDeflate=DecompressionStream;let first=true;
        window.DecompressionStream=(function(format:CompressionFormat){if(first){first=false;throw Error("first decoder failure");}return new nativeDeflate(format);}) as unknown as typeof DecompressionStream;
      }
    },{fallback:variant.fallback,rejectFirst:variant.rejectFirst});
    await btn("受領サインを追加").click();
    const dialog=page.getByRole("dialog",{name:"受領サイン",exact:true}), iframe=dialog.locator("iframe"), child=page.frameLocator('iframe[title="Neglegere 署名エディター"]');
    await expect(child.getByRole("heading",{name:"返品受領サイン"})).toBeVisible({timeout:25000});
    await expect(dialog.locator(".background-editor-heading")).toHaveCount(0);
    await expect(dialog).toHaveAttribute("data-signature-transport","base64-v2");
    expect((await iframe.boundingBox())!.height).toBeGreaterThanOrEqual(variant.height-2);
    await child.getByRole("button",{name:"全画面で書く"}).click();
    const canvas=child.getByLabel("署名を書くキャンバス");
    await expect(child.getByRole("button",{name:"署名画面を閉じる"})).toBeVisible();
    const done=child.getByRole("button",{name:"完了",exact:true});
    await expect(done).toBeVisible();
    async function stroke(){
      const box=await canvas.boundingBox();expect(box).toBeTruthy();
      const {x,y,width,height}=box!;
      await page.mouse.move(x+width*.23,y+height*.27);await page.mouse.down();
      await page.mouse.move(x+width*.5,y+height*.4,{steps:7});await page.mouse.move(x+width*.66,y+height*.7,{steps:7});await page.mouse.up();
    }
    await stroke();await expect(child.getByRole("button",{name:"元に戻す",exact:true})).toBeEnabled();
    if(variant.rotate){
      await page.setViewportSize({width:variant.height,height:variant.width});
      await expect(done).toBeVisible();
      await expect(child.getByRole("button",{name:"元に戻す",exact:true})).toBeEnabled();
      await stroke();
    }
    await done.click();
    const confirm=child.getByRole("button",{name:"サインを確定",exact:true});
    await expect(confirm).toBeEnabled();await confirm.click();
    if(variant.rejectFirst){
      await expect(child.getByText("署名画像を確認できませんでした（S05）。もう一度お試しください。",{exact:true})).toBeVisible({timeout:15000});
      await expect(confirm).toBeEnabled();
      await expect(dialog).toBeVisible();
      // The same actual child retains the drawn preview; no redraw needed.
      await confirm.click();
    }
    await expect(dialog).toHaveCount(0,{timeout:15000});
    const img=page.getByAltText("受領サインの確認画像");
    await expect(img).toBeVisible();
    await expect.poll(()=>img.evaluate(el=>(el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    const result=await img.evaluate(el=>{const e=el as HTMLImageElement;return {src:e.src,width:e.naturalWidth,height:e.naturalHeight}});
    expect(result.src.startsWith("data:image/png;base64,")).toBeTruthy();expect(result.width).toBeGreaterThan(0);expect(result.width).toBeLessThanOrEqual(1024);expect(result.height).toBeGreaterThan(0);expect(result.height).toBeLessThanOrEqual(512);
    await expect(page.getByText("返金 ¥100")).toHaveCount(0);
    await btn("¥100の返品を確定").click();await expect(btn("署名済み・受領サインを見る")).toBeVisible();
    await btn("署名済み・受領サインを見る").click();
    await expect(page.getByAltText("記録された受領サイン")).toBeVisible();
    expect(await page.getByAltText("記録された受領サイン").getAttribute("src")).toBe(result.src);
    expect(externalWrites).toEqual([]);
  });
}
