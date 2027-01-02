import {selectRegisterPickerProduct} from "./support/register-picker";
import {test,expect,type Page} from "@playwright/test";
import {skipOptionalCashOpening} from "./support/cash-opening";

test.beforeEach(async({page})=>{await skipOptionalCashOpening(page);});
type Frame={kind:string;amount?:string};
async function sample(page:Page,mode:"checkout"|"refund"){
  await page.evaluate(mode=>{
    const w=window as unknown as {stopFlashFrames?:()=>void;flashFrames:Frame[]};
    w.stopFlashFrames?.();w.flashFrames=[];
    let active=true;
    const frame=():Frame=>{
      const visible=(selector:string)=>{
        const node=document.querySelector<HTMLElement>(selector);
        return node&&node.getClientRects().length>0?node:undefined;
      };
      if(mode==="checkout"){
        if(visible(".checkout-receipt-done"))return {kind:"success"};
        if(Array.from(document.querySelectorAll("h2")).some(node=>node.textContent==="会計結果の確認が必要です"))return {kind:"unknown"};
        const payment=visible(".payment-screen");
        return payment?{kind:"payment",amount:payment.querySelector(".payment-amount-line strong")?.textContent??payment.querySelector(".payment-amount-line")?.textContent??""}:{kind:"other"};
      }
      if(document.body.textContent?.includes("同じ内容で再試行してください"))return {kind:"unknown"};
      if(visible(".sale-return"))return {kind:"confirmation"};
      if(document.body.textContent?.includes("返金 ¥500"))return {kind:"success"};
      return {kind:"other"};
    };
    const record=()=>{const next=frame();const previous=w.flashFrames.at(-1);if(JSON.stringify(previous)!==JSON.stringify(next))w.flashFrames.push(next);};
    const observe=new MutationObserver(record);observe.observe(document.body,{subtree:true,childList:true,characterData:true,attributes:true});
    const loop=()=>{if(!active)return;record();requestAnimationFrame(loop);};
    w.stopFlashFrames=()=>{active=false;observe.disconnect();record();};loop();
  },mode);
}
async function frames(page:Page){
  return page.evaluate(()=>{const w=window as unknown as {stopFlashFrames:()=>void;flashFrames:Frame[]};w.stopFlashFrames();return w.flashFrames;});
}

test("会計と全数返品の保存中・直後に未確定や空の画面を挟まない",async({page})=>{
  // This checks two complete mutations, receipt preview, and real frame sampling.
  test.setTimeout(90000);
  const b=(name:string)=>page.getByRole("button",{name,exact:true});
  await page.goto("/");
  await b("商品").click();await b("商品を登録").click();
  await page.getByLabel("商品名",{exact:true}).fill("表示確認商品");
  await page.getByLabel("価格（円）").fill("500");
  await page.getByLabel("在庫数").fill("4");
  await b("保存する").click();
  await b("レジ").click();await b("商品一覧から追加").click();
  await selectRegisterPickerProduct(page,"表示確認商品");
  await b("会計へ進む").click();await b("丁度").click();
  await expect(b("会計を完了")).toBeEnabled();
  // Native dialog opening is itself a paint boundary in WebKit: the content
  // must have been committed before showModal, rather than being added later.
  await page.evaluate(()=>{
    const original=HTMLDialogElement.prototype.showModal;
    HTMLDialogElement.prototype.showModal=function(){
      if(this.classList.contains("receipt-editor")&&!this.querySelector("h2"))
        this.dataset.emptyAtOpen="yes";
      return original.call(this);
    };
  });
  await b("領収書（見本・発行）").click();
  const receipt=page.getByRole("dialog",{name:"領収書",exact:true});
  await expect(receipt).toBeVisible();
  await expect(receipt).not.toHaveAttribute("data-empty-at-open","yes");
  await receipt.getByRole("button",{name:"閉じる",exact:true}).click();
  await sample(page,"checkout");
  await b("会計を完了").click();
  await expect(page.getByRole("heading",{name:"会計完了",exact:true})).toBeVisible();
  const checkout=await frames(page);
  expect(checkout).toContainEqual({kind:"success"});
  expect(checkout.every(frame=>frame.kind==="success"||(frame.kind==="payment"&&frame.amount?.includes("500"))),JSON.stringify(checkout)).toBe(true);
  await b("売上").click();await page.locator("summary").filter({hasText:"¥500"}).click();
  await b("商品を返品").click();await b("表示確認商品の返品数量を増やす").click();await b("返品内容を確認").click();
  await sample(page,"refund");
  await b("¥500の返品を確定").click();
  await expect(page.getByText("返金 ¥500")).toBeVisible();
  await expect(page.getByText("返品の確認",{exact:true})).toHaveCount(0);
  const refund=await frames(page);
  expect(refund).toContainEqual({kind:"success"});
  expect(refund.every(frame=>frame.kind==="confirmation"||frame.kind==="success"),JSON.stringify(refund)).toBe(true);
});

