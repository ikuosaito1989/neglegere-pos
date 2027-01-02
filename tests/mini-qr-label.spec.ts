import {test,expect,type Page} from "@playwright/test";
import {PDFDocument,PDFName,PDFRawStream} from "pdf-lib";
import {prepareZXingModule,readBarcodes} from "zxing-wasm/reader";
import {readFile,writeFile} from "node:fs/promises";

const rows=[
  {id:"P0000000000000001",productNumber:12,name:"手作りクッキー",price:500,taxRate:8},
  {id:"P0000000000000002",productNumber:87,name:"長い商品名テスト🎁🌸お祝いの日に贈る手作りの素敵なお菓子セット".repeat(2),price:10000,taxRate:10},
];
type Ink={kind:"text"|"qr"|"stroke";text?:string;y:number;x:number;bottom?:number;right?:number;top?:number;modules?:number;modulePixels?:number};
const decode=async (data:Uint8Array)=> (await readBarcodes(data,{formats:["QRCode"],maxNumberOfSymbols:16,tryHarder:true,tryDownscale:false})).map(hit=>hit.text).sort();
const bytes=(value:string)=>Buffer.from(value.split(",")[1],"base64");
const trace=async(page:Page)=>page.evaluate(()=>(window as unknown as {miniQrTrace:Ink[]}).miniQrTrace);
const clear=async(page:Page)=>page.evaluate(()=>{(window as unknown as {miniQrTrace:Ink[]}).miniQrTrace.length=0;});

