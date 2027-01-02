import {selectRegisterPickerProduct} from "./support/register-picker";
import {test,expect,type Page} from "@playwright/test";
import {skipOptionalCashOpening} from "./support/cash-opening";
test.beforeEach(async({page,context})=>{await skipOptionalCashOpening(page);context.on("page",p=>void skipOptionalCashOpening(p));});
import {PDFDocument} from "pdf-lib";
import {readFile} from "node:fs/promises";

test.use({viewport:{width:375,height:667},deviceScaleFactor:2,isMobile:true,hasTouch:true,serviceWorkers:"block"});
const b=(page:Page,name:string)=>page.getByRole("button",{name,exact:true});
const overlay=(page:Page)=>page.locator(".loading-overlay[data-loading]:visible");
async function delayPng(page:Page){
  await page.evaluate(()=>{
    const w=window as unknown as {releasePdf?:()=>void};
    const original=HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob=function(callback,type,quality){
      HTMLCanvasElement.prototype.toBlob=original;
      original.call(this,blob=>{w.releasePdf=()=>callback(blob);},type,quality);
    };
  });
}
async function releasePng(page:Page){
  await expect.poll(()=>page.evaluate(()=>typeof (window as unknown as {releasePdf?:()=>void}).releasePdf)).toBe("function");
  await page.evaluate(()=>(window as unknown as {releasePdf:()=>void}).releasePdf());
}

test("短いCSV確認は表示なし、長い処理は先にロックし300ms後に表示、帳票・領収書PDFと共有を分離",async({page})=>{
  test.setTimeout(180000);
  await page.addInitScript(()=>{Object.defineProperty(navigator,"standalone",{value:true,configurable:true});Object.defineProperty(navigator,"share",{value:undefined,writable:true,configurable:true});});
  await page.route("**/*",route=>{const url=new URL(route.request().url());return url.hostname==="localhost"||url.hostname==="127.0.0.1"?route.continue():route.abort()});
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.goto("/");
  await expect(b(page,"商品一覧から追加")).toBeEnabled({timeout:20000});
  await b(page,"商品").click();await b(page,"商品を登録").click();
  await page.getByLabel("商品名").fill("合成確認商品");await page.getByLabel("価格（円）").fill("100");await b(page,"保存する").click();
  await expect(b(page,"商品を登録")).toBeVisible();
  await page.getByText("商品の一括登録・保存（CSV）",{exact:true}).filter({visible:true}).click();
  await page.evaluate(()=>{
    const w=window as unknown as {loadingEvents:string[];recording:boolean};w.loadingEvents=[];w.recording=true;
    const observer=new MutationObserver(()=>{if(w.recording)for(const node of document.querySelectorAll<HTMLElement>(".loading-overlay[data-loading]")){const text=node.textContent??"";if(!w.loadingEvents.includes(text))w.loadingEvents.push(text);}});
    observer.observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:["data-loading"]});
  });
  const file={name:"合成.csv",mimeType:"text/csv",buffer:Buffer.from("商品名,価格\n合成未登録,100")};
  // Keep the short operation at a deterministic 299ms of monotonic app
  // time. Real File/CSV/IDB work still runs; a busy CI host must not
  // accidentally turn this boundary case into a legitimately long operation.
  await page.evaluate(()=>{
    const w=window as unknown as {releaseShortCsv?:()=>void;restoreShortClock?:()=>void};
    const descriptor=Object.getOwnPropertyDescriptor(performance,"now"),base=performance.now();
    let elapsed=0;
    Object.defineProperty(performance,"now",{value:()=>base+elapsed,configurable:true});
    const read=File.prototype.text;
    File.prototype.text=function(){const file=this;File.prototype.text=read;return new Promise<string>((resolve,reject)=>{
      w.releaseShortCsv=()=>{elapsed=299;read.call(file).then(resolve,reject);};
    });};
    w.restoreShortClock=()=>{if(descriptor)Object.defineProperty(performance,"now",descriptor);else Reflect.deleteProperty(performance,"now");};
  });
  await page.getByLabel("CSV取込").setInputFiles(file);
  await expect.poll(()=>page.evaluate(()=>typeof (window as unknown as {releaseShortCsv?:()=>void}).releaseShortCsv)).toBe("function");
  await expect(page.locator("body > main")).toHaveAttribute("inert","");
  await expect(overlay(page)).toHaveCount(0);
  await page.evaluate(()=>(window as unknown as {releaseShortCsv:()=>void}).releaseShortCsv());
  const confirm=page.getByRole("dialog",{name:"確認"});
  await expect(confirm).toBeVisible({timeout:20000});
  await expect(overlay(page)).toHaveCount(0);
  expect(await page.evaluate(()=>(window as unknown as {loadingEvents:string[]}).loadingEvents)).toEqual([]);
  await page.evaluate(()=>(window as unknown as {restoreShortClock:()=>void}).restoreShortClock());
  await confirm.getByRole("button",{name:"キャンセル",exact:true}).click();
  await page.evaluate(()=>{
    const original=File.prototype.text;
    File.prototype.text=function(){const file=this;return new Promise<string>((resolve,reject)=>{(window as unknown as {releaseCsv:()=>void}).releaseCsv=()=>{File.prototype.text=original;original.call(file).then(resolve,reject);};});};
  });
  await page.getByLabel("CSV取込").setInputFiles(file);
  await expect(page.locator("body > main")).toHaveAttribute("inert","");
  await expect(overlay(page)).toContainText("商品CSVを確認中…",{timeout:20000});
  await expect(overlay(page).getByRole("button",{name:"中止",exact:true})).toHaveCount(0);
  await page.evaluate(()=>(window as unknown as {releaseCsv:()=>void}).releaseCsv());
  await expect(confirm).toBeVisible();await expect(overlay(page)).toHaveCount(0);
  await confirm.getByRole("button",{name:"キャンセル",exact:true}).click();
  await expect(page.locator("body > main")).not.toHaveAttribute("inert","");
  const csv=page.waitForEvent("download");await b(page,"商品CSVを保存").click();
  const csvFile=await csv;const data=await readFile(await csvFile.path(),"utf8");expect(data).toContain("合成確認商品");expect(data).not.toContain("合成未登録");
  await b(page,"レジ").click();await b(page,"商品一覧から追加").click();await selectRegisterPickerProduct(page,"合成確認商品");await b(page,"会計へ進む").click();await b(page,"丁度").click();await b(page,"会計を完了").click();
  await expect(page.getByText(/会計完了/)).toBeVisible();await b(page,"売上").click();
  await delayPng(page);const report=page.waitForEvent("download");await b(page,"PDFを保存").click();
  await expect(overlay(page)).toContainText("帳票を作成中…",{timeout:20000});
  await expect(page.locator("body > main")).toHaveAttribute("inert","");
  await releasePng(page);const reportFile=await report;const reportDoc=await PDFDocument.load(await readFile(await reportFile.path()));expect(reportDoc.getPageCount()).toBe(1);expect(reportDoc.getPage(0).getWidth()).toBeCloseTo(595.28);
  await expect(overlay(page)).toHaveCount(0);
  const sales=page.getByText("売上履歴",{exact:true}).locator("..");await sales.locator("details > summary").first().click();await b(page,"領収書を発行・再発行").first().click();
  const receipt=page.getByRole("dialog",{name:"領収書の発行"});await expect(receipt).toBeVisible();
  await receipt.getByLabel("発行者名",{exact:true}).fill("合成店舗");await receipt.getByRole("button",{name:"プレビューへ"}).click();
  await delayPng(page);await receipt.getByRole("button",{name:"発行してPDFを作成"}).click();
  await expect(receipt.locator(".loading-overlay[data-loading]")).toContainText("領収書PDFを作成中…",{timeout:20000});
  await expect(receipt.locator(".receipt-issuance-content")).toHaveAttribute("inert","");
  await page.waitForTimeout(2200);await expect(receipt.locator(".loading-overlay[data-loading]").getByRole("button",{name:"中止",exact:true})).toHaveCount(0);
  await releasePng(page);await expect(receipt.getByRole("button",{name:"PDF保存・共有"})).toBeVisible({timeout:20000});
  await expect(overlay(page)).toHaveCount(0);
  // Native share may remain open arbitrarily long: it is not processing.
  await page.evaluate(()=>{
    Object.defineProperty(navigator,"canShare",{value:()=>true,configurable:true});
    Object.defineProperty(navigator,"share",{value:()=>new Promise<void>(resolve=>{(window as unknown as {releaseShare:()=>void}).releaseShare=resolve;}),configurable:true});
  });
  await receipt.getByRole("button",{name:"PDF保存・共有"}).click();
  await expect.poll(()=>page.evaluate(()=>typeof (window as unknown as {releaseShare?:()=>void}).releaseShare)).toBe("function");
  await page.waitForTimeout(450);await expect(overlay(page)).toHaveCount(0);
  await page.evaluate(()=>{(window as unknown as {releaseShare:()=>void}).releaseShare();Object.defineProperty(navigator,"share",{value:undefined,configurable:true});});
  const receiptOut=page.waitForEvent("download");await receipt.getByRole("button",{name:"PDF保存・共有"}).click();
  const receiptFile=await receiptOut;const receiptDoc=await PDFDocument.load(await readFile(await receiptFile.path()));expect(receiptDoc.getPageCount()).toBe(1);expect(receiptDoc.getPage(0).getHeight()).toBeCloseTo(841.89);
  await receipt.getByRole("button",{name:"閉じる",exact:true}).click();
});

