import {test,expect,type Page} from "@playwright/test";
import {skipOptionalCashOpening} from "./support/cash-opening";
const b=(p:Page,n:string)=>p.getByRole("button",{name:n,exact:true});
for(const mode of [{width:320,height:568,installed:false},{width:375,height:667,installed:true}]){
 test("印刷プレビューは等倍で戻り、拡大中は移動を優先 "+mode.width,async({page,browserName})=>{
  test.skip(browserName!=="chromium","実CDPタッチの検証");test.setTimeout(90000);
  await skipOptionalCashOpening(page);
  await page.setViewportSize({width:mode.width,height:mode.height});
  if(mode.installed)await page.addInitScript(()=>Object.defineProperty(navigator,"standalone",{value:true}));
  await page.goto("/");
  await b(page,"商品").click();await b(page,"商品を登録").click();
  await page.getByLabel("商品名",{exact:true}).fill("合成ラベル商品");await page.getByLabel("価格（円）").fill("100");await b(page,"保存する").click();
  await b(page,"バーコード").click();await b(page,"印刷する商品を選ぶ").click();
  await page.getByLabel("合成ラベル商品の枚数").fill(mode.installed?"28":"1");await b(page,"決定").click();
  await page.getByRole("button",{name:/プレビューを作成/}).click();
  const heading=page.getByRole("heading",{name:"印刷プレビュー"}),paper=page.getByRole("region",{name:"用紙プレビュー"});
  const zoom=page.getByRole("group",{name:"プレビューの拡大・縮小"});
  const image=paper.locator("img");
  await expect(heading).toBeVisible();await expect(image).toBeVisible();await expect.poll(()=>image.evaluate(el=>(el as HTMLImageElement).complete&&(el as HTMLImageElement).naturalWidth>0)).toBe(true);
  // The actual preview image is rendered but its native image interaction
  // cannot steal a swipe or pinch from the paper stage on WKWebView.
  await expect(image).toHaveCSS("pointer-events","none");
  await expect(page.locator('button[data-back="screen"][aria-label="戻る"]:visible')).toBeEnabled();
  await expect(zoom.getByLabel("表示倍率")).toHaveText("100%");
  const client=await page.context().newCDPSession(page);
  const drag=async(dx:number,ms:number)=>{
   await paper.scrollIntoViewIfNeeded();
   const point=await paper.evaluate(el=>{const r=el.getBoundingClientRect();for(let y=Math.max(92,r.top+16);y<Math.min(innerHeight-100,r.bottom-10);y+=12){const x=r.left+r.width*.29;if(document.elementFromPoint(x,y)===el)return {x,y};}throw Error("用紙に触れる箇所がありません");});
   const base=Date.now()/1000-ms/1000-.2;
   for(const [type,part] of [["touchStart",0],["touchMove",.3],["touchMove",1],["touchEnd",1]] as const){
    await client.send("Input.dispatchTouchEvent",{type,timestamp:base+ms*part/1000,touchPoints:type==="touchEnd"?[]:[{x:point.x+dx*part,y:point.y,id:0}]});
   }
  };
  await zoom.getByRole("button",{name:"拡大",exact:true}).click();await expect(paper).toHaveAttribute("data-zoomed","");
  const before=await image.evaluate(el=>el.style.transform);await drag(80,75);
  await expect(heading).toHaveCount(1);await expect(paper).toHaveAttribute("data-zoomed","");
  await expect.poll(()=>image.evaluate(el=>el.style.transform)).not.toBe(before);
  await zoom.getByRole("button",{name:"元に戻す"}).click();await expect(paper).not.toHaveAttribute("data-zoomed",/.*/);
  await drag(Math.floor(mode.width*.30),550);await expect(heading).toHaveCount(1);
  if(mode.installed){
   // While a new genuine page image is decoding, Back remains blocked;
   // the loading surface cannot discard the selection or old valid page.
   const old=await image.getAttribute("src");
   await page.evaluate(old=>{
    const w=window as unknown as {releasePrintBackDecode?:()=>void};const decode=HTMLImageElement.prototype.decode;
    HTMLImageElement.prototype.decode=async function(){
      await decode.call(this);
      if(!this.isConnected&&this.src.startsWith("blob:")&&this.src!==old&&!w.releasePrintBackDecode)
        await new Promise<void>(resolve=>{w.releasePrintBackDecode=resolve;});
    };
   },old);
   await b(page,"次へ").click();
   await expect.poll(()=>page.evaluate(()=>Boolean((window as unknown as {releasePrintBackDecode?:()=>void}).releasePrintBackDecode)),{timeout:30000}).toBe(true);
   const overlay=page.locator(".loading-overlay[data-loading]");await expect(overlay).toBeVisible();
   const at=await overlay.evaluate(el=>{const r=el.getBoundingClientRect();return{x:r.left+r.width*.26,y:r.top+r.height*.45};});
   await client.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[at]});
   await client.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{x:at.x+mode.width*.42,y:at.y}]});
   await client.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
   await expect(heading).toHaveCount(1);await expect(image).toHaveAttribute("src",old!);
   await page.evaluate(()=>(window as unknown as {releasePrintBackDecode:()=>void}).releasePrintBackDecode());
   await expect(image).toHaveAttribute("alt","プレビュー 2");
   await expect.poll(()=>image.evaluate((el:HTMLImageElement)=>el.complete&&el.naturalWidth>0)).toBe(true);
  }
  await drag(42,75);await client.detach();
  await expect(heading).toHaveCount(0);await expect(page.getByRole("heading",{name:"印刷設定"})).toBeVisible();
  await expect(b(page,"印刷する商品を選ぶ")).toBeVisible();
  await expect(page.locator(".print-picker-entry")).toContainText(mode.installed?"1商品を選択中・28枚":"1商品を選択中・1枚");
 });
}