test("正方形QRミニラベルはサイズ・複数枚・全ID・余白を保持しPDF/JPEG/縮小PNGで読み取れる",async({page},info)=>{
  test.setTimeout(120000);
  await page.setViewportSize({width:320,height:700});
  await prepareZXingModule({overrides:{wasmBinary:new Uint8Array(await readFile("node_modules/zxing-wasm/dist/reader/zxing_reader.wasm")).buffer},fireImmediately:true});
  await page.addInitScript(()=>{
    const ink:Ink[]=[];Object.assign(window,{miniQrTrace:ink});
    const isOutput=(c:CanvasRenderingContext2D)=>[1068,1524,2520].includes(c.canvas.width);
    const origText=CanvasRenderingContext2D.prototype.fillText,origImage=CanvasRenderingContext2D.prototype.drawImage,origStroke=CanvasRenderingContext2D.prototype.strokeRect;
    CanvasRenderingContext2D.prototype.fillText=function(value,x,y,maxWidth){
      if(isOutput(this)){const t=this.getTransform(),m=this.measureText(value);ink.push({kind:"text",text:value,x:t.a*x+t.e,y:t.d*y+t.f,top:t.d*(y-m.actualBoundingBoxAscent)+t.f,bottom:t.d*(y+m.actualBoundingBoxDescent)+t.f});}
      return maxWidth===undefined?origText.call(this,value,x,y):origText.call(this,value,x,y,maxWidth);
    };
    CanvasRenderingContext2D.prototype.drawImage=function(this:CanvasRenderingContext2D,...args:[CanvasImageSource,...number[]]){
      const [source,x,y,w,h]=args;
      if(isOutput(this)&&source instanceof HTMLCanvasElement&&args.length===5&&w===h&&source.width===source.height){
        const t=this.getTransform(),modules=source.width/12;ink.push({kind:"qr",x:t.a*x+t.e,y:t.d*y+t.f,bottom:t.d*(y+h)+t.f,right:t.a*(x+w)+t.e,modules,modulePixels:w*t.a/modules});
      }
      Reflect.apply(origImage,this,args);
    } as typeof CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.strokeRect=function(x,y,w,h){
      if(isOutput(this))ink.push({kind:"stroke",x,y});
      origStroke.call(this,x,y,w,h);
    };
  });
  const b=(name:string)=>page.getByRole("button",{name,exact:true});
  await page.goto("/");await b("商品").click();
  await page.evaluate(rows=>new Promise<void>((resolve,reject)=>{
    const req=indexedDB.open("neglegere-pos");req.onerror=()=>reject(req.error);req.onsuccess=()=>{
      const db=req.result,tx=db.transaction("products","readwrite");
      for(const [i,p] of rows.entries())tx.objectStore("products").add({...p,stock:10,category:"食品",createdAt:i+1,updatedAt:i+1});
      tx.oncomplete=()=>{db.close();resolve();};tx.onabort=()=>reject(tx.error);
    };
  }),rows);
  await page.reload();await b("バーコード").click();
  const kind=page.getByRole("combobox",{name:"種類",exact:true}),size=page.getByLabel("ラベルサイズ");
  // Ordinary value label settings must survive a round trip into the new kind.
  await size.selectOption("大");await page.getByRole("radio",{name:"スーパー風",exact:true}).check();
  await page.getByLabel("商品名",{exact:true}).uncheck();await page.getByLabel("価格",{exact:true}).uncheck();
  await kind.selectOption("QRミニラベル");await expect(size).toHaveValue("中");
  await expect(size.locator("option:checked")).toHaveText("中（30×30mm）");
  await expect(page.getByLabel("価格",{exact:true})).toHaveCount(0);
  await expect(page.getByLabel("商品名",{exact:true})).toHaveCount(0);
  const sample=page.getByRole("img",{name:"QRミニラベルのサンプル"});
  await expect(sample).toBeVisible();await expect.poll(()=>sample.evaluate(el=>(el as HTMLCanvasElement).getContext("2d")!.getImageData(180,114,1,1).data[3])).toBe(255);
  const samplePng=bytes(await sample.evaluate(el=>(el as HTMLCanvasElement).toDataURL("image/png")));
  expect(await decode(samplePng)).toEqual(["P1234567890ABCDEF"]);await writeFile(info.outputPath("sample.png"),samplePng);
  // Screenshot the actual 320px setting screen and ensure no page overflow.
  await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:info.outputPath("mobile-settings.png"),fullPage:true});
  await b("印刷する商品を選ぶ").click();await b("表示対象をすべて選択（2件）").click();
  await page.getByLabel(rows[0].name+"の枚数",{exact:true}).fill("2");await b("決定").click();
  await expect(page.locator(".print-picker-entry").getByText("2商品を選択中・3枚",{exact:true})).toBeVisible();
  // Minimum square label on A4, paper print dimensions and QR position.
  await size.selectOption("小");await expect(size.locator("option:checked")).toHaveText("小（20×20mm）");
  await clear(page);await b("プレビューを作成（3点）").click();
  const preview=page.locator("#sheets img");await expect(preview).toBeVisible();
  await preview.evaluate(el=>(el as HTMLImageElement).decode());
  const marks=await trace(page),codes=marks.filter(x=>x.kind==="qr");
  expect(codes).toHaveLength(3);expect(marks.filter(x=>x.kind==="stroke")).toEqual([]);
  for(let i=0;i<3;i++){
    const [name,qr,no,id]=marks.slice(i*4,i*4+4);
    expect([name.kind,qr.kind,no.kind,id.kind]).toEqual(["text","qr","text","text"]);
    expect(name.bottom).toBeLessThan(qr.y+1);expect(no.top).toBeGreaterThan(qr.bottom!-1);
    expect(no.y).toBeLessThan(id.y);expect(id.y).toBeLessThan(60+240);
    expect(qr.modulePixels).toBeCloseTo(Math.round(qr.modulePixels!),6);
    expect(no.text).toMatch(/^No\.(012|087)$/);expect(id.text).toMatch(/^P000000000000000[12]$/);
    if(id.text===rows[1].id)expect(name.text).toMatch(/…$/);else expect(name.text).toBe(rows[0].name);
  }
  // Scan a cropped PNG from the actual JPEG page and a 50%-scaled 20mm label.
  // The entire four-module quiet zone must be white in the full-size raster.
  const tiles=await preview.evaluate(async(el)=>{
    const img=el as HTMLImageElement;const result:{png:string;small:string;emptyCorners:boolean;monochrome:boolean}[]=[];
    await img.decode();
    for(let n=0;n<3;n++){
      const c=document.createElement("canvas");c.width=c.height=240;const cx=c.getContext("2d")!;
      cx.drawImage(img,60+n*240,60,240,240,0,0,240,240);
      const pixels=cx.getImageData(0,0,240,240).data;let monochrome=true;
      for(let i=0;i<pixels.length;i+=4)if(Math.max(pixels[i],pixels[i+1],pixels[i+2])-Math.min(pixels[i],pixels[i+1],pixels[i+2])>2){monochrome=false;break;}
      const corners=[[0,0],[237,0],[0,237],[237,237]].every(([x,y])=>Array.from(cx.getImageData(x,y,3,3).data).every((v,i)=>i%4===3||v>248));
      const small=document.createElement("canvas");small.width=small.height=120;small.getContext("2d")!.drawImage(c,0,0,120,120);
      result.push({png:c.toDataURL("image/png"),small:small.toDataURL("image/png"),emptyCorners:corners,monochrome});
    }return result;
  });
  for(let i=0;i<tiles.length;i++){
    const id=marks[i*4+3].text!;
    expect(tiles[i].emptyCorners).toBe(true); expect(tiles[i].monochrome).toBe(true);
    expect(await decode(bytes(tiles[i].png))).toEqual([id]);
    expect(await decode(bytes(tiles[i].small))).toEqual([id]);
    await writeFile(info.outputPath("20mm-"+i+".png"),bytes(tiles[i].png));
  }
  // Preview controls still magnify the real image (not paper dimensions).
  await page.getByRole("button",{name:"拡大",exact:true}).click();
  await page.screenshot({path:info.outputPath("mobile-preview.png"),fullPage:true});
  const pdfDownload=page.waitForEvent("download");await b("PDFを保存").click();
  const pdfBytes=await readFile(await (await pdfDownload).path());const pdf=await PDFDocument.load(pdfBytes);
  expect(pdf.getPageCount()).toBe(1);expect(pdf.getPage(0).getWidth()).toBeCloseTo(210*72/25.4,3);
  expect(pdf.getPage(0).getHeight()).toBeCloseTo(297*72/25.4,3);
  const images=pdf.context.enumerateIndirectObjects().map(([,o])=>o).filter((o):o is PDFRawStream=>o instanceof PDFRawStream&&o.dict.get(PDFName.of("Subtype"))===PDFName.of("Image"));
  expect(images).toHaveLength(1);const hits=await decode(images[0].getContents());
  expect(hits).toEqual([rows[0].id,rows[0].id,rows[1].id].sort());
  await writeFile(info.outputPath("mini-a4.pdf"),pdfBytes);
  await b("戻る").click();await size.selectOption("カスタム");await page.getByLabel(/一辺（mm）/).fill("25.5");
  await page.getByLabel("用紙").selectOption("L");await b("プレビューを作成（3点）").click();await expect(preview).toBeVisible();
  const jpegDownload=page.waitForEvent("download");await b("JPEGを保存（1）").click();
  const jpeg=await readFile(await (await jpegDownload).path());expect(await decode(jpeg)).toEqual([rows[0].id,rows[0].id,rows[1].id].sort());await writeFile(info.outputPath("mini-l.jpg"),jpeg);
  await b("戻る").click();await kind.selectOption("シール");
  await expect(size).toHaveValue("大");await expect(page.getByRole("radio",{name:"スーパー風",exact:true})).toBeChecked();
  await expect(page.getByLabel("商品名",{exact:true})).not.toBeChecked();await expect(page.getByLabel("価格",{exact:true})).not.toBeChecked();
  await kind.selectOption("QRミニラベル");await expect(size).toHaveValue("カスタム");await expect(page.getByLabel(/一辺（mm）/)).toHaveValue("25.5");
});