test("印刷プレビューは次のページの画像が準備されるまで旧ページを維持する",async({page})=>{
  test.setTimeout(90000);
  const b=(name:string)=>page.getByRole("button",{name,exact:true});
  await page.goto("/");
  await b("商品").click();await b("商品を登録").click();
  await page.getByLabel("商品名",{exact:true}).fill("印刷確認商品");
  await page.getByLabel("価格（円）").fill("500");
  await b("保存する").click();await b("バーコード").click();
  await b("印刷する商品を選ぶ").click();await page.getByLabel("印刷確認商品の枚数").fill("100");
  await b("決定").click();await page.getByRole("button",{name:/プレビューを作成/}).click();
  await expect(page.getByAltText("プレビュー 1")).toBeVisible();
  await expect.poll(()=>page.getByAltText("プレビュー 1").evaluate((node:HTMLImageElement)=>node.naturalWidth)).toBeGreaterThan(0);
  const first=page.getByAltText("プレビュー 1"),oldSrc=await first.getAttribute("src");
  await expect(page.locator("#preview").getByText("1 / 4 ページ",{exact:true})).toBeVisible();
  await page.evaluate(oldSrc=>{
    const w=window as unknown as {releaseNewPreview?:()=>void;nextDecoded?:{src:string;width:number}};
    const decode=HTMLImageElement.prototype.decode;
    HTMLImageElement.prototype.decode=async function(){
      // Hold preparation of a distinct new preview, not an unrelated image
      // or a re-decode of the still visible retained page.
      if(this.src.startsWith("blob:")&&this.src!==oldSrc&&!this.isConnected&&!w.releaseNewPreview){
        await decode.call(this);
        w.nextDecoded={src:this.src,width:this.naturalWidth};
        await new Promise<void>(resolve=>{w.releaseNewPreview=resolve;});
        return;
      }
      return decode.call(this);
    };
  },oldSrc);
  await page.locator("#preview").getByRole("button",{name:"次へ",exact:true}).click();
  await expect.poll(()=>page.evaluate(()=>Boolean((window as unknown as {releaseNewPreview?:()=>void}).releaseNewPreview)),{timeout:30000}).toBe(true);
  const decoded=await page.evaluate(()=>(window as unknown as {nextDecoded:{src:string;width:number}}).nextDecoded);
  expect(decoded.src).not.toBe(oldSrc);expect(decoded.width).toBeGreaterThan(0);
  await expect(first).toBeVisible();
  await expect(first).toHaveAttribute("src",oldSrc!);
  expect(await first.evaluate((node:HTMLImageElement)=>node.naturalWidth)).toBeGreaterThan(0);
  await expect(page.locator("#preview").getByText("1 / 4 ページ",{exact:true})).toBeVisible();
  await expect(page.getByAltText("プレビュー 2")).toHaveCount(0);
  await page.evaluate(()=>(window as unknown as {releaseNewPreview:()=>void}).releaseNewPreview());
  await expect(page.locator("#preview").getByText("2 / 4 ページ",{exact:true})).toBeVisible();
  await expect(page.getByAltText("プレビュー 2")).toBeVisible();
  await expect.poll(()=>page.getByAltText("プレビュー 2").evaluate((node:HTMLImageElement)=>node.naturalWidth)).toBeGreaterThan(0);
});
