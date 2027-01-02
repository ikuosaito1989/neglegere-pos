import { test, expect } from "@playwright/test";
import { PDFDocument, PDFName, PDFRawStream } from "pdf-lib";
import { prepareZXingModule, readBarcodes } from "zxing-wasm/reader";
import { readFile, writeFile } from "node:fs/promises";

const products = [
  { id: "P0000000000000001", productNumber: 1, name: "ミニトート", price: 900, taxRate: 10 },
  { id: "P0000000000000002", productNumber: 32, name: "ウェットティッシュ", price: 500, taxRate: 8 },
  { id: "P0000000000000003", productNumber: 100005, name: "コカ・コーラ ゼロシュガー 1.5L", price: 99999999, taxRate: 0 },
];
const designs = ["シンプル", "スーパー風", "セレクトショップ風", "ナチュラル"];

test("全値札の連番印字、税込の整列、実PDFのQR読取", async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  await prepareZXingModule({
    overrides: { wasmBinary: new Uint8Array(await readFile("node_modules/zxing-wasm/dist/reader/zxing_reader.wasm")).buffer },
    fireImmediately: true,
  });
  await page.addInitScript(() => {
    const original = CanvasRenderingContext2D.prototype.fillText;
    const imageMimes:string[]=[];Object.assign(window,{labelPrintImageMimes:imageMimes});
    const createURL=URL.createObjectURL;URL.createObjectURL=function(value){if(value instanceof Blob&&/^image\/(webp|jpeg)$/.test(value.type))imageMimes.push(value.type);return createURL.call(URL,value);};
    const printed: Array<{ text: string; y: number; baseline: string; font: string; ascent: number; descent: number }> = [];
    const qrInk: Array<{ top: number; bottom: number }> = [];
    Object.assign(window, { labelPrintText: printed, labelQrInk: qrInk });
    const originalImage = CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.drawImage = function (this: CanvasRenderingContext2D, ...args: [CanvasImageSource, ...number[]]) {
      const [source, x, y, w, h] = args;
      if (this.canvas.width === 2520 && this.canvas.height === 3564 && source instanceof HTMLCanvasElement &&
          args.length === 5 && w === h && source.width === source.height) {
        const t = this.getTransform();
        const quiet = h * 48 / source.height;
        qrInk.push({ top: t.b*x + t.d*(y+quiet)+t.f, bottom: t.b*x + t.d*(y+h-quiet)+t.f });
      }
      Reflect.apply(originalImage, this, args);
    } as typeof CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.fillText = function(text, x, y, maxWidth?) {
      if (this.canvas.width === 2520 && this.canvas.height === 3564) {
        const t = this.getTransform();
        const metrics = this.measureText(text);
        printed.push({ text, y: t.b * x + t.d * y + t.f, baseline: this.textBaseline, font: this.font, ascent: metrics.actualBoundingBoxAscent * t.d, descent: metrics.actualBoundingBoxDescent * t.d });
      }
      return maxWidth === undefined ? original.call(this, text, x, y) : original.call(this, text, x, y, maxWidth);
    };
  });
  await page.goto("/");
  const b = (name: string) => page.getByRole("button", { name, exact: true });
  await b("商品").click();
  await page.evaluate(rows => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open("neglegere-pos");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction(["products", "productImages"], "readwrite");
      tx.oncomplete = () => { open.result.close(); resolve(); };
      tx.onabort = () => reject(tx.error);
      rows.forEach((p, index) => tx.objectStore("products").add({
        ...p, stock: 1, category: "雑貨", createdAt: index + 1, updatedAt: index + 1,
      }));
      // Exercise the photo layout as well as text-only cards, without using
      // any real product or store image.
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 128;
      const ctx = canvas.getContext("2d")!;
      ctx.fillStyle = "#ebe6d9"; ctx.fillRect(0, 0, 128, 128);
      ctx.fillStyle = "#607d8b"; ctx.fillRect(25, 32, 78, 70);
      tx.objectStore("productImages").add({ id: rows[1].id, src: canvas.toDataURL("image/jpeg"), createdAt: 1, updatedAt: 1 });
      tx.objectStore("productImages").add({ id: rows[0].id, src: canvas.toDataURL("image/webp",.75), createdAt: 1, updatedAt: 1 });
    };
  }), products);
  await page.reload();
  await b("バーコード").click();
  await b("印刷する商品を選ぶ").click();
  await b("表示対象をすべて選択（3件）").click();
  await b("決定").click();

  async function verify(name: string, checkPrice = true) {
    await page.evaluate(() => { const trace = window as unknown as {labelPrintText:unknown[];labelQrInk:unknown[]}; trace.labelPrintText.length = trace.labelQrInk.length = 0; });
    await page.getByRole("button", { name: /プレビューを作成/ }).click();
    const preview = page.locator("#sheets img");
    await expect(preview).toBeVisible({timeout:20_000});
    await preview.evaluate(async (el: HTMLImageElement) => { await el.decode(); });
    const printed = await page.evaluate(() => (window as unknown as {
      labelPrintText: Array<{ text: string; y: number; baseline: string; font: string; ascent: number; descent: number }>
    }).labelPrintText);
    expect(printed.filter(x => x.text.startsWith("No.")).map(x => x.text).sort()).toEqual(["No.001", "No.032", "No.100005"]);
    expect(printed.filter(x => products.some(p => p.id === x.text)).map(x => x.text).sort()).toEqual(products.map(p => p.id).sort());
    const serials = printed.filter(x => x.text.startsWith("No."));
    expect(serials.every(x => !/\bbold\b|\b[6-9]00\b/i.test(x.font))).toBe(true);
    if (name.startsWith("シール-") && checkPrice) {
      const ranges = await page.evaluate(() => (window as unknown as { labelQrInk: Array<{top:number;bottom:number}> }).labelQrInk);
      expect(ranges).toHaveLength(3);
      for (const [i, serial] of serials.entries()) {
        expect(Math.abs(serial.y - serial.ascent - ranges[i].top)).toBeLessThan(2);
        const start = printed.indexOf(serial);
        const end = printed.findIndex((entry,index) => index > start && products.some(p => p.id===entry.text));
        const block = printed.slice(start, end < 0 ? undefined : end);
        expect(block.filter(row => row.y + row.descent > ranges[i].bottom + 2), `${name}: QR下端をはみ出す文字`).toEqual([]);
      }
    }
    if (checkPrice) {
      for (const p of products) {
        const serial = serials.find(x => x.text === "No." + String(p.productNumber).padStart(3, "0"));
        const title = printed.find(x => x.text && p.name.startsWith(x.text));
        expect(serial).toBeDefined();
        expect(title).toBeDefined();
        expect(serial!.y).toBeLessThan(title!.y);
      }
      const tax = printed.filter(x => x.text === "税込");
      const amounts = printed.filter(x => ["¥900", "¥500"].includes(x.text));
      expect(tax).toHaveLength(2);
      expect(amounts).toHaveLength(2);
      expect(tax.every(t => t.baseline === "alphabetic" && amounts.some(a => a.y === t.y && a.baseline === t.baseline))).toBe(true);
      expect(printed.some(x => x.text.endsWith("¥819"))).toBe(true);
      expect(printed.some(x => x.text.endsWith("¥463"))).toBe(true);
    }
    // Recheck the PDF render rather than relying only on the preview canvas.
    await page.evaluate(() => { const trace = window as unknown as {labelPrintText:unknown[];labelQrInk:unknown[]}; trace.labelPrintText.length = trace.labelQrInk.length = 0; });
    const download = page.waitForEvent("download");
    await b("PDFを保存").click();
    const data = await readFile(await (await download).path());
    const pdfText = await page.evaluate(() => (window as unknown as {
      labelPrintText: Array<{ text: string; y: number; font: string }>
    }).labelPrintText);
    const pdfSerials = pdfText.filter(x => x.text.startsWith("No."));
    expect(pdfSerials.map(x => x.text).sort()).toEqual(["No.001", "No.032", "No.100005"]);
    expect(pdfSerials.every(x => !/\bbold\b|\b[6-9]00\b/i.test(x.font))).toBe(true);
    if (checkPrice) for (const p of products) {
      const serial = pdfSerials.find(x => x.text === "No." + String(p.productNumber).padStart(3, "0"));
      const title = pdfText.find(x => x.text && p.name.startsWith(x.text));
      expect(serial).toBeDefined();
      expect(title).toBeDefined();
      expect(serial!.y).toBeLessThan(title!.y);
    }
    expect(pdfText.filter(x => products.some(p => p.id === x.text)).map(x => x.text).sort()).toEqual(products.map(p => p.id).sort());
    await writeFile(testInfo.outputPath(name + ".pdf"), data);
    const pdf = await PDFDocument.load(data);
    expect(pdf.getPageCount()).toBe(1);
    const images = pdf.context.enumerateIndirectObjects().map(([, o]) => o).filter(
      (o): o is PDFRawStream => o instanceof PDFRawStream && o.dict.get(PDFName.of("Subtype")) === PDFName.of("Image"),
    );
    expect(images).toHaveLength(1);
    const hits = await readBarcodes(images[0].getContents(), { formats: ["QRCode"], maxNumberOfSymbols: 12, tryHarder: true, tryDownscale: false });
    expect(hits.map(hit => hit.text).sort()).toEqual(products.map(p => p.id).sort());
    await b("戻る").click();
  }

  for (const kind of ["シール", "タグ"]) {
    await page.getByRole("combobox", {name:"種類",exact:true}).selectOption(kind);
    await page.getByLabel("ラベルサイズ").selectOption("小");
    for (let index = 0; index < designs.length; index++) {
      await page.getByLabel("ラベルサイズ").selectOption((kind === "シール" && index === 0) || (kind === "タグ" && index === 3) ? "中" : "小");
      await page.getByRole("radio", { name: designs[index] }).check();
      await verify(kind + "-" + index);
    }
  }
  await page.getByLabel("商品名", { exact: true }).uncheck();
  await page.getByLabel("価格", { exact: true }).uncheck();
  await verify("タグ-QRのみ", false);
  await page.getByRole("combobox", {name:"種類",exact:true}).selectOption("シール");
  await verify("シール-QRのみ", false);
  await page.getByLabel("商品名", { exact: true }).check();
  await page.getByLabel("価格", { exact: true }).check();
  await page.getByLabel("用紙").selectOption("2L");
  await page.getByRole("button", { name: /プレビューを作成/ }).click();
  await expect(page.locator("#sheets img")).toBeVisible({timeout:20_000});
  const jpegDownload = page.waitForEvent("download");
  await b("JPEGを保存（1）").click();
  const jpeg = await readFile(await (await jpegDownload).path());
  await writeFile(testInfo.outputPath("シール-2L.jpg"),jpeg);
  const qrHits = await readBarcodes(jpeg, {formats:["QRCode"], maxNumberOfSymbols:12, tryHarder:true, tryDownscale:false});
  expect(qrHits.map(hit => hit.text).sort()).toEqual(products.map(p=>p.id).sort());
  await b("戻る").click();
  for(const kind of ["メニュー", "商品一覧"]) {
    await page.getByRole("combobox", {name:"種類",exact:true}).selectOption(kind);
    await page.evaluate(()=>{(window as unknown as {labelPrintImageMimes:string[]}).labelPrintImageMimes.length=0;});
    await verify(kind);
    const mimes=await page.evaluate(()=>(window as unknown as {labelPrintImageMimes:string[]}).labelPrintImageMimes);
    expect(mimes).toContain("image/webp");expect(mimes).toContain("image/jpeg");
  }
});