test("外部招待リンクでも照合中の操作ロックと遅延overlayが有効",async({page})=>{
  test.setTimeout(90000);
  await page.route("**/*",route=>{const url=new URL(route.request().url());return url.hostname==="localhost"||url.hostname==="127.0.0.1"?route.continue():route.abort()});
  let release:()=>void=()=>{};const gate=new Promise<void>(resolve=>{release=resolve;});
  let calls=0;
  const headers={"access-control-allow-origin":"*","access-control-allow-headers":"authorization, content-type","access-control-allow-methods":"POST, OPTIONS"};
  await page.route("https://neglegere.com/api/pos",async route=>{
    if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers});
    const body=route.request().postDataJSON();expect(body.action).toBe("preview");expect(body.payload).toEqual({code:"MOCKA234"});calls++;
    await gate;await route.fulfill({headers,json:{stores:[{id:crypto.randomUUID(),name:"合成招待店舗",role:"staff"}],expires:Date.now()+1800000}});
  });
  try{
    await page.goto("/#invite=MOCKA234");
    await expect(overlay(page)).toContainText("招待内容を確認中…",{timeout:20000});
    await expect(page.locator("body > main")).toHaveAttribute("inert","");
    expect(calls).toBe(1);
  }finally{release();}
  await expect(page.getByText(/合成招待店舗 ・ スタッフ/)).toBeVisible({timeout:20000});
  await expect(overlay(page)).toHaveCount(0);
  await expect(page.locator("body > main")).not.toHaveAttribute("inert","");
});
