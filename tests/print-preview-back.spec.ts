import {test,expect,type Page} from "@playwright/test";
import {skipOptionalCashOpening} from "./support/cash-opening";
const b=(p:Page,n:string)=>p.getByRole("button",{name:n,exact:true});
for(const mode of [{width:320,height:568,installed:false},{width:375,height:667,installed:true}]){
 test("印刷プレビューは等倍で戻り、拡大中は移動を優先 "+mode.width,async({page,browserName})=>{
  test.skip(browserName!=="chromium","実CDPタッチの検証");
  await skipOptionalCashOpening(page);
  await page.setViewportSize({width:mode.width,height:mode.height});
  if(mode.installed)await page.addInitScript(()=>Object.defineProperty(navigator,"standalone",{value:true}));
  await page.goto("/");
  await b(page,"商品").click();await b(page,"商品を登録").click();
  await page.getByLabel("商品名",{exact:true}).fill("合成ラベル商品");await page.getByLabel("価格（円）").fill("100");await b(page,"保存する").click();
  await b(page,"バーコード").click();await b(page,"印刷する商品を選ぶ").click();
  await page.getByLabel("合成ラベル商品の枚数").fill("1");await b(page,"決定").click();
  await page.getByRole("button",{name:/プレビューを作成/}).click();
  const heading=page.getByRole("heading",{name:"印刷プレビュー"}),paper=page.getByRole("region",{name:"用紙プレビュー"});
  const zoom=page.getByRole("group",{name:"プレビューの拡大・縮小"});
  const image=paper.locator("img");
  await expect(heading).toBeVisible();await expect(image).toBeVisible();await expect.poll(()=>image.evaluate(el=>(el as HTMLImageElement).complete&&(el as HTMLImageElement).naturalWidth>0)).toBe(true);
  await expect(page.locator('button[data-back="screen"][aria-label="戻る"]:visible')).toBeEnabled();
  await expect(zoom.getByLabel("表示倍率")).toHaveText("100%");
  const client=await page.context().newCDPSession(page);
  const drag=async(dx:number,ms:number)=>{
   await paper.scrollIntoViewIfNeeded();
   const point=await paper.evaluate(el=>{const r=el.getBoundingClientRect();for(let y=Math.max(92,r.top+16);y<Math.min(innerHeight-100,r.bottom-10);y+=12){const x=r.left+r.width*.29;if(el.contains(document.elementFromPoint(x,y)))return {x,y};}throw Error("用紙に触れる箇所がありません");});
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
  await drag(42,75);await client.detach();
  await expect(heading).toHaveCount(0);await expect(page.getByRole("heading",{name:"印刷設定"})).toBeVisible();
  await expect(b(page,"印刷する商品を選ぶ")).toBeVisible();
 });
}
