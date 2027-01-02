import {createLocalShopThroughSettings} from "./support/create-local-shop";
import {selectRegisterPickerProduct} from "./support/register-picker";
import release from "../version.json";
import QR from "qrcode";
import { writeBarcode } from "zxing-wasm/writer";
import { test, expect, type Page, type Locator } from "@playwright/test";
import {skipOptionalCashOpening} from "./support/cash-opening";
test.beforeEach(async({page,context})=>{await skipOptionalCashOpening(page);context.on("page",p=>void skipOptionalCashOpening(p));});
import { PDFDocument } from "pdf-lib";
import { readFile } from "node:fs/promises";
import { deflateSync } from "node:zlib";
import Papa from "papaparse";

// Mobile search uses a dedicated focus view; product and register filters
// live in the approved sheet. Read or change the real controls in their sheet.
async function finishSearch(page:Page|Locator){
  const done=page.getByRole("button",{name:"完了",exact:true});
  if(await done.isVisible())await done.click();
}
async function productFilterSheet(page:Page){
  await page.getByRole("button",{name:"絞り込み・並び替え",exact:true}).click();
  const sheet=page.getByRole("dialog",{name:"絞り込み・並び替え"});
  await expect(sheet).toBeVisible();
  return sheet;
}
async function productFilter(page:Page,values:{category?:string|{label:string};sort?:string}){
  const sheet=await productFilterSheet(page);
  if(values.category!==undefined)await sheet.getByLabel("カテゴリーで絞り込む").selectOption(values.category);
  if(values.sort!==undefined)await sheet.getByLabel("並べ替え").selectOption(values.sort);
  await sheet.getByRole("button",{name:/件の商品を表示/}).click();
  await expect(sheet).toBeHidden();
}
async function assertProductFilters(page:Page,values:{category?:string;sort?:string}){
  const sheet=await productFilterSheet(page);
  if(values.category!==undefined)await expect(sheet.getByLabel("カテゴリーで絞り込む")).toHaveValue(values.category);
  if(values.sort!==undefined)await expect(sheet.getByLabel("並べ替え")).toHaveValue(values.sort);
  await sheet.getByRole("button",{name:"絞り込みを閉じる"}).click();
}
const productSortLabels=["更新日（新）","更新日（旧）","登録日（新）","登録日（旧）","名前順","名前逆順","安い順","高い順","在庫数（少ない順）","在庫数（多い順）"];
test("レジのスキャン枠にQRとバーコードを横並びに表示する", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "レジ", exact: true }).click();
  await page.locator("main").evaluate(async (main) => {
    await Promise.all(main.getAnimations().map((animation) => animation.finished));
  });
  const scan = page.getByRole("button", { name: "QR・バーコードをスキャン", exact: true });
  const illustration = scan.locator(".scanIllustration");
  const qr = illustration.locator(".lucide-qr-code");
  const barcode = illustration.locator(".lucide-barcode");
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(qr).toBeVisible();
    await expect(barcode).toBeVisible();
    const [frame, left, right] = await Promise.all([illustration.boundingBox(), qr.boundingBox(), barcode.boundingBox()]);
    expect(frame).not.toBeNull();
    expect(left).not.toBeNull();
    expect(right).not.toBeNull();
    if (!frame || !left || !right) throw new Error("scan illustration bounds missing");
    expect(left.x + left.width).toBeLessThan(right.x);
    expect(Math.abs(left.y - right.y)).toBeLessThan(1);
    expect(Math.abs(left.width - right.width)).toBeLessThan(1);
    expect(left.x).toBeGreaterThan(frame.x);
    expect(right.x + right.width).toBeLessThan(frame.x + frame.width);
    expect(Math.abs((left.x + right.x + right.width) / 2 - (frame.x + frame.width / 2))).toBeLessThan(1);
  }
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.locator(".scanner:not(.active)")).toHaveCSS("background-color", "rgb(57, 48, 38)");
  await expect(qr).toBeVisible();
  await expect(barcode).toBeVisible();
});
test("モバイルで登録、印刷、オフライン会計、取消", async ({
  page,
  context,
}) => {
  test.setTimeout(90000); // several offline PDF/CSV generations plus native filter sheets
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  page.on("pageerror", (e) => console.log(e.message));
  await page.goto("/");
  await expect(page.locator("header").getByRole("button")).toHaveCount(0);
  await page.evaluate(() =>
    navigator.serviceWorker.ready.then(() => undefined),
  );
  await page.screenshot({ path: "/tmp/pos.png" });
  await context.setOffline(true);
  await page.reload();
  await button("商品").click();
  await button("商品を登録").click();
  await page.getByLabel("商品名").fill("いちご");
  await expect(page.getByLabel("税込価格の税率")).toHaveValue("10");
  await page.getByLabel("価格（円）").fill("350");
  await page.getByLabel("商品写真", { exact: true }).setInputFiles({
    name: "product.png",
    mimeType: "image/png",
    buffer: await QR.toBuffer("product photo test"),
  });
  await expect(page.getByAltText("商品画像プレビュー")).toBeVisible();
  await button("保存する").click();
  await expect(page.getByText("在庫 1")).toBeVisible();
  await expect(page.getByText("¥350 税込")).toBeVisible();
  await page.getByRole("button", { name: /いちご/ }).click();
  await expect(page.getByAltText("商品画像プレビュー")).toBeVisible();
  await button("戻る").click();
  await button("バーコード").click();
  await expect(page.getByLabel("ラベルサイズ")).toHaveValue("中");
  await expect(page.getByLabel("余白（mm）").locator("option")).toHaveCount(3);
  await button("印刷する商品を選ぶ").click();
  await page.getByRole("searchbox", { name: "商品検索" }).fill("該当なし");
  await expect(page.getByLabel("いちごの枚数")).toHaveCount(0);
  await page.getByRole("searchbox", { name: "商品検索" }).fill("いちご");
  await finishSearch(page);
  await page.getByLabel("カテゴリーで絞り込む").selectOption("category:");
  await expect(page.getByLabel("いちごの枚数")).toBeVisible();
  await button("表示対象をすべて選択（1件）").click();
  await expect(page.getByLabel("いちごの枚数")).toHaveValue("1");
  await button("表示対象をすべて解除（1件）").click();
  await expect(page.getByLabel("いちごの枚数")).toHaveValue("");
  await button("表示対象をすべて選択（1件）").click();
  await button("決定").click();
  await page.getByText(/プレビューを作成/).click();
  await expect(page.getByRole("heading", { name: "印刷プレビュー" })).toBeInViewport();
  await expect(page.getByRole("heading", { name: "印刷設定" })).toHaveCount(0);
  const file = page.waitForEvent("download");
  await button("PDFを保存").click();
  const doc = await PDFDocument.load(await readFile(await (await file).path()));
  expect(doc.getPageCount()).toBe(1);
  await button("レジ").click();
  await page.setViewportSize({ width: 360, height: 740 });
  const scanCard = button("QR・バーコードをスキャン");
  const scanIllustration = scanCard.locator(".scanIllustration");
  await expect(scanIllustration).toBeVisible();
  await page.locator("main").evaluate(async (main) => {
    await Promise.all(
      main.getAnimations().map((animation) => animation.finished),
    );
  });
  const sizeBefore = await scanCard.boundingBox();
  await button("商品一覧から追加").click();
  await button("戻る").click();
  await button("商品一覧から追加").click();
  await productFilter(page,{category:"category:"});
  await page.getByRole("searchbox", { name: "商品検索" }).fill("いちご");
  await page.getByText("いちご", { exact: true }).filter({visible:true}).click();
  await expect(scanIllustration).toBeVisible();
  const sizeAfter = await scanCard.boundingBox();
  expect(sizeAfter?.width).toBe(sizeBefore?.width);
  expect(sizeAfter?.height).toBe(sizeBefore?.height);
  const discount = page.getByLabel("値引き（円）");
  await page.getByLabel("合計金額（円）").fill("300");
  await expect(discount).toHaveValue("50");
  await page.setViewportSize({ width: 390, height: 844 });
  await button("会計へ進む").click();
  await button("戻る").click();
  await expect(discount).toHaveValue("50");
  await button("会計へ進む").click();
  await expect(page.getByLabel("お預かり")).not.toBeFocused();
  await page.getByLabel("お預かり").fill("500");
  await expect(page.getByText("¥200")).toBeVisible();
  await button("領収書（見本・発行）").click();
  await button("今までの手書き用の見本を見る").click();
  const receipt = page.getByRole("dialog", { name: "領収書の見本" });
  await expect(receipt).toContainText("¥300－");
  await expect(receipt).toContainText("10％対象（税込）");
  await expect(receipt).toContainText("¥27");
  await expect(receipt).toContainText("店舗1");
  await button("閉じる").click();
  await expect(page.getByLabel("お預かり")).toHaveValue("500");
  await button("設定").click();
  await button("破棄して戻る").click();
  await expect(page.locator("main footer")).toContainText(
    `バージョン ${release.version}`,
  );
  await button("決済方法").click();
  await page.getByLabel("QRコード画像").setInputFiles({
    name: "paypay.png",
    mimeType: "image/png",
    buffer: await QR.toBuffer("payment example"),
  });
  await expect(
    page.getByRole("img", { name: "PayPayの決済QRコード" }),
  ).toBeVisible();
  await button("決済方法を保存").click();
  await expect(page.getByText("決済方法を保存しました")).toBeVisible();
  await button("レジ").click();
  await button("会計へ進む").click();
  await page.getByLabel("支払い方法").selectOption("PayPay");
  await expect(page.getByAltText("PayPayの決済QRコード")).toBeHidden();
  await expect(page.getByText(/決済QRはお客さま向け画面に表示/)).toBeVisible();
  await button("お客さま向けに反転").click();
  const customerView = page.getByRole("dialog", {
    name: "お客さま向け会計表示",
  });
  await expect(customerView).toBeVisible();
  await expect(customerView.getByRole("heading")).toHaveCount(0);
  await expect(customerView.getByText("¥300")).toBeVisible();
  await expect(customerView.getByAltText("PayPayの決済QRコード")).toBeVisible();
  await expect(customerView.locator(".customer-view-content")).toHaveCSS(
    "rotate",
    "180deg",
  );
  await page.getByRole("dialog").getByRole("button", { name: "戻る" }).click();
  await expect(customerView).toBeHidden();

  await button("会計を完了").click();
  await expect(page.getByText(/会計完了/)).toBeVisible();
  await button("商品").click();
  await expect(page.getByText("在庫なし",{exact:true})).toBeVisible();
  await button("売上").click();
  await page.getByLabel("集計期間").selectOption("任意期間");
  await expect(page.getByLabel("開始日")).toHaveValue(/\d{4}-\d{2}-\d{2}/);
  await page.getByLabel("集計期間").selectOption("月次");
  for (const report of ["売上報告書", "商品別売上表", "売上明細表"]) {
    await page.getByLabel("帳票",{exact:true}).selectOption(report);
    const csvFile = page.waitForEvent("download");
    await button("CSVを保存").click();
    const csvBytes = await readFile(await (await csvFile).path());
    expect([...csvBytes.subarray(0, 3)]).toEqual([239, 187, 191]);
    expect(csvBytes.toString("utf8")).toContain("300");
    const pdfFile = page.waitForEvent("download");
    await button("PDFを保存").click();
    const reportPdf = await PDFDocument.load(
      await readFile(await (await pdfFile).path()),
    );
    expect(reportPdf.getPageCount()).toBe(1);
    const [shortSide, longSide] = Object.values(
      reportPdf.getPage(0).getSize(),
    ).sort((a, b) => a - b);
    expect(shortSide).toBeCloseTo(595.28);
    expect(longSide).toBeCloseTo(841.89);
  }
  await page.locator("summary").filter({ hasText: "¥300" }).click();
  await button("会計取消").click();
  await page.getByRole("dialog", { name: "確認" }).getByRole("button", { name: "続ける" }).click();
  await button("商品").click();
  await expect(page.getByText("在庫 1")).toBeVisible();
  expect(await page.evaluate(() => document.body.scrollWidth)).toBe(390);
});
test("offline WASM decodes QR on worker", async ({ page, context }) => {
  await page.goto("/");
  await page.evaluate(() =>
    navigator.serviceWorker.ready.then(() => undefined),
  );
  await context.setOffline(true);
  await page.reload();
  await page.getByRole("button", { name: "商品", exact: true }).click();
  await page.getByText("商品を登録", { exact: true }).click();
  const qr = page.getByAltText("商品QR");
  const code = await qr.evaluate(async (el) => {
    const img = el as HTMLImageElement;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const ctx = c.getContext("2d")!;
    ctx.drawImage(img, 0, 0);
    return new Promise<string>((resolve, reject) => {
      const worker = new Worker("/reader.js");
      worker.onmessage = (e) => resolve(e.data.code);
      worker.onerror = reject;
      worker.postMessage(ctx.getImageData(0, 0, c.width, c.height));
    });
  });
  expect(code).toMatch(/^P[A-F0-9]{16}$/);
  await expect(page.getByText(code)).toBeVisible();
});
test("レジの青い大小枠・固定4:3範囲・QRとバーコードへの追従・再待機", async ({ page }) => {
  const { image } = await writeBarcode("4902102072618", { format: "EAN13", scale: 5, addQuietZones: true });
  if (!image) throw Error("missing barcode fixture");
  const bar = "data:image/png;base64," + Buffer.from(await image.arrayBuffer()).toString("base64");
  await page.addInitScript(({ qr, bar }) => {
    // Test stationary crop inside CSS fullscreen, independent of native
    // fullscreen viewport transition which is covered separately.
    Object.defineProperty(HTMLElement.prototype, "requestFullscreen", { value: undefined });
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (...args: unknown[]) {
      if (args[0] instanceof ImageData && document.querySelector(".scanner.active")) {
        document.body.dataset.scanCrop = args[0].width + "x" + args[0].height;
        document.body.dataset.scanCropCount = String(Number(document.body.dataset.scanCropCount ?? 0) + 1);
      }
      Reflect.apply(post, this, args);
    };
    const getUserMedia = async () => {
      const images = await Promise.all([qr, bar].map(async src => {
        const img = new Image(); img.src = src; await img.decode(); return img;
      }));
      const canvas = document.createElement("canvas"); canvas.width = 960; canvas.height = 720;
      const ctx = canvas.getContext("2d")!;
      const draw = () => {
        ctx.fillStyle = "white"; ctx.fillRect(0, 0, 960, 720);
        if (document.body.dataset.frameCode === "qr") ctx.drawImage(images[0], 420, 228, 120, 120);
        if (document.body.dataset.frameCode === "bar") ctx.drawImage(images[1], 360, 246, 240, 84);
      };
      draw(); setInterval(draw, 60);
      return canvas.captureStream(15);
    };
    Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia }, configurable: true });
  }, { qr: await QR.toDataURL("P0000000000000000"), bar });
  await page.goto("/");
  await page.getByRole("button", { name: "レジ", exact: true }).click();
  await page.getByRole("button", { name: "QR・バーコードをスキャン", exact: true }).click();
  const panel = page.locator(".scanner[data-full=true]");
  const guide = panel.locator(".target");
  const waiting = guide.locator(".searchFrame.checkoutSearchFrame");
  const frame = guide.locator(".checkoutAim");
  await expect(waiting).toBeVisible();
  await expect(frame).toHaveCount(0);
  await expect(panel.locator("video")).toHaveAttribute("data-camera-ready", "");
  const fixed = await guide.boundingBox();
  if (!fixed) throw Error("missing guide bounds");
  expect(fixed.width / fixed.height).toBeCloseTo(4 / 3, 2);
  const relative = () => guide.evaluate(el => {
    const b = el.getBoundingClientRect();
    const p = el.closest(".scanner")!.getBoundingClientRect();
    return { x: b.x - p.x, y: b.y - p.y, width: b.width, height: b.height };
  });
  const fixedRelative = await relative();
  const crop = () => page.locator("body").getAttribute("data-scan-crop");
  const waitForDecode = async () => {
    const frameCount = Number(await page.locator("body").getAttribute("data-scan-crop-count") ?? 0);
    await expect.poll(async () => Number(await page.locator("body").getAttribute("data-scan-crop-count"))).toBeGreaterThan(frameCount);
  };
  await expect(waiting).toHaveCSS("border-top-color", "rgb(50, 138, 255)");
  const waitingMotion=()=>waiting.evaluate(el=>el.getAnimations().some(animation=>{
    const effect=animation.effect as KeyframeEffect,timing=effect.getTiming(),keys=effect.getKeyframes();
    return timing.duration===1000&&timing.iterations===Infinity&&timing.direction==="alternate"&&
      keys.some(frame=>frame.transform==="scale(0.556)")&&keys.some(frame=>frame.transform==="scale(1)");
  }));
  await expect.poll(waitingMotion).toBe(true);
  const seek = (ms: number) => waiting.evaluate(async (el, ms) => {
    const animation = el.getAnimations()[0];
    animation.pause();
    await animation.ready;
    animation.currentTime = ms;
    return el.getBoundingClientRect().width;
  }, ms);
  const small = await seek(0);
  await waitForDecode();
  const cropAtSmall = await crop();
  expect(cropAtSmall).toMatch(/^\d+x\d+$/);
  const large = await seek(1000);
  await waitForDecode();
  expect(await crop()).toBe(cropAtSmall);
  expect(Math.abs(small / fixed.width - 0.556)).toBeLessThan(0.01);
  expect(Math.abs(large / fixed.width - 1)).toBeLessThan(0.01);
  expect(await relative()).toEqual(fixedRelative);
  await waiting.evaluate(el => el.getAnimations()[0].play());
  for (const kind of ["qr", "bar"]) {
    await page.evaluate(kind => { document.body.dataset.frameCode = kind; }, kind);
    await expect(panel.getByText("未登録の商品コードです")).toBeVisible();
    await expect(frame).toHaveClass(/found/);
    await expect(waiting).toHaveCount(0);
    await expect(frame).toHaveCSS("animation-name", "none");
    // The detected rectangle may have settled already; only the waiting frame cycles.
    expect(await frame.evaluate(el=>el.getAnimations().every(a=>a.effect?.getTiming().iterations!==Infinity))).toBe(true);
    await expect.poll(async () => (await frame.boundingBox())!.width).toBeLessThan(fixed.width - 5);
    expect(await relative()).toEqual(fixedRelative);
    await page.evaluate(() => { delete document.body.dataset.frameCode; });
    await panel.getByRole("button", { name: "閉じる", exact: true }).click();
    await expect(frame).toHaveCount(0);
    await expect(waiting).toHaveCount(1);
    await expect.poll(waitingMotion).toBe(true);
    expect(await relative()).toEqual(fixedRelative);
  }
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await expect(waiting).toHaveCSS("animation-name", "none");
  await expect.poll(()=>waiting.evaluate(el=>el.getAnimations().length)).toBe(0);
  await expect(waiting).toHaveCSS("transition-property", "none");
  await expect(waiting).toHaveCSS("border-top-color", "rgb(50, 138, 255)");
  for (const viewport of [{ width: 320, height: 568 }, { width: 667, height: 375 }, { width: 375, height: 667 }]) {
    await page.setViewportSize(viewport);
    await expect(panel.locator("video")).toHaveAttribute("data-camera-ready", "");
    const fixed = await guide.boundingBox();
    const stationary = await waiting.boundingBox();
    expect(fixed!.width / fixed!.height).toBeCloseTo(4 / 3, 2);
    expect(Math.abs(stationary!.width - fixed!.width)).toBeLessThan(0.5);
    expect(await guide.locator("span").count()).toBe(1);
    await waitForDecode();
  }
  await page.evaluate(() => { document.body.dataset.frameCode = "qr"; });
  await expect(frame).toHaveClass(/found/);
  await expect(waiting).toHaveCount(0);
  await expect(frame).toHaveCSS("transition-property", "none");
});

test("registration and checkout camera is visible before playback and only decodes ready frames", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "standalone", { value: true, configurable: true });
    Object.defineProperty(navigator, "userAgent", { value: "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15", configurable: true });
    Object.defineProperty(HTMLElement.prototype, "requestFullscreen", {
      value: () => { document.body.dataset.fullscreenCalled = "yes"; return Promise.resolve(); },
    });
    // Model WebKit's requirement for a visible inline video at play().
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      if (this instanceof HTMLVideoElement && this.closest(".scanner.active")) {
        if (this.hidden || getComputedStyle(this).visibility === "hidden") {
          return Promise.reject(new DOMException("Hidden inline video", "NotAllowedError"));
        }
        document.body.dataset.visibleCameraPlay = "yes";
      }
      return play.call(this);
    };
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (...args: unknown[]) {
      if (args[0] instanceof ImageData && document.querySelector(".scanner.active")) {
        document.body.dataset.scanFrames = String(Number(document.body.dataset.scanFrames ?? 0) + 1);
      }
      Reflect.apply(post, this, args);
    };
    for (const key of ["videoWidth", "videoHeight"] as const) {
      const original = Object.getOwnPropertyDescriptor(HTMLVideoElement.prototype, key)!;
      Object.defineProperty(HTMLVideoElement.prototype, key, {
        configurable: true,
        get() {
          return document.body.dataset.cameraReady === "yes" ? original.get!.call(this) : 0;
        },
      });
    }
    const getUserMedia = async () => {
      const c = document.createElement("canvas");
      if (document.querySelector(".scanner.active") || navigator.userActivation?.isActive === false) throw new DOMException("Missing user gesture", "NotAllowedError");
      const portrait = !!document.querySelector(".registrationScanner");
      document.body.dataset.gestureCamera = "yes";
      c.width = portrait ? 360 : 480;
      c.height = portrait ? 480 : 360;
      const ctx = c.getContext("2d")!;
      ctx.fillStyle = "white";
      ctx.fillRect(0, 0, c.width, c.height);
      const stream = c.captureStream(15);
      const timer = setInterval(() => {
        if (!stream.active) clearInterval(timer);
        else ctx.fillRect(0, 0, c.width, c.height);
      }, 100);
      return stream;
    };
    Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia }, configurable: true });
  });
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-ios-standalone", "");
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button("商品").click();
  await button("商品を登録").click();
  const panel = page.locator(".scanner[data-full=true]");
  const video = panel.locator("video");
  async function cover() {
    await expect(video).toHaveAttribute("data-camera-ready", "");
    await expect(video).toBeVisible();
    await expect.poll(() => panel.evaluate((el) => {
      const v = el.querySelector("video")!;
      const b = v.getBoundingClientRect();
      const p = el.getBoundingClientRect();
      return getComputedStyle(v).objectFit === "cover" &&
        b.left <= p.left + 1 && b.top <= p.top + 1 &&
        b.right >= p.right - 1 && b.bottom >= p.bottom - 1 &&
        Math.abs(b.width / b.height - v.videoWidth / v.videoHeight) < 0.005;
    })).toBe(true);
  }
  async function check() {
    await expect.poll(() => video.evaluate(v => (v as HTMLVideoElement).readyState)).toBeGreaterThanOrEqual(2);
    await expect(video).toBeVisible();
    await expect(page.locator("body")).toHaveAttribute("data-visible-camera-play", "yes");
    await expect(page.locator("body")).toHaveAttribute("data-gesture-camera", "yes");
    await expect(page.locator("body")).not.toHaveAttribute("data-fullscreen-called", "yes");
    await expect(video).not.toHaveAttribute("data-camera-ready", "");
    await expect(page.locator("body")).not.toHaveAttribute("data-scan-frames", /.+/);
    await page.evaluate(() => { document.body.dataset.cameraReady = "yes"; });
    await cover();
    await expect(page.locator("body")).toHaveAttribute("data-scan-frames", /^[1-9]\d*$/);
    await page.setViewportSize({ width: 667, height: 375 });
    await cover();
    await page.setViewportSize({ width: 375, height: 667 });
    await cover();
    await panel.getByRole("button", { name: "戻る" }).click();
    await expect(panel).toHaveCount(0);
    await page.evaluate(() => {
      delete document.body.dataset.cameraReady;
      delete document.body.dataset.visibleCameraPlay;
      delete document.body.dataset.scanFrames;
    });
  }
  await page.locator(".productScanButton").click();
  await check();
  await button("戻る").click();
  await button("レジ").click();
  await button("QR・バーコードをスキャン").click();
  await check();
});

test("camera permission is requested first, late streams are stopped, refusal allows explicit retry", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "standalone", { value: true, configurable: true });
    const events: string[] = [];
    const state: { events: string[]; late?: MediaStream; release?: () => void } = { events };
    Object.assign(window, { cameraLaunchTest: state });
    Object.defineProperty(HTMLElement.prototype, "requestFullscreen", {
      value: () => { events.push("fullscreen"); return Promise.reject(new DOMException("unsupported", "NotSupportedError")); },
    });
    let attempts = 0;
    function makeStream() {
      const canvas = document.createElement("canvas"); canvas.width = 480; canvas.height = 360;
      const ctx = canvas.getContext("2d")!; ctx.fillStyle = "white"; ctx.fillRect(0, 0, 480, 360);
      const stream = canvas.captureStream(10);
      const timer = setInterval(() => { if (stream.active) ctx.fillRect(0, 0, 480, 360); else clearInterval(timer); }, 100);
      return stream;
    }
    const getUserMedia = () => {
      if (document.querySelector(".scanner.active") || navigator.userActivation?.isActive === false) {
        return Promise.reject(new DOMException("Not in click gesture", "NotAllowedError"));
      }
      events.push("camera");
      attempts++;
      if (attempts === 1) {
        state.late = makeStream();
        return new Promise(resolve => { state.release = () => resolve(state.late!); });
      }
      if (attempts === 2) return Promise.reject(new DOMException("Denied", "NotAllowedError"));
      return Promise.resolve(makeStream());
    };
    Object.defineProperty(navigator, "mediaDevices", { value: { getUserMedia }, configurable: true });
  });
  const state = () => page.evaluate(() => {
    const test = (window as unknown as { cameraLaunchTest: {events:string[]; late?: MediaStream} }).cameraLaunchTest;
    return { events: test.events, late: test.late?.getTracks()[0]?.readyState };
  });
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-ios-standalone", "");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("レジ").click();
  const start = button("QR・バーコードをスキャン");
  const panel = page.locator(".scanner[data-full=true]");
  await start.click();
  await expect(panel).toBeVisible();
  expect((await state()).events).toEqual(["camera"]);
  await panel.getByRole("button", { name: "戻る" }).click();
  await expect(panel).toHaveCount(0);
  await page.evaluate(() => (window as unknown as { cameraLaunchTest: {release:()=>void} }).cameraLaunchTest.release());
  await expect.poll(async () => (await state()).late).toBe("ended");
  await start.click();
  await expect(page.getByText("カメラを使用できません。アプリを完全に閉じて開き直し、端末のカメラ使用許可を確認してください（データ削除不要）")).toBeVisible();
  await expect(panel).toHaveCount(0);
  await start.click();
  await expect(panel.locator("video")).toHaveAttribute("data-camera-ready", "");
  expect((await state()).events.filter(event => event === "camera")).toHaveLength(3);
  await panel.getByRole("button", { name: "戻る" }).click();
  await expect(panel).toHaveCount(0);
});

test("fullscreen only scanner releases camera on cart, checkout and exit", async ({
  page,
}) => {
  // Full camera lifecycle and checkout: per-action assertions stay strict.
  test.setTimeout(120000);
  await page.addInitScript(() => {
    const start = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function (this: OscillatorNode, when?: number) {
      const notes = JSON.parse(document.body.dataset.scanNotes ?? "[]");
      notes.push(this.frequency.value);
      document.body.dataset.scanNotes = JSON.stringify(notes);
      start.call(this, when);
    };
  });
  const notes = () =>
    page.evaluate(() => JSON.parse(document.body.dataset.scanNotes ?? "[]"));
  await page.goto("/");
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button("商品").click();
  await button("商品を登録").click();
  await page.getByLabel("商品名").fill("緑茶");
  await button("画像を追加").click();
  await button("絵文字を使う").click();
  await button("🍪").click();
  await page.getByLabel("価格（円）").fill("200");
  const photo = await page.getByAltText("商品QR").getAttribute("src");
  await page.getByAltText("商品QR").evaluate(async (el) => {
    const img = el as HTMLImageElement;
    await img.decode();
    document.body.dataset.second = img.src;
  });
  await button("保存する").click();
  await button("商品を登録").click();
  await page.getByLabel("商品名").fill("紅茶");
  await page.getByLabel("価格（円）").fill("100");
  const blackTeaPhoto = await page.getByAltText("商品QR").getAttribute("src");
  await page.getByAltText("商品QR").evaluate(async (el, unknownSrc) => {
    const img = el as HTMLImageElement;
    await img.decode();
    const unknown = new Image();
    unknown.src = unknownSrc;
    await unknown.decode();
    const c = document.createElement("canvas");
    const second = new Image();
    second.src = document.body.dataset.second!;
    await second.decode();
    c.width = 480;
    c.height = 360;
    const ctx = c.getContext("2d")!;
    let stream: MediaStream | undefined;
    navigator.mediaDevices.getUserMedia = async () => {
      if (stream?.active) throw Error("camera still running");
      const timer = setInterval(() => {
        if (!stream?.active) clearInterval(timer);
        ctx.fillStyle = "white";
        ctx.fillRect(0, 0, 480, 360);
        // The 480x360 feed is cropped to the portrait viewport. The guide is centered at (240,144).
        const mode = document.body.dataset.blank;
        ctx.drawImage(img, 200, 0, 80, 80);
        if (mode === "side") ctx.drawImage(img, 246, 125, 38, 38);
        if (mode === "second") ctx.drawImage(second, 197, 101, 86, 86);
        if (mode === "unknown") ctx.drawImage(unknown, 197, 101, 86, 86);
        if (!mode) ctx.drawImage(img, 197, 101, 86, 86);
      }, 60);
      stream = c.captureStream(15);
      return stream;
    };
  }, await QR.toDataURL("P0000000000000000"));
  await button("保存する").click();
  await expect(page.getByText("在庫 1")).toHaveCount(2);
  await button("レジ").click();
  await page.evaluate(() => (document.body.dataset.blank = "side"));
  await button("QR・バーコードをスキャン").click();

  const panel = page.locator(".scanner[data-full=true]");
  await expect(panel).toBeVisible();
  await page.waitForTimeout(1300);
  await expect(button("商品QRを表示する")).toHaveCount(0);
  expect(await notes()).toEqual([]);
  await page.evaluate(() => (document.body.dataset.blank = "unknown"));
  await expect(page.getByText("未登録の商品コードです")).toBeVisible();
  await expect.poll(notes).toEqual([330, 165]);
  await button("閉じる").click();
  await expect(panel.locator(".scanSheet")).toHaveCount(0);
  await page.waitForTimeout(1100);
  expect(await notes()).toEqual([330, 165]);
  await expect(page.getByText("未登録の商品コードです")).toHaveCount(0);
  await page.evaluate(() => (document.body.dataset.blank = "side"));
  await panel.locator("input[type=file]").setInputFiles({
    name: "unknown.png",
    mimeType: "image/png",
    buffer: await QR.toBuffer("P0000000000000000"),
  });
  await expect(page.getByText("未登録の商品コードです")).toBeVisible();
  await expect.poll(notes).toEqual([330, 165, 330, 165]);
  await button("閉じる").click();
  await expect(panel.locator(".scanSheet")).toHaveCount(0);
  await panel.locator("input[type=file]").setInputFiles({
    name: "registered.png",
    mimeType: "image/png",
    buffer: Buffer.from(photo!.split(",")[1], "base64"),
  });
  await expect(button("カートに入れる")).toBeVisible();
  await expect.poll(notes).toEqual([330, 165, 330, 165, 2800]);
  await button("キャンセル").click();
  await expect(panel.locator(".scanSheet")).toHaveCount(0);
  await expect(button("カートを見る")).toHaveCount(0);
  await page.evaluate(() => delete document.body.dataset.blank);
  await expect(panel.getByText("¥100")).toBeVisible();
  await expect(panel.locator(".aim.found")).toBeVisible();
  await expect(button("カートを見る")).toHaveCount(0);
  await button("カートに入れる").click();
  await page.waitForTimeout(1100);
  await expect(button("カートに入れる")).toHaveCount(0);
  await expect(button("同じ商品を再スキャン")).toHaveCount(0);
  await expect(button("同じ商品を再スキャン")).toBeVisible();
  await button("同じ商品を再スキャン").click();
  await expect(panel.getByText("在庫が不足しています")).toBeVisible();
  await expect(button("カートに入れる")).toHaveCount(0);
  await page.evaluate(() => (document.body.dataset.blank = "yes"));
  await expect(panel.getByText("在庫が不足しています")).toBeHidden();
  await panel.locator("input[type=file]").setInputFiles({
    name: "sold-out.png",
    mimeType: "image/png",
    buffer: Buffer.from(blackTeaPhoto!.split(",")[1], "base64"),
  });
  await expect(panel.getByText("在庫が不足しています")).toBeVisible();
  await expect(button("カートに入れる")).toHaveCount(0);
  await expect(panel.getByRole("dialog")).toHaveCount(0);
  await page.evaluate(() => (document.body.dataset.blank = "second"));
  await expect(panel.getByRole("dialog").getByText("緑茶")).toBeVisible();
  await expect(
    panel.getByRole("img", { name: "緑茶の商品画像" }),
  ).toBeVisible();
  await button("キャンセル").click();
  await expect(panel.locator(".scanSheet")).toHaveCount(0);
  await expect(button("カートを見る")).toContainText("カートを見る");
  await button("カートを見る").click();
  await expect(page.getByRole("region", { name: "カート" })).toBeFocused();
  await expect(page.getByRole("heading", { name: /カート/ })).toBeInViewport();
  await expect(page.locator("video")).toHaveAttribute("data-timing", /解析/);
  await expect(panel).toHaveCount(0);
  await expect(page.locator("video")).toBeHidden();
  await expect(button("全画面")).toHaveCount(0);
  await page.evaluate(() => (document.body.dataset.blank = "yes"));
  await page.evaluate(() =>
    Object.defineProperty(HTMLElement.prototype, "requestFullscreen", {
      value: undefined,
    }),
  );
  await button("QR・バーコードをスキャン").click();
  async function expectCameraCover() {
    await expect
      .poll(() =>
        panel.evaluate((el) => {
          const video = el.querySelector("video")!;
          const bounds = video.getBoundingClientRect();
          const view = el.getBoundingClientRect();
          return (
            video.readyState >= 2 &&
            video.hasAttribute("data-camera-ready") &&
            getComputedStyle(video).objectFit === "cover" &&
            bounds.left <= view.left + 1 && bounds.top <= view.top + 1 &&
            bounds.right >= view.right - 1 && bounds.bottom >= view.bottom - 1 &&
            Math.abs(bounds.width / bounds.height - video.videoWidth / video.videoHeight) < 0.005
          );
        }),
      )
      .toBe(true);
  }
  await expect(panel).toHaveCSS("height", "844px");
  await expectCameraCover();
  await page.setViewportSize({ width: 360, height: 475 });
  await expectCameraCover();
  await button("戻る").click();
  await button("QR・バーコードをスキャン").click();
  await expectCameraCover();
  await page.setViewportSize({ width: 390, height: 844 });
  await expectCameraCover();
  await expect(panel.getByText("1 点", { exact: true })).toBeVisible();

  await page.waitForTimeout(900);
  await panel.getByRole("button", { name: "会計へ進む" }).click();
  await button("丁度").click();
  await button("会計を完了").click();
  await expect(page.getByText("カートは空です")).toBeVisible();
  await expect(button("QR・バーコードをスキャン")).toBeVisible();
  await page.evaluate(() => (document.body.dataset.blank = "second"));
  await button("QR・バーコードをスキャン").click();
  await button("キャンセル").click();
  await expect(panel.locator(".scanSheet")).toHaveCount(0);
  await expect(button("カートを見る")).toHaveCount(0);
  await button("戻る").click();
  await expect(button("QR・バーコードをスキャン")).toBeVisible();
  await page.evaluate(() => (document.body.dataset.blank = "yes"));
  await button("QR・バーコードをスキャン").click();
  await panel.locator("input[type=file]").setInputFiles({
    name: "out-of-stock.png",
    mimeType: "image/png",
    buffer: Buffer.from(blackTeaPhoto!.split(",")[1], "base64"),
  });
  await expect(panel.getByText("在庫 0 点")).toBeVisible();
  await expect(button("カートに入れる")).toHaveCount(0);
  await button("商品を編集").click();
  await expect(page.getByLabel("商品名")).toHaveValue("紅茶");
  await expect(page.getByLabel("在庫数")).toHaveValue("0");
  await expect(panel).toHaveCount(0);
});

test("Apple standalone layout keeps all tabs below the status area", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "standalone", { value: true });
  });
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-ios-standalone", "");
  for (const tab of ["商品", "バーコード", "レジ", "売上", "設定"]) {
    await page.getByRole("button", { name: tab, exact: true }).click();
    // A tab switch replaces the keyed main after preparing its data. Matching
    // only the old main's overflow can pass before that node is detached.
    const pane = page.locator(`body > main[aria-label="${tab}"]`);
    await expect(pane).toBeVisible();
    await expect(pane).toHaveCSS("overflow-y", "auto");
    await expect.poll(async () => {
      const [bounds, nav] = await Promise.all([pane.boundingBox(), page.locator("body > nav").boundingBox()]);
      return bounds && nav ? {belowStatus:bounds.y >= 16, aboveNav:bounds.y + bounds.height <= nav.y + 1} : null;
    }).toEqual({belowStatus:true,aboveNav:true});
  }
  await expect(page.locator("html")).toHaveCSS("overflow", "hidden");
});

test("Apple Home Screen printing shares a PDF", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "standalone", { value: true });
    Object.defineProperty(navigator, "canShare", { value: () => true });
    Object.defineProperty(navigator, "share", {
      value: async ({ files }: ShareData) => {
        const file = files?.[0];
        if (!file || !(await file.text()).startsWith("%PDF-"))
          throw Error("PDF missing");
        document.documentElement.dataset.sharedPrint = file.name;
      },
    });
  });
  await page.goto("/");
  await expect(
    page.locator('link[rel="apple-touch-startup-image"]').first(),
  ).toBeAttached();
  await expect(page.locator("#ios-startup")).toHaveCount(0);
  await page.getByRole("button", { name: "商品", exact: true }).click();
  await expect(page.locator("main h1")).toHaveCount(0);
  await page.getByRole("button", { name: "商品を登録", exact: true }).click();
  await page.getByLabel("商品名").fill("印刷テスト");
  await page.getByLabel("価格（円）").fill("100");
  await page.getByRole("button", { name: "保存する" }).click();
  await page.getByRole("button", { name: "バーコード", exact: true }).click();
  await page.getByRole("button", { name: "印刷する商品を選ぶ", exact: true }).click();
  await page.getByRole("button", { name: "表示対象をすべて選択（1件）", exact: true }).click();
  await page.getByRole("button", { name: "決定", exact: true }).click();
  await page.getByRole("button", { name: /プレビューを作成/ }).click();
  await page.getByRole("button", { name: "共有から印刷" }).click();
  await expect(page.getByText("PDF作成済み（1ページ）")).toBeVisible();
  await page.getByRole("button", { name: "共有から印刷" }).click();
  await expect(page.locator("html")).toHaveAttribute(
    "data-shared-print",
    "印刷.pdf",
  );
});

test.describe("iPhone SE startup", () => {
  test.use({
    viewport: { width: 375, height: 667 },
    screen: { width: 375, height: 667 },
    deviceScaleFactor: 2,
  });
  test("uses the native launch image without an HTML splash", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "standalone", { value: true });
    });
    await page.goto("/");
    await expect(page.locator("#ios-startup")).toHaveCount(0);
    await expect(
      page.locator('head meta[name="apple-mobile-web-app-capable"]'),
    ).toHaveAttribute("content", "yes");
    const matches = await page
      .locator('head link[rel="apple-touch-startup-image"]')
      .evaluateAll((links) =>
        (links as HTMLLinkElement[])
          .filter((link) => matchMedia(link.media).matches)
          .map((link) => link.getAttribute("href")),
      );
    expect(matches).toEqual(["/launch/750-1334-portrait.png"]);
  });
});

test("商品カテゴリーの追加、再利用、絞り込み", async ({ page }) => {
  test.setTimeout(120000);
  await page.goto("/");
  await page.getByRole("button", { name: "商品", exact: true }).click();
  const register = async (name: string) => {
    await page.getByRole("button", { name: "商品を登録", exact: true }).click();
    await page.getByLabel("商品名", { exact: true }).fill(name);
    await page.getByLabel("価格（円）").fill("100");
  };
  const category = page.getByLabel("カテゴリー", { exact: true });
  const save = page.getByRole("button", { name: "保存する" });
  await register("クッキー");
  await page.getByRole("button", { name: "画像を追加", exact: true }).click();
  await page.getByRole("button", { name: "絵文字を使う", exact: true }).click();
  await page.getByRole("button", { name: "🍪" }).click();
  const preview = page.getByAltText("商品画像プレビュー");
  await expect(preview).toHaveAttribute("src", /^data:image\/jpeg/);
  const cookie = await preview.getAttribute("src");
  await category.selectOption({ label: "新しいカテゴリーを追加" });
  await page.getByLabel("新しいカテゴリー名").fill("焼き菓子");
  await save.click();
  await page.getByRole("button", { name: /クッキー/ }).click();
  await expect(preview).toHaveAttribute("src", cookie!);
  await page.getByRole("button", { name: "戻る" }).click();
  await register("マフィン");
  await page.getByLabel("在庫数").fill("2");
  await category.selectOption({ label: "焼き菓子" });
  await save.click();
  await register("紙袋");
  // Name-based default is now intentional; explicitly clear it to create
  // the uncategorized product this filter scenario needs.
  await expect(category).toHaveValue("category:雑貨");
  await category.selectOption("category:");
  await expect(category).toHaveValue("category:");
  await save.click();

  await productFilter(page,{category:{label:"焼き菓子"}});
  await expect(page.getByRole("button", { name: /クッキー/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /マフィン/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /紙袋/ })).toHaveCount(0);
  const search = page.getByRole("searchbox");
  await search.fill("マフィン");
  await expect(page.getByRole("button", { name: /クッキー/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /マフィン/ })).toBeVisible();
  await page.getByRole("button", { name: "入力を消去" }).click();
  await expect(search).toHaveValue("");
  await expect(search).toBeFocused();
  await productFilter(page,{category:{label:"カテゴリーなし"}});
  await expect(page.getByRole("button", { name: /紙袋/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /マフィン/ })).toHaveCount(0);
  await page.getByRole("button", { name: "レジ", exact: true }).click();
  const manual = page.getByRole("button", { name: "商品一覧から追加" });
  for (const name of ["マフィン", "クッキー"]) {
    await manual.click();
    await selectRegisterPickerProduct(page,name);
  }
  const lines = page.locator(".cart .line");
  await expect(lines.locator("b")).toHaveText(["クッキー", "マフィン"]);
  await lines.nth(1).getByRole("button", { name: "増やす" }).click();
  await expect(lines.locator("b")).toHaveText(["クッキー", "マフィン"]);
  await expect(lines.nth(1).locator(".cart-quantity-value")).toHaveText("2");
});

test("スキャン音の試聴と設定の保存", async ({ page }) => {
  await page.goto("/");
  const settings = page.getByRole("button", { name: "設定", exact: true });
  await settings.click();
  await page.getByRole("button",{name:"スキャン音",exact:true}).click();
  const toggle = page.getByLabel("読み取り時に音を鳴らす");
  const preview = page.getByRole("button", { name: "試聴する" });
  await page
    .getByRole("combobox", { name: "音の種類" })
    .selectOption("チャリン");
  const slider = page.getByRole("slider", { name: "スキャン音量" });
  await slider.press("Home");
  await expect(preview).toBeDisabled();
  await slider.press("End");
  await preview.click();
  await toggle.uncheck();
  await expect(
    page.getByRole("region", { name: "スキャン音" }),
  ).toHaveAttribute("aria-busy", "false");
  await expect(preview).toBeDisabled();
  await page.reload();
  await settings.click();
  await page.getByRole("button",{name:"スキャン音",exact:true}).click();
  await expect(slider).toHaveValue("100");
  await expect(slider).toBeDisabled();
  await expect(page.getByRole("combobox", { name: "音の種類" })).toHaveValue(
    "チャリン",
  );
});

test("オフラインで店舗を追加して商品を切り替える", async ({
  page,
  context,
}) => {
  test.setTimeout(120000);
  await page.goto("/");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await page.locator(".shop-select").click();
  await button("店舗管理").click();
  const shopScreen=page.locator(".shop-management-screen");
  await expect(shopScreen.getByRole("heading",{name:"店舗名を変更",exact:true})).toBeVisible();
  await shopScreen.getByRole("textbox",{name:"店舗名",exact:true}).fill("本店");
  await shopScreen.getByRole("button",{name:"店舗名を保存",exact:true}).click();
  await expect(shopScreen).toHaveCount(0);
  await expect(page.locator(".shop-select")).toHaveText("本店");
  await button("商品").click();
  await button("商品を登録").click();
  await page.getByLabel("商品名", { exact: true }).fill("本店限定");
  await page.getByLabel("価格（円）").fill("300");
  await button("保存する").click();
  await expect(page.getByText("本店限定", { exact: true })).toBeVisible();
  for (const tab of ["バーコード", "レジ", "売上", "設定"]) {
    await button(tab).click();
    await expect(page.locator(".shop-select")).toHaveText("本店");
  }
  await context.setOffline(true);
  await page.getByRole("group",{name:"店舗・アカウント"}).getByRole("button",{name:"店舗を追加",exact:true}).click();
  await expect(shopScreen.getByRole("heading",{name:"店舗を追加",exact:true})).toBeVisible();
  await shopScreen.getByRole("textbox",{name:"店舗名",exact:true}).fill("支店");
  await Promise.all([
    page.waitForNavigation(),
    button("追加して切り替え").click(),
  ]);
  await page.getByRole("dialog",{name:"はじめてガイド"}).getByRole("button",{name:"スキップ",exact:true}).click({timeout:20000});
  await expect(page.locator(".shop-select span")).toHaveText("支店");
  await button("商品").click();
  await expect(page.getByText("本店限定", { exact: true })).toHaveCount(0);
  await page.locator(".shop-select").click();
  await Promise.all([page.waitForNavigation(), button("本店").click()]);
  await expect(page.locator(".shop-select span")).toHaveText("本店");
  await button("商品").click();
  await expect(page.getByText("本店限定", { exact: true })).toBeVisible();
  await button("設定").click();
  await button("バックアップ").click();
  const download = page.waitForEvent("download");
  await button("全データを保存").click();
  const buffer = await readFile(await (await download).path());
  const data = JSON.parse(buffer.toString());
  expect(data.version).toBe(18);
  expect(data.stores.map((store: { name: string }) => store.name)).toEqual([
    "本店",
    "支店",
  ]);
  const cleanContext = await context.browser()!.newContext();
  try {
    const clean = await cleanContext.newPage();
    await clean.goto(page.url());
    await clean.getByRole("button", { name: "設定", exact: true }).click();
    await clean.getByRole("button",{name:"バックアップ",exact:true}).click();
    await clean.getByLabel("ファイルから復元").setInputFiles({
      name: "all.json",
      mimeType: "application/json",
      buffer,
    });
    const confirmation = clean.getByRole("dialog", { name: "確認" });
    await Promise.all([
      clean.waitForNavigation(),
      confirmation.getByRole("button", { name: "続ける" }).click(),
    ]);
    await expect(clean.locator(".shop-select span")).toHaveText("本店");
    await clean.locator(".shop-select").click();
    await expect(
      clean.getByRole("button", { name: "支店", exact: true }),
    ).toBeVisible();
    await clean.getByRole("dialog",{name:"店舗を切り替える"}).getByRole("button",{name:"閉じる",exact:true}).click();
    await clean.getByRole("button", { name: "商品", exact: true }).click();
    await expect(clean.getByText("本店限定", { exact: true })).toBeVisible();
    await clean.locator(".shop-select").click();
    await clean.getByRole("button", { name: "店舗管理", exact: true }).click();
    const management=clean.locator(".shop-management-screen");
    await expect(management.getByRole("heading",{name:"店舗名を変更",exact:true})).toBeVisible();
    const remove = management.getByRole("button", { name: "店舗を削除", exact: true });
    await remove.click();
    await expect(confirmation).toContainText("「本店」を削除しますか？");
    await expect(confirmation).toContainText("売上");
    await confirmation.getByRole("button", { name: "キャンセル" }).click();
    await expect(management).toBeVisible();
    await expect(clean.locator(".shop-select span")).toHaveText("本店");
    await management.getByRole("button",{name:"戻る",exact:true}).click();
    await expect(management).toHaveCount(0);
    await clean.getByRole("button",{name:"商品",exact:true}).click();
    await expect(clean.getByText("本店限定", { exact: true })).toBeVisible();
    await clean.locator(".shop-select").click();
    await clean.getByRole("button",{name:"店舗管理",exact:true}).click();
    await expect(management.getByRole("heading",{name:"店舗名を変更",exact:true})).toBeVisible();
    await remove.click();
    await Promise.all([
      clean.waitForNavigation(),
      confirmation.getByRole("button", { name: "続ける" }).click(),
    ]);
    await expect(clean.locator(".shop-select span")).toHaveText("支店");
    await clean.locator(".shop-select").click();
    await expect(clean.getByRole("button", { name: "本店", exact: true })).toHaveCount(0);
  } finally {
    await cleanContext.close();
  }
});

test("右スワイプで商品編集とタブを戻り、レジだけ画面を維持", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator,"userAgent",{value:"Mozilla/5.0 (iPhone; CPU iPhone OS 27_0 like Mac OS X) AppleWebKit/605.1.15 Version/27.0 Mobile/15E148 Safari/604.1"});
    Object.defineProperty(navigator, "wakeLock", {
      value: {
        request: async () => {
          document.documentElement.dataset.wake = "on";
          return {
            released: false,
            release: async () => {
              document.documentElement.dataset.wake = "off";
            },
          };
        },
      },
    });
  });
  await page.goto("/");
  const root = page.locator("html");
  await expect(root).toHaveAttribute("data-wake", "on");
  await page.getByRole("button", { name: "商品", exact: true }).click();
  await expect(root).toHaveAttribute("data-wake", "off");
  await page.getByRole("button", { name: "商品を登録", exact: true }).click();
  const swipe = async (x: number, end = 280) =>
    page.locator("main").evaluate(
      (el, { x, end }) => {
        const touch = (clientX: number) =>
          new Touch({ identifier: 1, target: el, clientX, clientY: 120 });
        el.dispatchEvent(
          new TouchEvent("touchstart", { bubbles: true, touches: [touch(x)] }),
        );
        el.dispatchEvent(
          new TouchEvent("touchend", {
            bubbles: true,
            changedTouches: [touch(end)],
          }),
        );
      },
      { x, end },
    );
  await swipe(5);
  await expect(page.getByText("新規商品")).toBeVisible();
  await root.evaluate((el) => el.setAttribute("data-ios-standalone", ""));
  await swipe(5, 25);
  await expect(page.getByText("新規商品")).toBeVisible();
  await swipe(5, 70);
  await expect(page.getByText("新規商品")).toBeVisible(); // iOS PWA also owns physical edge
  await swipe(40, 100);
  await expect(
    page.getByRole("button", { name: "商品を登録", exact: true }),
  ).toBeVisible();
  await swipe(70);
  await expect(root).toHaveAttribute("data-wake", "on");
});

test("売上履歴の最新5件と一覧、設定順、タッチ端末の文字選択", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "設定", exact: true }).click();
  await expect(page.locator("main .settings-group-title")).toHaveText([
    "店舗・アカウント", "レジ・決済", "端末・画面", "データ管理", "サポート・情報",
  ]);
  await expect(page.locator("main .setting-row-title")).toHaveText([
    "店舗名変更・店舗削除", "店舗を追加", "店舗情報", "店舗に参加する", "アカウント管理", "決済方法", "画面テーマ", "スキャン音",
    "バックアップ", "はじめてガイド", "操作マニュアル", "AIチャット", "お問い合わせ・運営",
  ]);
  await expect(page.locator("main section input, main section select")).toHaveCount(0);
  for (const [group, row] of [
    ["店舗・アカウント", "店舗情報"],
    ["レジ・決済", "決済方法"],
    ["端末・画面", "スキャン音"],
    ["データ管理", "バックアップ"],
    ["サポート・情報", "お問い合わせ・運営"],
  ]) {
    await expect(page.getByRole("group", { name: group, exact: true }).getByRole("button", { name: row, exact: true })).toBeVisible();
  }
  await expect(page.getByText("バックアップ", { exact: true })).toHaveCSS(
    "user-select",
    "none",
  );
  await page.getByRole("button", { name: "商品", exact: true }).click();
  await page.getByRole("button", { name: "商品を登録" }).click();
  await expect(page.getByLabel("商品名", { exact: true })).toHaveCSS(
    "user-select",
    "text",
  );
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open("neglegere-pos");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const tx = open.result.transaction(["sales","reportTotals","reportLedger"], "readwrite");
      // Synthetic native writes bypass application projection hooks.
      tx.objectStore("reportTotals").clear();tx.objectStore("reportLedger").clear();
          tx.oncomplete = () => {
            open.result.close();
            resolve();
          };
          tx.onabort = () => reject(tx.error);
          for (let i = 1; i <= 26; i++) {
            const createdAt = Date.now() - 6000 + i * 1000;
            tx.objectStore("sales").add({
              id: String(i),
              createdAt,
              updatedAt: createdAt,
              total: i,
              paid: i,
              method: "現金",
              discount: 0,
              void: false,
            });
          }
        };
      }),
  );
  await page.getByRole("button", { name: "売上", exact: true }).click();
  const rows = page.locator("main summary:not(.shop-select):visible");
  await expect(rows).toHaveCount(5);
  await expect(rows.first()).toContainText("¥26");
  await expect(rows.last()).toContainText("¥22");
  await page.getByRole("button", { name: /すべて見る/ }).click();
  await expect(rows).toHaveCount(20);
  const paging = page.getByRole("group", { name: "売上履歴のページ切り替え" });
  await paging.getByRole("button", { name: "次へ" }).click();
  await expect(rows).toHaveCount(6);
  await expect(rows.last()).toContainText("¥1");
  await rows.last().click();
  await expect(page.getByRole("button", { name: "会計取消" })).toBeVisible();
  await page.getByRole("button", { name: "戻る" }).click();
  await expect(rows).toHaveCount(5);
});

test("戻るスワイプの安定描画・キャンセル、下部メニューのドラッグ", async ({
  page,
}) => {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "standalone", { value: true }),
  );
  await page.goto("/");
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const client = await page.context().newCDPSession(page);
  async function touch(
    type: "touchStart" | "touchMove" | "touchEnd",
    x: number,
    y = 115,
  ) {
    await client.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: type === "touchEnd" ? [] : [{ x, y }],
    });
  }
  await button("商品").click();
  await button("商品を登録").click();
  // Unchanged form must retain normal interactive swipe. Dirty forms intentionally
  // suppress the preview and are verified separately in unsaved-forms.spec.ts.
  await expect(page.locator("html")).not.toHaveAttribute("data-pos-detail-slide", /.+/);
  await touch("touchStart", 12);
  await touch("touchMove", 168);
  const preview=page.locator(".back-preview");
  const cue=page.locator("body[data-back-gesture]");
  await expect(cue).toHaveCount(1);
  await expect(preview).toHaveCount(0);
  // Dragging does not change the actual scroll/fixed-position containing
  // block or mount a second list. Reverse the gesture to cancel.
  expect(await page.locator("body > main").evaluate(el=>getComputedStyle(el).transform)).toBe("none");
  await touch("touchMove",27);
  await touch("touchEnd",27);
  await expect(cue).toHaveCount(0);
  await expect(page.getByLabel("商品名")).toHaveValue("");
  await touch("touchStart",12);
  await touch("touchMove",235);
  await touch("touchEnd",235);
  await expect(button("商品を登録")).toBeVisible();
  await expect(page.locator("html")).not.toHaveAttribute("data-pos-detail-slide",/.+/);
  const bar = await page.locator("nav > div").boundingBox();
  const y = bar!.y + 32;
  await touch("touchStart", 50, y);
  await touch("touchMove", 260, y);
  await expect
    .poll(async () => (await page.locator(".tab-marker").boundingBox())?.x)
    .toBeGreaterThan(190);
  await expect(button("商品")).toHaveAttribute("aria-current", "true");
  await touch("touchMove", 340, y);
  await touch("touchEnd", 340, y);
  await expect(button("設定")).toHaveAttribute("aria-current", "true");
  // An abandoned tab gesture must never read/mount a detached catalog.
  await touch("touchStart",12);
  await touch("touchMove",200);
  await expect(cue).toHaveCount(1);
  await expect(preview).toHaveCount(0);
  await touch("touchMove",27);
  await touch("touchEnd",27);
  await expect(cue).toHaveCount(0);
  await expect(button("設定")).toHaveAttribute("aria-current","true");
  await touch("touchStart",12);
  await touch("touchMove",200);
  await touch("touchEnd",200);
  await expect(button("商品")).toHaveAttribute("aria-current","true");
  await expect(button("商品を登録")).toBeVisible();

});

test("ピンチ・ダブルタップ・入力で拡大せず縦スクロールできる", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "商品", exact: true }).click();
  await page.getByRole("button", { name: "商品を登録" }).click();
  const client = await page.context().newCDPSession(page);
  const scale = () => page.evaluate(() => window.visualViewport?.scale);
  const pinch = (distance: number) => [
    { x: 195 - distance, y: 230 },
    { x: 195 + distance, y: 230 },
  ];
  await client.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: pinch(25),
  });
  for (let d = 45; d <= 165; d += 20) {
    await client.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: pinch(d),
    });
  }
  await client.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  // Double-tap non-interactive content, not a coordinate that can become
  // the registration camera button when layout or font metrics change.
  const heading = await page.getByRole("heading", { name: "新規商品", exact: true }).boundingBox();
  if (!heading) throw Error("新規商品見出しが表示されていません");
  await page.touchscreen.tap(heading.x + heading.width / 2, heading.y + heading.height / 2);
  await page.touchscreen.tap(heading.x + heading.width / 2, heading.y + heading.height / 2);
  await expect(page.locator(".registrationScanner.active")).toHaveCount(0);
  for (const name of ["商品名", "価格（円）"]) {
    const input = page.getByLabel(name, { exact: true });
    await input.tap();
    await expect(input).toBeFocused();
    await expect(input).toHaveCSS("font-size", "16px");
    expect(await scale()).toBe(1);
    await input.blur();
  }
  expect(
    await page.evaluate(() =>
      ["gesturestart", "gesturechange"].every(
        (type) =>
          !document.dispatchEvent(new Event(type, { cancelable: true })),
      ),
    ),
  ).toBe(true);
  for (const y of [610, 470, 280]) {
    await client.send("Input.dispatchTouchEvent", {
      type: y === 610 ? "touchStart" : "touchMove",
      touchPoints: [{ x: 10, y }],
    });
  }
  await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await expect
    .poll(() => page.evaluate(() => window.scrollY))
    .toBeGreaterThan(0);
  expect(await scale()).toBe(1);
});

test("小サイズの横長・縦長ラベルと商品一覧から商品コードを読み戻す", async ({page}) => {
  // Six real raster previews and QR worker decodes need time on loaded CI.
  test.setTimeout(120000);
  await page.goto("/");
  const button = (name:string) => page.getByRole("button",{name,exact:true});
  await button("商品").click();
  await button("商品を登録").click();
  const id=await page.getByText(/^P[A-F0-9]{16}$/).innerText();
  await page.getByLabel("商品名").fill("小さいラベルで二行を超える長い商品名の確認");
  await page.getByLabel("価格（円）").fill("99999999");
  await button("保存する").click();
  await button("バーコード").click();
  await button("印刷する商品を選ぶ").click();
  await button("表示対象をすべて選択（1件）").click();
  await button("決定").click();
  await page.getByLabel("ラベルサイズ").selectOption("小");
  for(const [kind, design] of [
    ["シール", "シンプル"], ["シール", "スーパー風"],
    ["シール", "セレクトショップ風"], ["シール", "ナチュラル"],
    ["タグ", "シンプル"], ["商品一覧", ""],
  ]){
    await page.getByLabel("種類").selectOption(kind);
    if (design) {
      const options = page.getByRole("group", { name: "デザイン", exact: true });
      await expect(options.getByRole("radio")).toHaveCount(4);
      await options.locator("label").filter({ hasText: design }).locator("canvas").click();
      await expect(options.getByRole("radio", { name: design })).toBeChecked();
    }
    await page.getByText(/プレビューを作成/).click();
    const code=await page.getByAltText("プレビュー 1").evaluate(async (node,layout)=>{
      const image=node as HTMLImageElement;
      await image.decode();
      const ctx=document.createElement("canvas").getContext("2d")!;
      ctx.canvas.width=ctx.canvas.height=240;
      if (layout === "商品一覧") {
        // A4、余白5mm、先頭カード右下のQRを切り出す
        ctx.drawImage(image,536,952,276,276,0,0,240,240);
      } else ctx.drawImage(image,layout==="右"?-300:-60,layout==="タグ"?-300:-60);
      return new Promise<string>((resolve,reject)=>{
        const worker=new Worker("/reader.js");
        worker.onmessage=e=>{worker.terminate();resolve(e.data.code)};
        worker.onerror=reject;
        worker.postMessage(ctx.getImageData(0,0,240,240));
      });
    },["セレクトショップ風", "ナチュラル"].includes(design) ? "右" : kind);
    expect(code).toBe(id);
    await button("戻る").click();
    await expect(page.getByLabel("種類")).toHaveValue(kind);
    await expect(page.getByText(/^1商品を選択中/).filter({ visible: true })).toBeVisible();
  }
});
test("招待ページ、初回参加、レジ権限、共有店舗の再取得と端末内への復帰", async ({
  page,
}) => {
  test.setTimeout(120000);
  await page.clock.install();
  const pageErrors: string[] = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));
  const store = { id: crypto.randomUUID(), name: "共同販売", role: "cashier" };
  let joined = false,
    reads = 0;
  const firstRead = Promise.withResolvers<void>();
  const pulledRead = Promise.withResolvers<void>();
  let holdRead = false;
  await page.route("https://neglegere.com/api/pos", async (route) => {
    const { action, payload } = route.request().postDataJSON();
    let result: unknown;
    switch (action) {
      case "preview":
        expect(payload.code).toBe("ABCDEF23");
        result = { stores: [store], expires: Date.now() + 1800000 };
        break;
      case "join":
        expect(payload.name).toBe("テスト店員");
        joined = true;
        result = { token: "a".repeat(64) };
        break;
      case "account":
        expect(joined).toBeTruthy();
        result = {
          owner: false,
          name: "テスト店員",
          stores: [store],
          members: [],
          invitations: [],
        };
        break;
      case "read":
        reads++;
        if (reads === 1) await firstRead.promise;
        if (holdRead) await pulledRead.promise;
        result = {
          role: store.role,
          version: 1,
          data: {
            products: [],
            sales: [],
            saleItems: [],
            categories: [],
            productImages: [],
            paymentQrs: [],
          },
        };
        break;
      default:
        throw Error(action);
    }
    await route.fulfill({
      json: result,
      headers: { "access-control-allow-origin": "*" },
    });
  });
  await page.goto("/#invite=ABCDEF23");
  await expect(page.getByText("共同販売 ・ レジのみ")).toBeVisible();
  await page.getByText("「ぽす」を開く").click();
  await expect(page.locator(".shop-select")).toBeVisible();
  await page.getByRole("button", { name: "設定", exact: true }).click();
  await page.getByRole("button",{name:"店舗に参加する",exact:true}).click();
  await page.getByPlaceholder("招待コード（英数字8桁）").fill("abcdef23");
  await page.getByText("招待を確認").click();
  await page.getByPlaceholder("表示名").fill("テスト店員");
  await page.getByRole("button", { name: "参加する", exact: true }).click();
  try {
    await expect(page.getByRole("status").filter({ hasText: "店舗を確認中…" })).toBeVisible({timeout:20000});
    await expect(page.locator('nav[aria-label="メインメニュー"]')).toHaveAttribute("inert", "");
    await expect(page.getByRole("button", { name: "店舗を選び直す" })).toHaveCount(0);
  } finally {
    firstRead.resolve();
  }
  await expect(page.locator(".shop-select")).toContainText("共同販売");
  await expect(page.getByText("店舗を確認中…")).toHaveCount(0);
  holdRead = true;
  const beforePull = reads;
  const client = await page.context().newCDPSession(page);
  const shop = await page.locator(".shop-select").boundingBox();
  const y = shop!.y + 20;
  try {
    await client.send("Input.dispatchTouchEvent", {
      type: "touchStart", touchPoints: [{ x: 320, y }],
    });
    await client.send("Input.dispatchTouchEvent", {
      type: "touchMove", touchPoints: [{ x: 320, y: y + 140 }],
    });
    await expect(page.locator(".pull-refresh")).toBeVisible();
    expect(reads).toBe(beforePull);
    await client.send("Input.dispatchTouchEvent", {
      type: "touchEnd", touchPoints: [],
    });
    await expect(page.locator(".pull-refresh")).toHaveAttribute("data-refreshing", "");
    await expect.poll(() => reads).toBeGreaterThan(beforePull);
  } finally {
    holdRead = false;
    pulledRead.resolve();
  }
  await expect(page.locator(".pull-refresh")).toHaveCSS("height", "0px");

  const afterPull = reads;
  await page.clock.fastForward(16000);
  expect(reads).toBe(afterPull);
  const nav = page.getByRole("navigation", { name: "メインメニュー" });
  await expect(nav.getByRole("button")).toHaveCount(5);
  for (const name of ["商品", "バーコード", "売上"])
    await expect(nav.getByRole("button", { name, exact: true })).toBeDisabled();
  await expect(nav.getByRole("button", { name: "設定" })).toBeEnabled();
  const register = nav.getByRole("button", { name: "レジ", exact: true });
  await expect(register).toBeEnabled();
  await page.evaluate(() => {
    sessionStorage.clear();
    localStorage.setItem("pos.tab", "3");
  });
  await page.reload();
  await expect(page.locator(".shop-select")).toContainText("共同販売");
  await expect(register).toHaveAttribute("aria-current", "true");
  const start = (await register.boundingBox())!;
  const end = (await nav.getByRole("button", { name: "売上" }).boundingBox())!;
  const touchY = start.y + start.height / 2;
  await client.send("Input.dispatchTouchEvent", {
    type: "touchStart", touchPoints: [{ x: start.x + start.width / 2, y: touchY }],
  });
  await client.send("Input.dispatchTouchEvent", {
    type: "touchMove", touchPoints: [{ x: end.x + end.width / 2, y: touchY }],
  });
  await client.send("Input.dispatchTouchEvent", {
    type: "touchEnd", touchPoints: [],
  });
  await expect(register).toHaveAttribute("aria-current", "true");
  await page.locator(".shop-select").click();
  await page.getByRole("button", { name: "店舗1", exact: true }).click();
  await expect(page.locator(".shop-select")).toContainText("店舗1");
  await expect(nav.getByRole("button", { name: "売上", exact: true })).toBeEnabled();
  await expect(nav.getByRole("button", { name: "売上", exact: true })).toHaveAttribute("aria-current", "true");
  expect(pageErrors).toEqual([]);
});

test("共有成功後だけ店舗を一本化し、旧版の共有元もIDで照合する", async ({
  page,
}) => {
  test.setTimeout(90000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const store = { id: crypto.randomUUID(), name: "店舗1", role: "owner", source: "" };
  let calls = 0;
  let data: unknown;
  await page.route("https://neglegere.com/api/pos", async (route) => {
    const { action, payload } = route.request().postDataJSON();
    const headers = { "access-control-allow-origin": "*" };
    if (action === "share") {
      calls++;
      if (calls === 1)
        return route.fulfill({ headers, status: 400, json: { error: "送信失敗" } });
      store.source = payload.source;
      data = payload.data;
      expect(payload.inventoryMovements).toEqual([expect.objectContaining({kind:"create",productName:"お茶",before:null,after:1,delta:null})]);
      expect(payload.data).not.toHaveProperty("inventoryMovements");
      return route.fulfill({ headers, json: { id: store.id } });
    }
    if (action === "logout") return route.fulfill({ headers, json: {} });
    if (action === "read")
      return route.fulfill({ headers, json: { role: "owner", version: 1, data } });
    return route.fulfill({ headers, json: {
      owner: true, inventoryManagement:true, stores: store.source ? [store] : [], members: [], invitations: [],
    } });
  });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await page.goto("/");
  await page.evaluate(() => localStorage.setItem("pos.session", "a".repeat(64)));
  await button("商品").click();
  await button("商品を登録").click();
  await page.getByLabel("商品名").fill("お茶");
  await page.getByLabel("価格（円）").fill("100");
  await button("保存する").click();
  await expect(page.getByText("在庫 1")).toBeVisible();
  await button("設定").click();
  await button("アカウント管理").click();
  const share = button("共有店舗に切り替える");
  const confirmation = page.getByRole("dialog", { name: "確認" });
  await expect(page.locator("html")).not.toHaveAttribute("data-pos-detail-slide", /.+/);
  await share.evaluate(el=>el.scrollIntoView({block:"center",behavior:"instant"}));
  await expect(share).toBeInViewport();
  await share.click();
  await expect(confirmation).toContainText("共有店舗に切り替えますか？");
  await expect(confirmation).not.toContainText("受領サイン");
  await confirmation.getByRole("button", { name: "キャンセル" }).click();
  expect(calls).toBe(0);
  await share.click();
  await confirmation.getByRole("button", { name: "続ける" }).click();
  await expect(page.getByText("送信失敗")).toBeVisible();
  await expect(share).toBeEnabled();
  await share.click();
  await confirmation.getByRole("button", { name: "続ける" }).click();
  const picker = page.locator(".shop-select");
  await expect(picker).toContainText("管理者");
  await picker.click();
  await expect(button("店舗1")).toHaveCount(0);
  await expect(button("店舗1 ・ 管理者")).toBeVisible();
  await page.getByRole("dialog",{name:"店舗を切り替える"}).getByRole("button",{name:"閉じる",exact:true}).click();
  await button("商品").click();
  await expect(page.getByText("お茶")).toBeVisible();
  await page.evaluate(() => {
    localStorage.removeItem("pos.archived.undefined.default");
    localStorage.removeItem("pos.remote");
    sessionStorage.clear();
  });
  await page.reload();
  await expect(picker).toContainText("管理者");
  expect(calls).toBe(2);
  await button("設定").click();
  await button("アカウント管理").click();
  await page.getByText("共有前のバックアップ（必要な場合のみ）", { exact:true }).click();
  const file = page.waitForEvent("download");
  await button("共有前のバックアップを保存").click();
  const backup = JSON.parse(await readFile(await (await file).path(), "utf8"));
  expect(backup.products[0].name).toBe("お茶");
  await button("ログアウト").click();
  await confirmation.getByRole("button", { name: "続ける" }).click();
  await expect(page.getByText("店舗を選択してください")).toBeVisible();
  await expect(page.getByText("共有前のバックアップ（必要な場合のみ）", { exact: true })).toHaveCount(0);
  await picker.click();
  await expect(button("店舗1")).toHaveCount(0);
  await expect(button("端末に店舗を追加")).toBeVisible();
  expect(errors).toEqual([]);
});

test("管理者ログインは確認ページを挟まずぽすへ戻る", async ({page, context}) => {
  let approved = false;
  let challenge = "";
  await context.route("https://neglegere.com/api/pos**", async (route) => {
    if (new URL(route.request().url()).pathname.endsWith("/approve")) {
      expect(route.request().method()).toBe("POST");
      expect(new URLSearchParams(route.request().postData()!).get("challenge")).toBe(challenge);
      approved = true;
      return route.fulfill({
        status: 303,
        headers: {location: new URL("/#login-complete", page.url()).href}
      });
    }
    const {action, payload} = route.request().postDataJSON();
    if(action === "begin") challenge = payload;
    const json = action === "account" ? {owner:true, stores:[], members:[], invitations:[]} :
      action === "exchange" ? approved ? {token: "a".repeat(64)} : {pending:true} : {};
    await route.fulfill({json,headers:{"access-control-allow-origin":"*"}});
  });
  await page.goto("/");
  await page.getByRole("button",{name:"設定",exact:true}).click();
  await page.getByRole("button",{name:"アカウント管理",exact:true}).click();
  const returned = page.waitForURL(url=>url.hash==="#login-complete");
  await page.getByRole("button",{name:"Googleで管理者ログイン"}).click();
  await returned;
  await expect.poll(()=>page.evaluate(()=>localStorage.getItem("pos.session"))).toBe("a".repeat(64));
  await page.getByRole("button",{name:"設定",exact:true}).click();
  await page.getByRole("button",{name:"アカウント管理",exact:true}).click();
  await expect(page.getByRole("button",{name:"ログアウト"})).toBeVisible();
});

test("旧招待リンクからiPhoneの追加手順を開ける", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "userAgent", { value: "iPhone" }));
  await page.goto("/invite");
  await expect(page).toHaveURL("/");
  await page.getByText("追加方法を見る").click();
  await expect(page.getByRole("dialog")).toContainText("共有をタップ");
  await page.getByText("あとで", { exact: true }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
});

test("通信エラー後に同じ共有店舗を読み込み直せる", async ({ page }) => {
  const store = { id: "retry-store", name: "再試行の店舗", role: "cashier" };
  let offline = true;
  await page.addInitScript((id) => {
    localStorage.setItem("pos.remote", id);
    localStorage.setItem("pos.session", "a".repeat(64));
  }, store.id);
  await page.route("https://neglegere.com/api/pos", async (route) => {
    if (offline) return route.abort("failed");
    const { action, store: requestedStore } = route.request().postDataJSON();
    expect(requestedStore).toBe(store.id);
    await route.fulfill({
      headers: { "access-control-allow-origin": "*" },
      json: action === "account"
        ? { owner: false, stores: [store], members: [], invitations: [] }
        : { role: store.role, version: 1, data: { products: [], sales: [], saleItems: [], categories: [], productImages: [], paymentQrs: [] } },
    });
  });
  await page.goto("/");
  await expect(page.getByRole("main").getByRole("alert")).toContainText("共有店舗に接続できませんでした");
  offline = false;
  await page.getByRole("button", { name: "もう一度読み込む" }).click();
  await expect(page.locator(".shop-select")).toContainText(store.name);
  await expect(page.getByRole("button", { name: "もう一度読み込む" })).toHaveCount(0);
});

test("共有店舗は初回描画からローディングを表示する", async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem("pos.remote", "shared-store"));
  await page.route("**/_next/static/**/*.js", (route) => route.abort());

  await page.goto("/");
  const initial = page.locator("main[data-shop-initial]");
  const overlay = page.locator(".loading-overlay[data-startup-initial]");
  await expect(overlay).toBeVisible();
  await expect(overlay).toHaveCSS("position", "fixed");
  await expect(overlay.locator(".pos-logo")).toBeVisible();
  await expect(overlay.locator(".pos-logo")).not.toHaveAttribute("data-skeleton-image",/.+/);
  await expect(overlay.getByRole("progressbar", { name: "処理の進捗" })).not.toHaveAttribute("aria-valuenow", /.+/);
  expect(await overlay.boundingBox()).toEqual({ x: 0, y: 0, ...page.viewportSize() });
  await expect(initial.getByText("QR・バーコードをスキャン", { exact: true })).toBeHidden();
});

test("共有店舗の管理者が名前変更と削除の確認を行える", async ({ page }) => {
  const id = crypto.randomUUID();
  await page.addInitScript((store) => {
    if (!localStorage.getItem("pos.pick")) localStorage.setItem("pos.remote", store);
    localStorage.setItem("pos.session", "a".repeat(64));
  }, id);
  const store = { id, name: "共有の本店", role: "owner" };
  let deleted = false;
  let deleteCalls = 0;
  let renameCalls = 0;
  const releaseFirstRename = Promise.withResolvers<void>();
  const releaseSecondRename = Promise.withResolvers<void>();
  await page.route("https://neglegere.com/api/pos", async (route) => {
    const { action, payload } = route.request().postDataJSON();
    let json: unknown = {};
    if (action === "account") {
      json = { owner: true, canManageStores: true, stores: deleted ? [] : [store], members: [], invitations: [] };
    } else if (action === "read") {
      json = { role: "owner", version: 1, data: {
        products: [], productImages: [], categories: [], sales: [], saleItems: [], paymentQrs: [],
      } };
    } else if (action === "renameStore") {
      renameCalls++;
      if (renameCalls === 1) {
        await releaseFirstRename.promise;
        return route.fulfill({
          status: 400,
          json: { error: "店舗名を保存できませんでした" },
          headers: { "access-control-allow-origin": "*" },
        });
      }
      await releaseSecondRename.promise;
      store.name = payload.name;
    } else if (action === "deleteStore") {
      expect(payload).toEqual({ name: "共有の新店舗", confirmed: true });
      deleteCalls++;
      deleted = true;
    } else {
      throw Error(action);
    }
    await route.fulfill({ json, headers: { "access-control-allow-origin": "*" } });
  });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await page.goto("/");
  await page.locator(".shop-select").click();
  await button("店舗管理").click();
  await page.getByLabel("店舗名", { exact: true }).fill("共有の新店舗");
  const saving = page.getByRole("status").filter({ hasText: "店舗を保存中…" });
  await button("店舗名を保存").click();
  try {
    await expect(saving).toBeVisible();
    await expect(page.locator(".loading-overlay:visible")).toHaveCount(1);
    await expect(saving.locator(".pos-logo")).toBeVisible();
    const progress = saving.getByRole("progressbar", { name: "処理の進捗" });
    await expect(progress).not.toHaveAttribute("aria-valuenow", /.+/);
    await expect(progress).toHaveAttribute("data-indeterminate", "");
    await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
    await expect(saving).toHaveCSS("background-color", "color(srgb 0.129412 0.109804 0.0941176 / 0.9)");
    await expect(progress.locator(".loading-fill")).toHaveCSS("animation-name", "none");
    await expect(page.locator("main")).toHaveAttribute("inert", "");
  } finally {
    releaseFirstRename.resolve();
  }
  await expect(saving).toHaveCount(0);
  await expect(page.getByText("店舗名を保存できませんでした")).toBeVisible();
  await button("店舗名を保存").click();
  try {
    await expect(saving).toBeVisible();
  } finally {
    releaseSecondRename.resolve();
  }
  await expect(saving).toHaveCount(0);
  await expect(page.locator(".shop-select")).toContainText("共有の新店舗");
  await page.locator(".shop-select").click();
  await button("店舗管理").click();
  const confirmation = page.getByRole("dialog", { name: "確認" });
  await button("店舗を削除").click();
  await confirmation.getByRole("button", { name: "キャンセル" }).click();
  expect(deleteCalls).toBe(0);
  await button("店舗を削除").click();
  await Promise.all([page.waitForNavigation(), confirmation.getByRole("button", { name: "続ける" }).click()]);
  await expect(page.locator(".shop-select")).toContainText("店舗1");
  expect(deleteCalls).toBe(1);
});

test("スタッフと招待を選択中の共有店舗だけに表示する", async ({ page }) => {
  test.setTimeout(120000);
  const stores = ["共有本店", "共有支店"].map((name) => ({
    id: crypto.randomUUID(), name, role: "owner",
  }));
  const [first, second] = stores;
  const members = stores.map((store, index) => ({
    staff: crypto.randomUUID(), store: store.id, role: "staff",
    name: index ? "支店スタッフ" : "本店スタッフ",
  }));
  const invitations = stores.map((store) => ({
    id: crypto.randomUUID(), targets: JSON.stringify({ [store.id]: "staff" }),
    expires: Date.now() + 1800000, consumed: 0, revoked: 0,
  }));
  const issued: unknown[] = [];
  await page.addInitScript(() => localStorage.setItem("pos.session", "a".repeat(64)));
  await page.route("https://neglegere.com/api/pos", async (route) => {
    const { action, payload, store } = route.request().postDataJSON();
    let json: unknown;
    if (action === "account") {
      json = { owner: true, stores, members, invitations };
    } else if (action === "read") {
      json = { role: "owner", version: 1, data: {
        products: [], productImages: [], categories: [], sales: [], saleItems: [], paymentQrs: [],
      } };
    } else if (action === "invite") {
      issued.push({ payload, store });
      json = { code: "ABCD2345", expires: Date.now() + 1800000 };
    } else {
      throw Error(action);
    }
    await route.fulfill({ json, headers: { "access-control-allow-origin": "*" } });
  });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  async function backFrom(title:string){
    await expect(page.getByRole("heading",{name:title,exact:true})).toBeVisible();
    await expect(page.locator("html")).not.toHaveAttribute("data-pos-detail-slide",/.+/);
    const back=button("戻る");
    await back.evaluate(el=>el.scrollIntoView({block:"center",behavior:"instant"}));
    await expect(back).toBeInViewport();await back.click();
  }
  const management = page.locator("section").filter({
    has: page.getByRole("heading", { name: "スタッフ・招待", exact: true }),
  });
  await page.goto("/");
  await button("設定").click();
  await button("アカウント管理").click();
  await expect(button("共有店舗に切り替える")).toBeVisible();
  await backFrom("アカウント管理");
  await expect(management).toHaveCount(0);

  for (const store of [first, second]) {
    await page.locator(".shop-select").click();
    await button(`${store.name} ・ 管理者`).click();
    await expect(page.locator(".shop-select")).toContainText(store.name);
    await button("設定").click();
    await button("スタッフ・招待").click();
    const own = members.find((member) => member.store === store.id)!;
    const other = members.find((member) => member.store !== store.id)!;
    await management.getByRole("button", { name: /スタッフ一覧/ }).click();
    await expect(page.getByRole("button", { name: new RegExp(own.name) })).toBeVisible();
    await expect(page.getByRole("button", { name: new RegExp(other.name) })).toHaveCount(0);
    await backFrom("スタッフ一覧");
    await expect(management.getByRole("button", { name: "再発行", exact: true })).toHaveCount(1);
    await management.getByRole("button", {name:/すべて見る/}).click();
    await expect(page.getByRole("button", {name:"再発行",exact:true})).toHaveCount(1);
    await backFrom("招待履歴");
  }

  await management.getByRole("radio",{name:/レジのみ/}).check();
  await button("招待を発行").click();
  await expect(page.getByAltText("招待QRコード")).toBeVisible();
  expect(issued).toEqual([{ store: second.id, payload: { targets: { [second.id]: "cashier" } } }]);
});

test("AndroidのWeb版からインストールを開始できる", async ({ browser, baseURL }) => {
  const page = await browser.newPage({
    baseURL,
    userAgent: "Mozilla/5.0 (Linux; Android 14) Chrome/131.0.0.0 Mobile Safari/537.36",
  });
  try {
    await page.goto("/");
    const banner = page.getByRole("button", { name: "インストール", exact: true });
    await page.evaluate(() => {
      delete window.posInstallPrompt;
      window.dispatchEvent(new Event("posinstallpromptchange"));
    });
    await banner.click();
    await expect(page.getByText(/直接インストールできない場合/)).toBeVisible();
    const install = page.getByRole("button", { name: "アプリをインストール" });
    await expect(install).toBeVisible();
    await page.getByText("iPhone (Safari)").click();
    await expect(install).toHaveCount(0);
    await page.getByText("Android (Chrome)").click();
    await page.evaluate(() => {
      delete window.posInstallPrompt;
      window.dispatchEvent(new Event("posinstallpromptchange"));
    });
    await install.click();
    await expect(page.getByText(/直接インストールできない場合/)).toBeVisible();
    const intercepted = await page.evaluate(() => {
      const event = new Event("beforeinstallprompt", { cancelable: true });
      Object.assign(event, {
        prompt: async () => document.documentElement.setAttribute("data-install-prompted", ""),
      });
      return !window.dispatchEvent(event);
    });
    expect(intercepted).toBe(true);
    await page.getByRole("button", { name: "あとで" }).click();
    await banner.click();
    await expect(page.locator("html")).toHaveAttribute("data-install-prompted", "");
    await expect(install).toHaveCount(0);
  } finally {
    await page.close();
  }
});

test("値引き済みの会計を部分返品し、残りの数量と在庫を確認できる", async ({ page }) => {
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await page.clock.setFixedTime(new Date("2026-12-19T03:00:00Z"));
  await page.goto("/");
  await button("商品").click();
  await button("商品を登録").click();
  await page.getByLabel("商品名").fill("ケーブル");
  await page.getByLabel("価格（円）").fill("500");
  await page.getByLabel("在庫数").fill("3");
  await button("保存する").click();
  await button("レジ").click();
  await button("商品一覧から追加").click();
  await selectRegisterPickerProduct(page,"ケーブル");
  await button("増やす").click();
  await button("会計へ進む").click();
  await button("会計金額を変更").click();
  await page.getByLabel("変更後の会計金額").fill("999");
  await button("変更を反映").click();
  await page.getByLabel("お預かり").fill("1000");
  await button("会計を完了").click();
  await expect(page.getByText(/会計完了/)).toBeVisible();
  await page.clock.setFixedTime(new Date("2026-12-21T03:00:00Z"));
  await button("売上").click();
  await page.locator("summary").filter({ hasText: "¥999" }).click();
  await button("商品を返品").click();
  await expect(button("返品内容を確認")).toBeDisabled();
  await button("ケーブルの返品数量を増やす").click();
  await button("返品内容を確認").click();
  const returnDate = page.getByLabel("返品日", { exact: true });
  await expect(returnDate).toHaveValue("2026-12-21");
  await expect(returnDate).toHaveAttribute("min", "2026-12-19");
  await expect(returnDate).toHaveAttribute("max", "2026-12-21");
  await returnDate.fill("2026-12-20");
  await expect(page.getByRole("checkbox", { name: "在庫に戻す" })).toBeChecked();
  await button("¥499の返品を確定").click();
  await expect(page.getByText("一部返品済み")).toBeVisible();
  await expect(page.getByText("返金 ¥499")).toBeVisible();
  await expect(page.getByText("返品日 2026/12/20")).toBeVisible();
  await button("商品を返品").click();
  await expect(page.getByText("購入 2点 ・ 返品済み 1点")).toBeVisible();
  await button("ケーブルの返品数量を増やす").click();
  await expect(button("ケーブルの返品数量を増やす")).toBeDisabled();
  await button("返品内容を確認").click();
  await page.getByRole("checkbox", { name: "在庫に戻す" }).uncheck();
  await button("¥500の返品を確定").click();
  await expect(page.getByText("返金 ¥500")).toBeVisible();
  await expect(button("商品を返品")).toHaveCount(0);
  await button("返品を取り消す").first().click();
  await page.getByRole("dialog", { name: "確認" }).getByRole("button", { name: "続ける" }).click();
  await expect(page.getByText(/返品取消済み/)).toBeVisible();
  await expect(button("返品を取り消す")).toHaveCount(1);
  await button("商品を返品").click();
  await expect(page.getByText("購入 2点 ・ 返品済み 1点")).toBeVisible();
  await button("商品").click();
  await expect(page.getByText("在庫 1")).toBeVisible();
});

test("選択中の店舗を複製して商品と在庫を引き継げる", async ({page}) => {
  const button = (name: string) => page.getByRole("button", {name, exact: true});
  await page.goto("/");
  await button("商品").click();
  await button("商品を登録").click();
  await page.getByLabel("商品名", {exact: true}).fill("りんご");
  await page.getByLabel("価格（円）").fill("150");
  await page.getByLabel("在庫数").fill("8");
  await button("保存する").click();
  await expect(page.getByText("在庫 8")).toBeVisible();
  await page.locator(".shop-select").click();
  await button("店舗管理").click();
  await button("店舗を追加").click();
  await expect(page.getByRole("heading", { name: "店舗を追加", exact: true })).toBeVisible();
  await page.getByLabel("店舗名", {exact: true}).fill("支店");
  await page.getByLabel("「店舗1」を複製する").check();
  await Promise.all([page.waitForNavigation(), button("追加して切り替え").click()]);
  await page.getByRole("dialog",{name:"はじめてガイド"}).getByRole("button",{name:"スキップ",exact:true}).click({timeout:20000});
  await expect(page.locator(".shop-select span")).toHaveText("支店");
  await button("商品").click();
  await expect(page.getByText("りんご", {exact: true})).toBeVisible();
  await expect(page.getByText("在庫 8")).toBeVisible();
});

test("設定でテーマを切り替え、再読み込み後も保持する", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  const root = page.locator("html");
  await expect(root).toHaveCSS("color-scheme", "dark");
  await page.getByRole("button", { name: "設定", exact: true }).click();
  await page.getByRole("button",{name:"画面テーマ",exact:true}).click();
  const theme = (name: string) => page.getByRole("radio", { name, exact: true });
  await page.getByRole("radiogroup", { name: "画面テーマ" }).getByText("ライト", { exact: true }).click();
  await expect(root).toHaveAttribute("data-theme", "light");
  await page.reload();
  await expect(page.getByRole("button",{name:"画面テーマ",exact:true})).toContainText("ライト");
  await page.getByRole("button",{name:"画面テーマ",exact:true}).click();
  await expect(theme("ライト")).toBeChecked();
  await expect(root).toHaveAttribute("data-theme", "light");
  await page.getByRole("radiogroup", { name: "画面テーマ" }).getByText("ダーク", { exact: true }).click();
  await page.emulateMedia({ colorScheme: "light" });
  await expect(root).toHaveCSS("color-scheme", "dark");
  await page.getByRole("radiogroup", { name: "画面テーマ" }).getByText("自動", { exact: true }).click();
  await expect(root).toHaveAttribute("data-theme", "light");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(root).toHaveCSS("color-scheme", "dark");
});

test("店舗切替の背景を押すと閉じ、背後を誤操作しない", async ({ page }) => {
  await page.goto("/");
  await page.locator(".shop-select").click();
  const menu=page.getByRole("dialog",{name:"店舗を切り替える"});
  await expect(menu).toBeVisible();
  await page.mouse.click(10,10);
  await expect(menu).toBeHidden();
  await page.getByRole("button",{name:"設定",exact:true}).click();
  await page.locator(".shop-select").click();
  await expect(menu).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await page.getByRole("button",{name:"画面テーマ",exact:true}).click();
  await expect(page.getByRole("heading",{name:"画面テーマ",exact:true})).toBeVisible();
});

test("PC幅でもレジと下部メニューをモバイル幅の1カラムで表示する", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  const main = page.locator("main");
  const layout = main.locator(".split");
  await expect(layout).toBeVisible();
  expect(await layout.evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(" "))).toHaveLength(1);
  const mainRect = (await main.boundingBox())!;
  const navRect = (await page.getByRole("navigation", { name: "メインメニュー" }).boundingBox())!;
  expect(mainRect.width).toBe(510);
  expect(mainRect.x).toBe(385);
  expect(navRect.width).toBe(mainRect.width);
  expect(navRect.x).toBe(mainRect.x);
});

test("印刷用の商品選択は初期フォーカスを目立たせず、横スワイプで戻っても検索・枚数を保持する", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await page.addInitScript(() => Object.defineProperty(navigator, "standalone", { value: true }));
  await page.goto("/");
  await page.getByRole("button", { name: "商品", exact: true }).click();
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open("neglegere-pos");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const transaction = open.result.transaction("products", "readwrite");
      transaction.oncomplete = () => {
        open.result.close();
        resolve();
      };
      transaction.onabort = () => reject(transaction.error);
      for (let index = 1; index <= 25; index++) {
        transaction.objectStore("products").add({
          id: "P" + String(index).padStart(16, "0"),
          name: "試験商品" + index,
          stock: 1,
          category: "",
          price: 100,
          taxRate: 10,
          updatedAt: index,
          createdAt: index,
        });
      }
    };
  }));
  await page.reload();
  await page.getByRole("button", { name: "バーコード", exact: true }).click();
  await page.getByRole("button", { name: "印刷する商品を選ぶ", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "印刷する商品" });
  const anchor = dialog.locator(".print-picker-controls");
  const heading = dialog.getByRole("heading", { name: "印刷する商品" });
  const opener = page.getByRole("button", { name: "印刷する商品を選ぶ", exact: true });
  const back = dialog.getByRole("button", { name: "戻る", exact: true });
  await expect(anchor).toBeFocused();
  await expect(anchor).toHaveCSS("outline-style", "none");
  await expect(heading).not.toBeFocused();
  await expect(heading).not.toHaveAttribute("tabindex", /.+/);
  await expect(dialog.getByRole("searchbox")).not.toBeFocused();
  await expect(dialog.getByText("0商品を選択中・0枚", { exact: true })).toBeVisible();
  // The static autofocus target is not a Tab stop. Keyboard users still
  // receive focus on the actual controls and Escape closes the native modal.
  await page.keyboard.press("Tab");
  await expect(back).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await opener.click();
  await expect(anchor).toBeFocused();
  await back.click();
  await expect(dialog).toBeHidden();
  await expect(page.locator("main fieldset").getByText("0商品を選択中・0枚", { exact: true })).toBeVisible();
  await opener.click();
  await expect(dialog.getByRole("spinbutton")).toHaveCount(20);
  await dialog.getByLabel("試験商品25の枚数", { exact: true }).fill("3");
  await dialog.getByRole("button", { name: "次へ" }).click();
  await expect(dialog.getByRole("spinbutton")).toHaveCount(5);
  await dialog.getByLabel("試験商品1の枚数", { exact: true }).fill("2");
  const search = dialog.getByRole("searchbox", { name: "商品検索" });
  await search.fill("試験商品25");
  await expect(dialog.getByRole("spinbutton")).toHaveCount(1);
  await expect(dialog.getByLabel("試験商品25の枚数")).toHaveValue("3");
  await search.fill("");
  await expect(dialog.getByRole("spinbutton")).toHaveCount(20);
  await finishSearch(dialog);
  await dialog.getByRole("button", { name: /^選択済み（/ }).click();
  await expect(dialog.getByRole("spinbutton")).toHaveCount(2);
  await expect(dialog.getByLabel("試験商品1の枚数", { exact: true })).toHaveValue("2");
  const client = await page.context().newCDPSession(page);
  async function swipe(x: number, y: number, endX: number, endY: number) {
    await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: endX, y: endY }] });
    await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  }
  const box = (await dialog.boundingBox())!;
  const edgeX = box.x + 6;
  const startY = box.y + 180;
  await swipe(edgeX, startY, edgeX + 18, startY);
  await expect(dialog).toBeVisible(); // short gesture
  await swipe(edgeX, startY, edgeX + 5, startY + 140);
  await expect(dialog).toBeVisible(); // vertical scrolling
  await swipe(box.x + 250, startY, box.x + 105, startY);
  await expect(dialog).toBeVisible(); // leftward motion is not Back
  await search.fill("試験商品");
  await expect(dialog).toHaveAttribute("data-search-focus","");
  await search.evaluate(el=>(el as HTMLInputElement).setSelectionRange(0,4));
  const searchBox = (await search.boundingBox())!;
  await swipe(searchBox.x + 4, searchBox.y + searchBox.height / 2, searchBox.x + 145, searchBox.y + searchBox.height / 2);
  await expect(dialog).toBeVisible(); // actual text selection remains protected
  await expect(dialog).toHaveAttribute("data-search-focus","");
  await expect(search).toHaveValue("試験商品");
  await search.evaluate(el=>(el as HTMLInputElement).setSelectionRange(4,4));
  await swipe(searchBox.x + 4, searchBox.y + searchBox.height / 2, searchBox.x + 145, searchBox.y + searchBox.height / 2);
  await expect(dialog).toBeVisible(); // deliberate input flick closes the search, not the picker
  await expect(dialog).not.toHaveAttribute("data-search-focus",/.*/);
  await expect(search).toHaveValue("試験商品");
  await search.fill("");
  await finishSearch(dialog);
  // A real right-side swipe on the picker heading also returns while
  // preserving the chosen counts. Do not scroll or tap a quantity control.
  const headingBox=(await dialog.locator(".print-picker-heading").boundingBox())!;
  await swipe(box.x+box.width*.57,headingBox.y+headingBox.height/2,box.x+box.width-8,headingBox.y+headingBox.height/2);
  await expect(dialog).toBeHidden();
  await expect(page.locator("main fieldset").getByText("2商品を選択中・5枚")).toBeVisible();
  await opener.click();
  await expect(dialog).toBeVisible();
  const results = (await dialog.locator(".print-picker-results").boundingBox())!;
  const x = results.x + 6;
  const y = results.y + Math.min(20, results.height / 2);
  const telemetry = await dialog.evaluate((node, point) => {
    const events: string[] = [];
    for (const name of ["pointerdown", "pointermove", "pointerup", "pointercancel", "gotpointercapture", "lostpointercapture"])
      node.addEventListener(name, (e) => {
        const event = e as PointerEvent;
        events.push([name, (event.target as HTMLElement).tagName, (event.target as HTMLElement).className, event.pointerType, event.isPrimary, event.clientX, event.clientY].join(" "));
      }, { capture: true });
    (node as HTMLDialogElement & { swipeTestEvents?: string[] }).swipeTestEvents = events;
    const hit = document.elementFromPoint(point.x, point.y);
    return {
      standalone: document.documentElement.hasAttribute("data-ios-standalone"),
      hit: hit?.className,
      touchAction: hit ? getComputedStyle(hit).touchAction : "",
      selected: window.getSelection()?.toString(),
      dialogRect: node.getBoundingClientRect().toJSON(),
    };
  }, { x, y });
  expect(telemetry.standalone).toBe(true);
  expect(telemetry.hit?.split(" ")).toContain("print-picker-results");
  expect(telemetry.touchAction).toBe("pan-y");
  await swipe(x, y, x + 145, y + 3);
  try {
    await expect(dialog).toBeHidden();
  } catch (error) {
    console.log("print swipe diagnostic", telemetry, await dialog.evaluate((node) =>
      (node as HTMLDialogElement & { swipeTestEvents?: string[] }).swipeTestEvents));
    throw error;
  }
  await expect(page.locator("main fieldset").getByText("2商品を選択中・5枚")).toBeVisible();
  await opener.click();
  await expect(anchor).toBeFocused();
  await expect(dialog.getByText("2商品を選択中・5枚", { exact: true })).toBeVisible();
  await back.click();
  await expect(dialog).toBeHidden();
  await expect(page.locator("main fieldset").getByText("2商品を選択中・5枚")).toBeVisible();
  await opener.click();
  await dialog.getByRole("button", { name: "決定" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator("main fieldset").getByText("2商品を選択中・5枚")).toBeVisible();
});

test("レジ締めの営業開始・現金照合・再起動・店舗切替", async ({ page, context },info) => {
  test.setTimeout(120000);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await page.goto("/");
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await context.setOffline(true);
  await button("商品").click();
  await button("商品を登録").click();
  await page.getByLabel("商品名").fill("締めテスト");
  await page.getByLabel("価格（円）").fill("150");
  await page.getByLabel("在庫数", { exact: true }).fill("5");
  await button("保存する").click();
  await button("売上").click();
  await page.getByRole("button", { name: /レジ締め.*未実施/ }).click();
  await expect(page.getByRole("heading",{name:"レジ締め",exact:true})).toBeVisible();
  await expect(page.locator("html")).not.toHaveAttribute("data-pos-detail-slide",/.+/);
  await page.getByLabel("担当者名").fill("店長");
  await page.getByLabel("お釣り用の現金（円）").fill("5000");
  await button("営業開始").click();
  await expect(page.getByText("営業を開始しました")).toBeVisible();
  await button("レジ").click();
  await button("商品一覧から追加").click();
  await selectRegisterPickerProduct(page,"締めテスト");
  await button("会計へ進む").click();
  await page.getByLabel("お預かり").fill("200");
  await button("会計を完了").click();
  await expect(page.getByText(/会計完了/)).toBeVisible();
  await button("売上").click();
  await page.getByRole("button", { name: /レジ締め.*営業中/ }).click();
  await page.getByLabel("担当者名").fill("店長");
  await page.getByLabel("金額（円）", { exact: true }).fill("100");
  await button("入出金を登録").click();
  await expect(page.getByText("入出金を登録しました")).toBeVisible();
  await page.getByLabel("実際の現金残高（円）").fill("5240");
  await expect(page.getByText("¥-10", { exact: true })).toBeVisible();
  await button("レジ締めを確定する").click();
  const closeReview=page.getByRole("dialog", { name: "確認" });
  await expect(closeReview).toContainText("計算上の現金");
  await expect(closeReview).toContainText("¥5,250");
  await expect(closeReview).toContainText("¥5,240");
  await expect(closeReview).toContainText("¥-10");
  await page.screenshot({path:info.outputPath("cash-close-review.png"),animations:"disabled"});
  await closeReview.getByRole("button",{name:"戻って修正"}).click();
  await expect(closeReview).toBeHidden();
  await expect(page.getByLabel("実際の現金残高（円）")).toHaveValue("5240");
  await button("レジ締めを確定する").click();
  await closeReview.getByRole("button", { name: "レジ締めを確定する" }).click();
  await expect(page.getByText("レジ締めが完了しました")).toBeVisible();
  await page.reload();
  await button("売上").click();
  await page.getByRole("button", { name: /レジ締め.*締め済み/ }).click();
  await expect(page.getByText(/過不足 ¥-10/)).toBeVisible();
  await page.locator(".shop-select").click();
  await button("店舗管理").click();
  await button("店舗を追加").click();
  await expect(page.getByRole("heading", { name: "店舗を追加", exact: true })).toBeVisible();
  await page.getByLabel("店舗名", { exact: true }).fill("別店舗");
  await Promise.all([page.waitForNavigation(), button("追加して切り替え").click()]);
  await page.getByRole("dialog",{name:"はじめてガイド"}).getByRole("button",{name:"スキップ",exact:true}).click({timeout:20000});
  await button("売上").click();
  await page.getByRole("button", { name: /レジ締め.*未実施/ }).click();
  await expect(page.getByText(/過不足 ¥-10/)).toHaveCount(0);
});

test("商品登録のJANスキャンで候補を入力し、同じコードをレジで照合", async ({ page }) => {
  const code = "4902102072618";
  const { image } = await writeBarcode(code, { format: "EAN13", scale: 5, addQuietZones: true });
  if (!image) throw new Error("barcode fixture was not generated");
  const buffer = Buffer.from(await image.arrayBuffer());
  let masterRequests = 0;
  await page.route("https://opendata.neglegere.com/v1/**", (route) => {
    masterRequests++;
    return route.request().url().includes("/open-facts-jan/by-key/" + code)
      ? route.fulfill({ json: [{ code, product_name: "コカ・コーラ" }], headers: { "Access-Control-Allow-Origin": "*" } })
      : route.fulfill({ status: 404, headers: { "Access-Control-Allow-Origin": "*" } });
  });
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const c = document.createElement("canvas");
      c.width = 480;
      c.height = 360;
      const ctx = c.getContext("2d")!;
      ctx.fillStyle = "white";
      ctx.fillRect(0, 0, 480, 360);
      return c.captureStream(15);
    };
  });
  await page.goto("/");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("商品").click();
  await button("商品を登録").click();
  await page.getByRole("button", { name: /コードをスキャン/ }).click();
  const camera = page.locator(".scanner[data-full=true]");
  await expect(camera).toBeVisible();
  await camera.locator("input[type=file]").setInputFiles({ name: "jan.png", mimeType: "image/png", buffer });
  await expect(page.getByLabel("商品名", { exact: true })).toHaveValue("コカ・コーラ");
  await expect(page.getByLabel("価格（円）")).toHaveValue("");
  await page.getByLabel("価格（円）").fill("150");
  await button("保存する").click();
  const registrationRequests = masterRequests;
  await button("レジ").click();
  await button("QR・バーコードをスキャン").click();
  await page.locator(".scanner[data-full=true] input[type=file]").setInputFiles({ name: "jan.png", mimeType: "image/png", buffer });
  await expect(page.getByRole("dialog", { name: "スキャン結果" })).toContainText("コカ・コーラ");
  expect(masterRequests).toBe(registrationRequests);
  await button("カートに入れる").click();
  await expect(button("カートを見る")).toBeVisible();
});

test("未登録の商品バーコードから新規登録へ移動し、カート・閉じる・店舗コードを保持する", async ({ page, context }) => {
  const globalCode = "4902102072618", localCode = "2910082603601";
  const fixture = async (code: string) => {
    const { image } = await writeBarcode(code, { format: "EAN13", scale: 5, addQuietZones: true });
    if (!image) throw Error("barcode fixture failed");
    return Buffer.from(await image.arrayBuffer());
  };
  const globalImage = await fixture(globalCode), localImage = await fixture(localCode);
  let requests = 0, masterStarts = 0;
  await page.route("https://opendata.neglegere.com/v1/**", route => {
    requests++;
    if (route.request().url().includes("/open-facts-jan/by-key/" + globalCode)) masterStarts++;
    return route.fulfill({ status: 404, headers: { "Access-Control-Allow-Origin": "*" } });
  });
  await page.addInitScript(localCode => {
    navigator.mediaDevices.getUserMedia = async () => {
      const c = document.createElement("canvas"); c.width = 960; c.height = 720;
      const ctx = c.getContext("2d")!; ctx.fillStyle = "white"; ctx.fillRect(0, 0, 960, 720);
      const stream = c.captureStream(15);
      const timer = setInterval(() => { if (stream.active) ctx.fillRect(0, 0, 960, 720); else clearInterval(timer); }, 60);
      return stream;
    };
    // The real reader decodes the photo fixtures; inject only the live
    // reader's result to precisely cover the camera handoff branch.
    const NativeWorker = window.Worker;
    window.Worker = new Proxy(NativeWorker, {
      construct(target, args) {
        if (String(args[0]) !== "/reader.js" || document.body.dataset.unregisteredLive !== "yes")
          return Reflect.construct(target, args);
        return new class {
          onmessage?: (event: { data: { code: string; format: string; ms: number } }) => void;
          postMessage() { queueMicrotask(() => this.onmessage?.({ data: { code: localCode, format: "EAN13", ms: 0 } })); }
          terminate() {}
        }();
      },
    });
  }, localCode);
  await page.goto("/");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("商品").click();
  await button("商品を登録").click();
  await page.getByLabel("商品名", { exact: true }).fill("既存商品");
  await page.getByLabel("価格（円）").fill("150");
  const knownQr = (await page.getByAltText("商品QR").getAttribute("src"))!;
  await button("保存する").click();
  await button("レジ").click();
  await button("QR・バーコードをスキャン").click();
  const camera = page.locator(".scanner[data-full=true]"), photo = camera.locator("input[type=file]");
  const result = page.getByRole("dialog", { name: "スキャン結果" });
  const registerHelp = result.getByRole("button", { name: "商品を登録し忘れていませんか？" });
  await photo.setInputFiles({ name: "known.png", mimeType: "image/png", buffer: Buffer.from(knownQr.split(",")[1], "base64") });
  await expect(result).toContainText("既存商品");
  await expect(registerHelp).toHaveCount(0);
  await button("カートに入れる").click();
  await expect(button("カートを見る")).toBeVisible();
  await photo.setInputFiles({ name: "url.png", mimeType: "image/png", buffer: await QR.toBuffer("https://example.com/") });
  await expect(result).toContainText("未登録の商品コードです");
  await expect(registerHelp).toHaveCount(0);
  await button("閉じる").click();
  await expect(result).toHaveCount(0);
  await expect(camera).toBeVisible();
  await photo.setInputFiles({ name: "new.png", mimeType: "image/png", buffer: globalImage });
  await expect(result).toContainText("別のコードで再度お試しください");
  await expect(registerHelp).toBeVisible();
  expect((await registerHelp.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await expect(registerHelp).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  expect(requests).toBe(0);
  await button("閉じる").click();
  await expect(result).toHaveCount(0);
  await expect(camera).toBeVisible();
  await photo.setInputFiles({ name: "new2.png", mimeType: "image/png", buffer: globalImage });
  await expect(registerHelp).toBeVisible();
  await registerHelp.click();
  await expect(camera).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "新規商品" })).toBeVisible();
  await expect(page.locator(".registrationScanner")).toContainText(globalCode);
  await expect(page.getByRole("link", { name: globalCode + " で検索" })).toBeVisible();
  expect(masterStarts).toBe(1);
  const normalRequests = requests;
  await button("戻る").click();
  await expect(page.getByRole("heading", { name: "新規商品" })).toHaveCount(0);
  await button("レジ").click();
  await expect(page.getByRole("region", { name: "カート" })).toContainText("既存商品");
  await page.evaluate(() => { document.body.dataset.unregisteredLive = "yes"; });
  await button("QR・バーコードをスキャン").click();
  await expect(registerHelp).toBeVisible();
  await page.evaluate(() => { delete document.body.dataset.unregisteredLive; });
  await registerHelp.click();
  await expect(page.locator(".registrationScanner")).toContainText(localCode);
  await expect(page.getByText("店舗独自のバーコード等は商品名を手入力してください。")).toBeVisible();
  expect(requests).toBe(normalRequests);
  await expect(page.getByLabel("商品名", { exact: true })).toHaveValue("");
  await button("戻る").click();
  // A local store can still register manually while disconnected. If the
  // selected store changes after the warning, the old scan cannot open a draft.
  await button("レジ").click();
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await context.setOffline(true);
  await button("QR・バーコードをスキャン").click();
  await photo.setInputFiles({ name: "rcn.png", mimeType: "image/png", buffer: localImage });
  await expect(registerHelp).toBeVisible();
  await page.evaluate(() => localStorage.setItem("pos.remote", "another-store"));
  await registerHelp.click();
  await expect(registerHelp).toHaveCount(0);
  await expect(camera).toBeVisible();
  await expect(page.getByRole("heading", { name: "新規商品" })).toHaveCount(0);
});

test("共有店舗の未登録コード導線は管理権限と接続中の対応APIを要求する", async ({ page, context }) => {
  test.setTimeout(120000);
  const id = crypto.randomUUID();
  let disconnected=false;
  let role: "owner" | "cashier" = "owner", supports = true;
  const code = "4902102072618";
  const { image } = await writeBarcode(code, { format: "EAN13", scale: 5, addQuietZones: true });
  if (!image) throw Error("barcode fixture failed");
  const buffer = Buffer.from(await image.arrayBuffer());
  await page.addInitScript(id => {
    localStorage.setItem("pos.remote", id);
    localStorage.setItem("pos.session", "a".repeat(64));
    navigator.mediaDevices.getUserMedia = async () => {
      const c = document.createElement("canvas"); c.width = 480; c.height = 360;
      c.getContext("2d")!.fillRect(0, 0, 480, 360);
      return c.captureStream(15);
    };
  }, id);
  await page.route("https://neglegere.com/api/pos", async route => {
    if(disconnected)return route.abort();
    const { action } = route.request().postDataJSON();
    const store = { id, name: "商品登録権限テスト", role };
    let json: unknown;
    if (action === "account") json = { owner: role === "owner", productScanCodes: supports, offlineCheckout: true, stores: [store], members: [], invitations: [] };
    else if (action === "read") json = {
      role, version: 1,
      offlineGrant: { actor: "test", issuedAt: Date.now(), expiresAt: Date.now() + 600000, proofs: {} },
      data: { products: [], sales: [], saleItems: [], categories: [], productImages: [], paymentQrs: [], cashSessions: [], cashMovements: [] },
    };
    else throw Error("Unexpected mutation: " + action);
    await route.fulfill({ json, headers: { "Access-Control-Allow-Origin": "*" } });
  });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const scanner = page.locator(".scanner[data-full=true]");
  const result = page.getByRole("dialog", { name: "スキャン結果" });
  const link = result.getByRole("button", { name: "商品を登録し忘れていませんか？" });
  async function scan() {
    await expect(page.locator(".shop-select")).toContainText("商品登録権限テスト");
    await button("レジ").click();
    await button("QR・バーコードをスキャン").click();
    await scanner.locator("input[type=file]").setInputFiles({ name: "jan.png", mimeType: "image/png", buffer });
    await expect(result).toContainText("未登録の商品コードです");
  }
  async function close() {
    await button("閉じる").click();
    await scanner.getByRole("button", { name: "戻る" }).click();
    await expect(scanner).toHaveCount(0);
  }
  await page.goto("/");
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await scan();
  await expect(link).toBeVisible();
  await close();
  // A fulfilled Playwright route can mask network loss; explicitly abort
  // the mocked transport as well as toggling the browser offline.
  disconnected=true;
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByText("オフライン（会計のみ）")).toBeVisible({timeout:20000});
  await scan();
  await expect(link).toHaveCount(0);
  await close();
  disconnected=false;
  await context.setOffline(false);
  role = "cashier";
  await page.reload();
  await expect(button("商品")).toBeDisabled();
  await scan();
  await expect(link).toHaveCount(0);
  await close();
  role = "owner"; supports = false;
  await page.reload();
  await scan();
  await expect(link).toHaveCount(0);
  await close();
});

function instrumentScanAudio() {
  const events: { frequency?: number; at: number; closed?: boolean }[] = [];
  Object.assign(window, { scanAudioEvents: events });
  const start = OscillatorNode.prototype.start;
  OscillatorNode.prototype.start = function (when) {
    events.push({ frequency: this.frequency.value, at: performance.now() });
    return start.call(this, when);
  };
  const close = AudioContext.prototype.close;
  AudioContext.prototype.close = function () {
    events.push({ closed: true, at: performance.now() });
    return close.call(this);
  };
}
type ScanAudioEvents = { scanAudioEvents: { frequency?: number; at: number; closed?: boolean }[] };

test("登録バーコード・Google検索・店舗独自コード・成功音", async ({ page, context }) => {
  await page.addInitScript(instrumentScanAudio);
  const audioEvents = () => page.evaluate(() => (window as unknown as ScanAudioEvents).scanAudioEvents);
  let requests = 0;
  const releaseMaster = Promise.withResolvers<void>();
  const googleRequests: string[] = [];
  await context.route(/^https:\/\/www\.google\.com\//, route => {
    googleRequests.push(route.request().url());
    return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8",
      body: '<!doctype html><meta charset="utf-8"><title>JAN search test</title><h1>JAN search test</h1>' });
  });
  const googleSearchRequests = () => googleRequests.filter(url => new URL(url).pathname === "/search");
  await page.route("https://opendata.neglegere.com/v1/**", async route => {
    requests++;
    await releaseMaster.promise;
    return route.fulfill({ status: 404, headers: { "Access-Control-Allow-Origin": "*" } });
  });
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const canvas = document.createElement("canvas");
      canvas.width = 480;
      canvas.height = 360;
      canvas.getContext("2d")!.fillRect(0, 0, 480, 360);
      return canvas.captureStream(15);
    };
  });
  const barcode = async (code: string, format: "EAN8" | "EAN13" | "UPCA" | "UPCE") => {
    const { image } = await writeBarcode(code, { format, scale: 5, addQuietZones: true });
    if (!image) throw new Error("barcode fixture was not generated");
    return Buffer.from(await image.arrayBuffer());
  };
  await page.goto("/");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("商品").click();
  await button("商品を登録").click();
  const google = page.getByRole("link", { name: /^\d+ で検索$/ });
  await expect(google).toHaveCount(0);
  await page.getByLabel("商品名", { exact: true }).fill("手入力の商品");
  await page.getByRole("button", { name: /商品バーコードをスキャン/ }).click();
  const camera = page.locator(".scanner[data-full=true]");
  const photo = camera.locator("input[type=file]");
  const notice = camera.locator(".scanNotice");
  await expect(camera.locator(".searchFrame")).toHaveCount(1);
  await expect(camera.locator(".checkoutAim")).toHaveCount(0);
  await expect(camera.locator(".target")).toHaveCSS("aspect-ratio", "1.55 / 1");
  const invalid = "有効な商品バーコードのみ登録できます";
  await photo.setInputFiles({ name: "url.png", mimeType: "image/png", buffer: await QR.toBuffer("https://www.elleair.jp/") });
  await expect(notice).toHaveText(invalid);
  await expect(camera).toBeVisible();
  expect(requests).toBe(0);
  expect(googleRequests).toHaveLength(0);
  expect((await audioEvents()).filter(event => event.frequency)).toHaveLength(0);
  await expect(google).toHaveCount(0);
  await photo.setInputFiles({ name: "jan8.png", mimeType: "image/png", buffer: await barcode("45123450", "EAN8") });
  await expect(camera).toHaveCount(0);
  await expect(page.locator(".registrationScanner")).toContainText("45123450");
  await expect(page.getByLabel("商品名", { exact: true })).toHaveValue("手入力の商品");
  try {
    const productName = page.getByLabel("商品名", { exact: true });
    await expect(productName).toHaveAttribute("aria-busy", "true");
    await expect(productName).toBeEditable();
    const clearable = page.locator(".clearable-input[data-loading]");
    await expect(clearable.locator(".clearable-spinner")).toBeVisible();
    await expect(clearable.getByRole("button", { name: "入力を消去" })).toBeVisible();
    await expect(google).toHaveCount(0);
    expect(googleRequests).toHaveLength(0);
  } finally {
    releaseMaster.resolve();
  }
  await expect(page.getByLabel("商品名", { exact: true })).not.toHaveAttribute("aria-busy", "true");
  await expect(page.locator(".clearable-spinner")).toHaveCount(0);
  await expect(page.getByText("商品名を取得できませんでした。手入力してください。")).toHaveCount(0);
  await expect(google).toHaveAttribute("href", "https://www.google.com/search?q=45123450");
  const tone = (await audioEvents()).find(event => event.frequency === 2800);
  if (!tone) throw Error("missing success tone");
  await expect.poll(async () => (await audioEvents()).find(event => event.closed && event.at >= tone.at)?.at).toBeDefined();
  const close = (await audioEvents()).find(event => event.closed && event.at >= tone.at)!;
  expect(close.at - tone.at).toBeGreaterThanOrEqual(400);
  await expect(google).toHaveText("45123450 で検索");
  await expect(google).toHaveCSS("text-decoration-line", "none");
  await expect(google.locator(".lucide-search")).toBeVisible();
  await expect(google.locator(".lucide-external-link")).toBeVisible();
  expect((await google.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await expect(google).toHaveAttribute("target", "_blank");
  await expect(google).toHaveAttribute("rel", "noopener noreferrer");
  expect(googleRequests).toHaveLength(0);
  const popupEvent = page.waitForEvent("popup");
  await google.click();
  const popup = await popupEvent;
  await expect.poll(googleSearchRequests).toEqual(["https://www.google.com/search?q=45123450"]);
  await expect(popup).toHaveURL("https://www.google.com/search?q=45123450");
  await expect(popup).toHaveTitle("JAN search test");
  await expect(popup.getByRole("heading", { name: "JAN search test" })).toBeVisible();
  await popup.close();
  await expect(page.getByLabel("商品名", { exact: true })).toHaveValue("手入力の商品");
  await expect(page.locator(".registrationScanner")).toContainText("45123450");
  const baseline = requests;
  await page.getByRole("button", { name: /再スキャン/ }).click();
  await photo.setInputFiles({ name: "url2.png", mimeType: "image/png", buffer: await QR.toBuffer("https://example.com/") });
  await expect(notice).toHaveText(invalid);
  await expect(camera).toBeVisible();
  await button("キャンセル").click();
  await expect(page.locator(".registrationScanner")).toContainText("45123450");
  expect(requests).toBe(baseline);
  expect((await audioEvents()).filter(event => event.frequency)).toHaveLength(1);
  await page.getByRole("button", { name: /再スキャン/ }).click();
  await photo.setInputFiles({ name: "rcn.png", mimeType: "image/png", buffer: await barcode("2910082603601", "EAN13") });
  await expect(camera).toHaveCount(0);
  await expect(page.locator(".registrationScanner")).toContainText("2910082603601");
  await expect(page.getByText("店舗独自のバーコード等は商品名を手入力してください。")).toBeVisible();
  expect(requests).toBe(baseline);
  await expect(google).toHaveCount(0);
  expect((await audioEvents()).filter(event => event.frequency)).toHaveLength(2);
  await page.getByRole("button", { name: /再スキャン/ }).click();
  await photo.setInputFiles({ name: "foreign.png", mimeType: "image/png", buffer: await barcode("4006381333931", "EAN13") });
  await expect(camera).toHaveCount(0);
  await expect(page.locator(".registrationScanner")).toContainText("4006381333931");
  await expect(google).toHaveAttribute("href", "https://www.google.com/search?q=4006381333931");
  await expect(page.getByLabel("商品名", { exact: true })).toHaveValue("手入力の商品");
  expect(requests).toBe(baseline + 1);
  expect(googleSearchRequests()).toHaveLength(1);
  expect((await audioEvents()).filter(event => event.frequency)).toHaveLength(3);
  for (const [format, printed, decoded] of [["UPCA", "036000291452", "0036000291452"], ["UPCE", "01234558", "0012345000058"]] as const) {
    await page.getByRole("button", { name: /再スキャン/ }).click();
    await photo.setInputFiles({ name: format + ".png", mimeType: "image/png", buffer: await barcode(printed, format) });
    await expect(camera).toHaveCount(0);
    await expect(page.locator(".registrationScanner")).toContainText(decoded);
    await expect(google).toHaveAttribute("href", "https://www.google.com/search?q=" + decoded);
  }
  expect((await audioEvents()).filter(event => event.frequency)).toHaveLength(5);
  await page.getByRole("button", { name: "商品コードを外す", exact: true }).click();
  await expect(google).toHaveCount(0);
});

test("不正チェック桁を拒否し、重複応答でも成功音を一度だけ鳴らす", async ({ page }) => {
  await page.addInitScript(instrumentScanAudio);
  const tones = () => page.evaluate(() => (window as unknown as ScanAudioEvents).scanAudioEvents.filter(event => event.frequency).map(event => event.frequency));
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const canvas = document.createElement("canvas");
      canvas.width = 480;
      canvas.height = 360;
      canvas.getContext("2d")!.fillRect(0, 0, 480, 360);
      return canvas.captureStream(15);
    };
    const scan = { code: "4902102072619" }; Object.assign(window, { scanMock: scan });
    const NativeWorker = window.Worker;
    window.Worker = new Proxy(NativeWorker, {
      construct(target, args) {
        if (String(args[0]) !== "/reader.js") return Reflect.construct(target, args);
        return new class {
          onmessage?: (event: { data: { code: string; format: string; ms: number } }) => void;
          postMessage() {
            queueMicrotask(() => { const result = { data: { code: scan.code, format: "EAN13", ms: 0 } }; this.onmessage?.(result); this.onmessage?.(result); });
          }
          terminate() {}
        }();
      },
    });
  });
  let requests = 0;
  await page.route("https://opendata.neglegere.com/v1/**", route => {
    requests++;
    return route.fulfill({ status: 404 });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "商品", exact: true }).click();
  await page.getByRole("button", { name: "商品を登録", exact: true }).click();
  await page.getByRole("button", { name: /商品バーコードをスキャン/ }).click();
  const camera = page.locator(".scanner[data-full=true]");
  await expect(camera.locator(".scanNotice")).toHaveText("有効な商品バーコードのみ登録できます");
  await expect(camera).toBeVisible();
  expect(requests).toBe(0);
  expect(await tones()).toHaveLength(0);
  await page.evaluate(() => { (window as unknown as { scanMock: { code: string } }).scanMock.code = "2910082603601"; });
  await expect(camera).toHaveCount(0);
  await expect(page.locator(".registrationScanner")).toContainText("2910082603601");
  expect(await tones()).toEqual([2800]);
  expect(requests).toBe(0);
});

test("商品登録のスキャン音は設定OFFで鳴らない", async ({ page }) => {
  await page.addInitScript(instrumentScanAudio);
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const canvas = document.createElement("canvas"); canvas.width = 480; canvas.height = 360;
      canvas.getContext("2d")!.fillRect(0, 0, 480, 360);
      return canvas.captureStream(15);
    };
  });
  await page.route("https://opendata.neglegere.com/v1/**", route => route.fulfill({ status: 404, headers: { "Access-Control-Allow-Origin": "*" } }));
  await page.goto("/");
  await page.getByRole("button", { name: "設定", exact: true }).click();
  await page.getByRole("button",{name:"スキャン音",exact:true}).click();
  await page.getByLabel("読み取り時に音を鳴らす").uncheck();
  await expect(page.getByRole("region", { name: "スキャン音" })).toHaveAttribute("aria-busy", "false");
  await page.getByRole("button", { name: "商品", exact: true }).click();
  await page.getByRole("button", { name: "商品を登録", exact: true }).click();
  await page.getByRole("button", { name: /商品バーコードをスキャン/ }).click();
  const camera = page.locator(".scanner[data-full=true]");
  const { image } = await writeBarcode("4902102072618", { format: "EAN13", scale: 5, addQuietZones: true });
  if (!image) throw Error("missing fixture");
  await camera.locator("input[type=file]").setInputFiles({ name: "jan.png", mimeType: "image/png", buffer: Buffer.from(await image.arrayBuffer()) });
  await expect(camera).toHaveCount(0);
  await expect(page.locator(".registrationScanner")).toContainText("4902102072618");
  expect(await page.evaluate(() => (window as unknown as ScanAudioEvents).scanAudioEvents.filter(event => event.frequency))).toHaveLength(0);
});

test("補完データのJAN候補を原本の出典で表示しユーザーが編集できる", async ({ page }) => {
  const code = "4901681661107";
  const { image } = await writeBarcode(code, { format: "EAN13", scale: 5, addQuietZones: true });
  if (!image) throw new Error("barcode fixture was not generated");
  const buffer = Buffer.from(await image.arrayBuffer());
  await page.route("https://opendata.neglegere.com/v1/**", route =>
    route.request().url().includes("/datakick-jan/by-key/" + code)
      ? route.fulfill({ json: [{ gtin14: "04901681661107", name: "Mini/Pocket Mechanical Pencil, TS-3" }], headers: { "Access-Control-Allow-Origin": "*" } })
      : route.fulfill({ status: 404, headers: { "Access-Control-Allow-Origin": "*" } }),
  );
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const c = document.createElement("canvas");
      c.width = 480;
      c.height = 360;
      c.getContext("2d")!.fillRect(0, 0, 480, 360);
      return c.captureStream(15);
    };
  });
  await page.goto("/");
  await page.getByRole("button", { name: "商品", exact: true }).click();
  await page.getByRole("button", { name: "商品を登録", exact: true }).click();
  await page.getByRole("button", { name: /コードをスキャン/ }).click();
  await page.locator(".scanner[data-full=true] input[type=file]").setInputFiles({ name: "jan.png", mimeType: "image/png", buffer });
  const name = page.getByLabel("商品名", { exact: true });
  await expect(name).toHaveValue("Mini/Pocket Mechanical Pencil, TS-3");
  await expect(page.getByRole("link", { name: /^\d+ で検索$/ })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Datakick 日本バーコード商品情報 API", exact: true })).toHaveAttribute("href", "https://opendata.neglegere.com/apis/datakick-jan/");
  await expect(page.getByRole("link", { name: "Datakick 日本バーコード商品情報 API", exact: true })).toHaveText("Datakick");
  await expect(page.getByRole("link", { name: "Datakick 日本バーコード商品情報 API 原本", exact: true })).toHaveAttribute("href", "https://gtinsearch.org/download");
  await expect(page.locator(".productMasterApply")).toHaveCount(0);
  await name.fill("手入力した名前");
  await expect(name).toHaveValue("手入力した名前");
  await expect(page.getByText("バーコードから見つかった商品名", { exact: true })).toBeVisible();
  const apply = page.locator(".productMasterApply");
  await expect(apply).toContainText("Mini/Pocket Mechanical Pencil, TS-3");
  await expect(apply).toContainText("反映");
  expect((await apply.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await apply.click();
  await expect(name).toHaveValue("Mini/Pocket Mechanical Pencil, TS-3");
  await expect(apply).toHaveCount(0);
});

test("商品候補は手入力を上書きせず、長い名前と読み込み・旧応答を安全に扱う", async ({ page }) => {
  const first = "4902102072618", next = "4901681661107";
  const candidate = "すごく長い商品候補" + "あいうえお".repeat(16);
  const release = Promise.withResolvers<void>(), releaseOld = Promise.withResolvers<void>();
  let firstReads = 0;
  await page.route("https://opendata.neglegere.com/v1/**", async route => {
    const url = route.request().url();
    const code = url.split("/").at(-1);
    if (!url.includes("/open-facts-jan/")) return route.fulfill({ status: 404, headers: { "Access-Control-Allow-Origin": "*" } });
    if (code === first) {
      firstReads++;
      await (firstReads === 1 ? release.promise : releaseOld.promise);
    }
    return route.fulfill({ json: [{ code, product_name: code === first ? "古い商品候補" : candidate }], headers: { "Access-Control-Allow-Origin": "*" } });
  });
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const c = document.createElement("canvas"); c.width = 480; c.height = 360;
      c.getContext("2d")!.fillRect(0, 0, 480, 360); return c.captureStream(15);
    };
  });
  await page.setViewportSize({ width: 320, height: 700 });
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await page.goto("/");
  await page.getByRole("button", { name: "商品", exact: true }).click();
  await page.getByRole("button", { name: "商品を登録", exact: true }).click();
  const name = page.getByLabel("商品名", { exact: true });
  async function read(code: string, rescan = false) {
    await page.getByRole("button", { name: rescan ? /再スキャン/ : /商品バーコードをスキャン/ }).click();
    const { image } = await writeBarcode(code, { format: "EAN13", scale: 5, addQuietZones: true });
    if (!image) throw Error("missing barcode fixture");
    const photo = page.locator(".scanner[data-full=true] input[type=file]");
    await photo.setInputFiles({ name: "jan.png", mimeType: "image/png", buffer: Buffer.from(await image.arrayBuffer()) });
    await expect(photo).toHaveCount(0);
  }
  await read(first);
  await expect(name).toHaveAttribute("aria-busy", "true");
  await expect(page.locator(".clearable-spinner")).toHaveCSS("animation-name", "none");
  await name.fill("自分で入力");
  await expect(page.locator(".clearable-input[data-loading] button")).toBeVisible();
  await page.locator(".clearable-input[data-loading] button").click();
  await expect(name).toHaveValue("");
  release.resolve();
  await expect(page.locator(".productMasterApply")).toContainText("古い商品候補");
  await expect(name).toHaveValue("");
  await read(first, true);
  await expect(name).toHaveAttribute("aria-busy", "true");
  await read(next, true);
  const apply = page.locator(".productMasterApply");
  await expect(apply).toContainText(candidate);
  await expect(name).not.toHaveAttribute("aria-busy", "true");
  releaseOld.resolve();
  await expect(apply).toContainText(candidate);
  await expect(name).toHaveValue("");
  expect(await page.evaluate(() => document.body.scrollWidth)).toBe(320);
  await expect(apply).toHaveCSS("background-color", "rgb(46, 37, 30)");
  await apply.click();
  await expect(name).toHaveValue(candidate);
  await expect(apply).toHaveCount(0);
  await page.getByRole("button", { name: "商品コードを外す", exact: true }).click();
  await expect(page.locator(".productMasterCandidate")).toHaveCount(0);
});

test("共有店舗は通信切断中も会計し、再起動後に未同期を自動再送する", async ({ page, context }) => {
  const store = { id: crypto.randomUUID(), name: "通信断テスト店舗", role: "owner" };
  const product = { id: "P1234567890ABCDEF", name: "通信断テスト商品", price: 100, taxRate: 10, stock: 2, category: "", createdAt: 1, updatedAt: 1 };
  const saved = new Map<string, { id: string; method: string; discount: number; paid: number; cashPayment: boolean; lines: { id: string; price: number; quantity: number; taxRate: number }[] }>();
  let reachable = true;
  let loseFirstResponse = true;
  let receivedOffline = 0;
  await page.addInitScript((id) => {
    localStorage.setItem("pos.remote", id);
    if (!localStorage.getItem("pos.session")) localStorage.setItem("pos.session", "a".repeat(64));
  }, store.id);
  await context.route("https://neglegere.com/api/pos", async (route) => {
    if (route.request().method() === "OPTIONS") return route.fulfill({status:204,headers:{ "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, content-type", "access-control-allow-methods": "POST, OPTIONS" }});
    if (!reachable) return route.abort("failed");
    const { action, payload, store: target } = route.request().postDataJSON();
    expect(target).toBe(store.id);
    let json: unknown = {};
    if (action === "account") json = {
      owner: true, cashClosing: true, canManageStores: true, offlineCheckout: true,
      stores: [store], members: [], invitations: [],
    };
    if (action === "read") {
      const issuedAt = Date.now();
      const sales = [...saved.values()].map((sale) => ({
        id: sale.id, total: 100 - sale.discount, discount: sale.discount, paid: sale.paid, method: "現金", cashPayment: true, void: false,
        createdAt: Date.now(), updatedAt: Date.now(),
      }));
      json = {
        role: store.role, version: 1 + saved.size,
        offlineGrant: { actor: "test-actor", issuedAt, expiresAt: issuedAt + 600000, proofs: { [product.id]: "signed" } },
        data: { products: [{ ...product, stock: Math.max(0, 2 - saved.size) }], sales, saleItems: [], categories: [], productImages: [], paymentQrs: [], cashSessions: [], cashMovements: [] },
      };
    }
    if (action === "checkout") {
      expect(payload.taxRateOne).toBe(true);
      if (payload.offline) {
        expect(payload.offline.lines[0]).toMatchObject({ name: product.name, tracked: true, proof: "signed" });
        expect(payload.lines[0]).toMatchObject({ price: 100, taxRate: 10 });
        receivedOffline++;
      }
      const previous = saved.get(payload.id);
      if (previous) {
        const { offline: _offline, ...replay } = payload;
        expect(replay).toEqual(previous);
      } else saved.set(payload.id, payload);
      if (loseFirstResponse) {
        loseFirstResponse = false;
        reachable = false;
        return route.abort("failed");
      }
    }
    await route.fulfill({ json, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, content-type", "access-control-allow-methods": "POST, OPTIONS" } });
  });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  async function checkout(adjusted: number) {
    await button("商品一覧から追加").click();
    await selectRegisterPickerProduct(page,product.name);
    if (adjusted === 0) {
      await button("保留").click();
      await expect(page.getByText("カートは空です。スキャンまたは商品一覧から追加しましょう。", { exact: true }).filter({visible:true})).toBeVisible();
      await expect.poll(async () => (await sharedRows<{status:string}>(page, store.id, "cartDrafts")).map(row => row.status)).toEqual(["held"]);
      await page.reload();
      await page.getByRole("button", { name: /保留中の会計/ }).click();
      await page.getByRole("dialog", { name: "保留中の会計" }).getByRole("button", { name: "再開", exact: true }).click();
      await expect(page.locator(".cart .cart-quantity-value")).toHaveText("1");
    }
    await button("会計へ進む").click();
    await button("会計金額を変更").click();
    await page.getByLabel("変更後の会計金額").fill(String(adjusted));
    await button("変更を反映").click();
    await page.getByLabel("お預かり（円）").fill(String(adjusted));
    await button("会計を完了").click();
  }
  await page.goto("/");
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await expect(page.locator(".shop-select")).toContainText(store.name);
  await checkout(83);
  await expect(page.getByText("クラウド保存待ちの会計 1 件", { exact: true })).toBeVisible();
  await expect.poll(() => saved.size).toBe(1);
  await expect(button("設定")).toBeDisabled();
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByText("クラウド保存待ちの会計 1 件", { exact: true })).toBeVisible();
  await checkout(0);
  await expect(page.getByText("クラウド保存待ちの会計 2 件", { exact: true })).toBeVisible();
  expect(await sharedRows(page, store.id, "cartDrafts")).toHaveLength(0);
  await expect.poll(() => saved.size).toBe(1);
  await expect(button("売上")).toBeDisabled();
  reachable = true;
  await context.setOffline(false);
  await expect(page.locator(".initial-sync-overlay")).toHaveCount(0);
  await expect(page.getByText("クラウド保存待ちの会計 2 件", { exact: true })).toHaveCount(0);
  await expect(button("売上")).toBeEnabled();
  expect(saved.size).toBe(2);
  expect(receivedOffline).toBe(2);
  expect([...saved.values()].map(sale => [sale.discount, sale.paid]).sort((a,b) => a[0] - b[0])).toEqual([[17,83],[100,0]]);
  await button("売上").click();
  await expect(page.getByText("¥83", { exact: true }).first()).toBeVisible();
});

test("オフライン非対応の旧APIではオンライン会計のみ使える", async ({ page, context }) => {
  const store = { id: crypto.randomUUID(), name: "旧API店舗", role: "cashier" };
  const product = { id: "PABCDEF1234567890", name: "旧API商品", price: 100, taxRate: 10, stock: 1, category: "", createdAt: 1, updatedAt: 1 };
  let count = 0;
  await page.addInitScript((id) => {
    localStorage.setItem("pos.remote", id);
    localStorage.setItem("pos.session", "a".repeat(64));
  }, store.id);
  await page.route("https://neglegere.com/api/pos", async (route) => {
    const { action, payload } = route.request().postDataJSON();
    let json: unknown = {};
    if (action === "account") json = { owner: false, stores: [store], members: [], invitations: [] };
    if (action === "read") json = {
      role: store.role, version: 1 + count,
      data: { products: [{ ...product, stock: 1 - count }], sales: [], saleItems: [], categories: [], productImages: [], paymentQrs: [] },
    };
    if (action === "checkout") {
      expect(payload).not.toHaveProperty("offline");
      expect(payload).toMatchObject({ discount:20, paid:80, lines:[{ id:product.id, price:100, quantity:1, taxRate:10 }] });
      count++;
    }
    await route.fulfill({ json, headers: { "access-control-allow-origin": "*" } });
  });
  await page.goto("/");
  await expect(page.locator(".shop-select")).toContainText(store.name);
  await page.getByRole("button", { name: "商品一覧から追加", exact: true }).click();
  await selectRegisterPickerProduct(page,product.name);
  await page.getByRole("button", { name: "会計へ進む", exact: true }).click();
  await page.getByRole("button", { name: "会計金額を変更", exact: true }).click();
  await page.getByLabel("変更後の会計金額").fill("80");
  await page.getByRole("button",{name:"変更を反映",exact:true}).click();
  await page.getByLabel("お預かり（円）").fill("80");
  await page.getByRole("button", { name: "会計を完了", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "会計完了" })).toBeVisible();
  expect(count).toBe(1);
  await context.setOffline(true);
  await expect(page.getByRole("button", { name: "もう一度読み込む" })).toBeVisible();
  await expect(page.getByRole("button", { name: "商品一覧から追加" })).toHaveCount(0);
});

async function sharedRows<T>(page: import("@playwright/test").Page, store: string, table: string) {
  return page.evaluate(({ store, table }) => new Promise<T[]>((resolve, reject) => {
    const request = indexedDB.open("neglegere-pos-remote-" + store);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const database = request.result;
      const transaction = database.transaction(table, "readonly");
      const rows = transaction.objectStore(table).getAll();
      rows.onsuccess = () => resolve(rows.result);
      rows.onerror = () => reject(rows.error);
      transaction.oncomplete = () => database.close();
    };
  }), { store, table });
}

test("初回ページ同期は最大4並行・500件、全件確定前はスキャンとオフライン会計不可", async ({ page, context }) => {
  const store = { id: crypto.randomUUID(), name: "ページ同期店舗", role: "owner" };
  const products = Array.from({ length: 2001 }, (_, index) => ({
    id: "P" + index.toString(16).toUpperCase().padStart(16, "0"),
    name: "商品" + index, price: 100, stock: 3, taxRate: 10, category: "", createdAt: 1, updatedAt: 1,
  }));
  const issuedAt = Date.now();
  const grant = { actor: "test-actor", issuedAt, expiresAt: issuedAt + 600000 };
  let activePages = 0, maxPages = 0, pageCalls = 0, completed = 0, interrupt = true;
  const boundedGate=()=>{
    let release!:()=>void,timer:ReturnType<typeof setTimeout>|undefined,done=false;
    const promise=new Promise<void>(resolve=>{release=resolve;});
    const open=()=>{done=true;if(timer)clearTimeout(timer);release();};
    const wait=()=>{if(!done&&!timer)timer=setTimeout(open,3500);return promise;};
    return {open,wait};
  };
  const planGate=boundedGate(),gate=boundedGate(),last=boundedGate();
  const summary = { role: store.role, version: 1, serverTime: Date.now(), offlineGrant: { ...grant, proofs: {} } };
  await page.addInitScript((id) => {
    localStorage.setItem("pos.remote", id);
    localStorage.setItem("pos.session", "b".repeat(64));
  }, store.id);
  const headers={"access-control-allow-origin":"*","access-control-allow-headers":"authorization, content-type","access-control-allow-methods":"POST, OPTIONS"};
  await context.route("https://neglegere.com/api/pos", async (route) => {
    if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers});
    const { action, payload } = route.request().postDataJSON();
    let json: unknown;
    if (action === "account") json = { owner: true, deltaSync: true, offlineCheckout: true, stores: [store], members: [], invitations: [] };
    else if (action === "read" && payload.snapshot?.complete) {
      completed++;
      json = { ...summary, cursor: "complete-v1", data: {} };
    } else if (action === "read" && payload.snapshot) {
      const { collection, offset } = payload.snapshot;
      expect(collection).toBe("products");
      activePages++;
      maxPages = Math.max(maxPages, activePages);
      pageCalls++;
      try {
        await gate.wait();
        if (interrupt && offset === 2000) { await last.wait(); return await route.abort("failed"); }
        const rows = products.slice(offset, offset + 500);
        expect(rows.length).toBeLessThanOrEqual(500);
        json = { ...summary, data: { products: rows },
          offlineGrant: { ...grant, proofs: Object.fromEntries(rows.map((row) => [row.id, "proof"])) } };
      } finally { activePages--; }
    } else if (action === "read" && payload.cursor === "complete-v1") {
      json = { ...summary, delta: true, cursor: "complete-v1", data: {}, deleted: {}, productImageRefs: [] };
    } else {
      expect(payload).toMatchObject({ deltaSync: true, paged: true });
      expect(payload.cursor).toBeUndefined();
      await planGate.wait();
      json = { ...summary, data: {}, snapshotPlan: { token: "snapshot-v1", collections: { products: products.length }, pageSize: 500 } };
    }
    await route.fulfill({ json, headers });
  });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await page.goto("/");
  await expect(page.getByText("店舗のデータを更新中", { exact: true })).toBeVisible();
  await expect(page.getByText("完了するまでお待ちください")).toBeVisible();
  const startupOverlay=page.locator(".initial-sync-overlay[data-startup-loading]");
  await expect(startupOverlay).toBeVisible();
  await expect(startupOverlay.locator(".pos-logo")).toBeVisible();
  await expect(page.locator(".loading-overlay:visible")).toHaveCount(1);
  const progress = page.getByRole("progressbar", { name: "店舗データの取得進捗" });
  await expect(progress).not.toHaveAttribute("aria-valuenow", /.+/);
  await expect(page.getByText("同期対象を確認中…", { exact: true })).toBeVisible();
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(startupOverlay).toHaveCSS("background-color","rgb(33, 28, 24)");
  await expect(startupOverlay).toHaveCSS("backdrop-filter","none");
  await expect(page.locator("header[inert], nav[inert]")).toHaveCount(2);
  // During initial sync the underlying main contains only the disabled
  // scanner; no store, product or checkout controls are available.
  await expect(page.locator("main button:enabled")).toHaveCount(0);
  expect(await startupOverlay.evaluate(el=>el.contains(document.elementFromPoint(innerWidth/2,innerHeight/2)))).toBe(true);
  planGate.open();
  await expect(progress).toHaveAttribute("aria-valuemax", "100");
  await expect(progress).toHaveAttribute("aria-valuenow", "0");
  await expect(button("QR・バーコードをスキャン")).toBeDisabled();
  await expect.poll(() => activePages, {timeout:15000}).toBe(4);
  expect(await sharedRows(page, store.id, "products")).toHaveLength(0);
  gate.open();
  await expect(progress).toHaveAttribute("aria-valuenow", "99.9");
  await expect(page.getByText("99.9%", { exact: true })).toBeVisible();
  last.open();
  await expect(button("もう一度読み込む")).toBeVisible();
  await expect(page.locator(".initial-sync-overlay")).toHaveCount(0);
  expect(pageCalls).toBe(5);
  expect(completed).toBe(0);
  expect(maxPages).toBe(4);
  expect(await sharedRows(page, store.id, "products")).toHaveLength(0);
  expect(await sharedRows(page, store.id, "sharedCache")).toHaveLength(0);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await context.setOffline(true);
  await page.reload();
  await expect(button("もう一度読み込む")).toBeVisible();
  await expect(button("QR・バーコードをスキャン")).toHaveCount(0);
  interrupt = false;
  await context.setOffline(false);
  await expect(button("QR・バーコードをスキャン")).toBeEnabled({timeout:30000});
  expect(completed).toBe(1);
  expect(await sharedRows(page, store.id, "products")).toHaveLength(products.length);
  await expect(page.locator(".initial-sync-overlay")).toHaveCount(0);
});

test("共有差分は変更・削除のみ反映、再起動・通信断・決済・権限縮小で整合性を維持", async ({ page, context }) => {
  const store = { id: crypto.randomUUID(), name: "差分同期店舗", role: "owner" };
  const product = { id: "P1234567890ABCDEF", name: "差分商品", price: 100, stock: 5, taxRate: 10, category: "", createdAt: 1, updatedAt: 1 };
  const deleted = { ...product, id: "PABCDEF1234567890", name: "削除商品" };
  const addition = { ...product, id: "P0000000000000003", name: "新規商品" };
  const photoRef = { id: product.id, createdAt: 1, updatedAt: 1 };
  const sale = { id: "old-sale", total: 100, discount: 0, paid: 100, method: "現金", void: false, createdAt: 1, updatedAt: 1 };
  const issuedAt = Date.now();
  const grant = { actor: "actor", issuedAt, expiresAt: issuedAt + 600000 };
  let version = 1, fullReads = 0, unchangedReads = 0, checkoutCount = 0, photoReads = 0;
  const releaseCheckout = Promise.withResolvers<void>();
  let reachable = true;
  const forced: string[][] = [];
  const readPayloads: { cursor?: string; forceProductIds?: string[] }[] = [];
  await page.addInitScript((id) => {
    localStorage.setItem("pos.remote", id);
    localStorage.setItem("pos.session", "c".repeat(64));
  }, store.id);
  await page.route("https://neglegere.com/api/pos", async (route) => {
    if (!reachable) return route.abort("failed");
    const { action, payload } = route.request().postDataJSON();
    let json: unknown = {};
    const current = { role: store.role, version, serverTime: Date.now(), cursor: "v" + version };
    if (action === "account") json = { owner: store.role === "owner", deltaSync: true, offlineCheckout: true, stores: [store], members: [], invitations: [] };
    if (action === "productImage") {
      photoReads++;
      if (photoReads === 1) return route.abort("failed");
      json = { ...photoRef, src: "data:image/jpeg;base64,AA==" };
    }
    if (action === "read") {
      readPayloads.push(payload);
      expect(payload.deltaSync).toBe(true);
      if (!payload.cursor) {
        fullReads++;
        const rows = version === 1 ? [product, deleted] : [{ ...product, price: 120, updatedAt: 2 }, addition];
        json = { ...current, data: { products: rows, sales: store.role === "owner" ? [sale] : [] },
          productImageRefs: [photoRef],
          offlineGrant: { ...grant, proofs: Object.fromEntries(rows.map((row) => [row.id, "proof"])) } };
      } else {
        expect(store.role).toBe("owner");
        const changed = payload.cursor === "v1" && version === 2;
        const force = payload.forceProductIds ?? [];
        if (force.length) forced.push(force);
        if (!changed && !force.length) unchangedReads++;
        const rows = changed ? [{ ...product, price: 120, updatedAt: 2 }, addition] : force.includes(product.id) ? [{ ...product, price: 120, updatedAt: 2 }] : [];
        json = {
          ...current, delta: true, data: { products: rows, ...(changed ? { sales: [{ ...sale, void: true, updatedAt: 2 }] } : {}) },
          deleted: changed ? { products: [deleted.id] } : {}, productImageRefs: [],
          offlineGrant: { ...grant, proofs: Object.fromEntries(rows.map((row) => [row.id, "proof2"])) },
        };
      }
    }
    if (action === "checkout") {
      expect(payload.offline).toBeUndefined();
      checkoutCount++;
      await releaseCheckout.promise;
      // Idempotent receipt replay need not change the server version or stock.
    }
    await route.fulfill({ json, headers: { "access-control-allow-origin": "*" } });
  });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const cursor = async () => (await sharedRows<{ cursor?: string; dirtyProductIds?: string[] }>(page, store.id, "sharedSync"))[0]?.cursor;
  await page.goto("/");
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await expect(button("QR・バーコードをスキャン")).toBeEnabled();
  await expect.poll(cursor).toBe("v1");
  await expect.poll(() => photoReads).toBe(1);
  await page.reload();
  await expect.poll(() => unchangedReads).toBeGreaterThan(0);
  await expect.poll(async () => (await sharedRows(page, store.id, "productImages")).length).toBe(1);
  version = 2;
  await page.reload();
  await expect.poll(cursor).toBe("v2");
  const rows = await sharedRows<typeof product>(page, store.id, "products");
  expect(rows.map((row) => row.id).sort()).toEqual([product.id, addition.id].sort());
  expect(rows.find((row) => row.id === product.id)?.price).toBe(120);
  expect((await sharedRows<typeof sale>(page, store.id, "sales"))[0].void).toBe(true);
  await button("商品一覧から追加").click();
  await selectRegisterPickerProduct(page,product.name);
  await button("会計へ進む").click();
  await page.getByLabel("お預かり（円）").fill("120");
  await button("会計を完了").click();
  try {
    const overlay = page.locator(".loading-overlay:visible");
    await expect(overlay).toHaveCount(1);
    await expect(overlay).toContainText("会計を確定中…");
    await expect(page.getByText("会計結果の確認が必要です",{exact:true})).toHaveCount(0);
    await expect(page.getByText("共有店舗の同期中",{exact:true})).toHaveCount(0);
    await expect(overlay.locator(".pos-logo")).toBeVisible();
    await expect(overlay.getByRole("progressbar", { name: "処理の進捗" })).not.toHaveAttribute("aria-valuenow", /.+/);
  } finally {
    releaseCheckout.resolve();
  }
  await expect.poll(() => forced.length).toBeGreaterThan(0);
  expect(forced[0]).toEqual([product.id]);
  expect(checkoutCount).toBe(1);
  await expect.poll(async () => (await sharedRows<typeof product>(page, store.id, "products")).find((row) => row.id === product.id)?.stock).toBe(5);
  expect(fullReads).toBe(1);
  reachable = false;
  await page.reload();
  await expect(page.getByText("オフライン（会計のみ）", { exact: true })).toBeVisible();
  await expect(button("QR・バーコードをスキャン")).toBeEnabled();
  expect(await sharedRows(page, store.id, "products")).toHaveLength(2);
  reachable = true;
  store.role = "cashier";
  await context.setOffline(true);
  await context.setOffline(false);
  await expect(button("売上")).toBeDisabled();
  await expect.poll(() => fullReads).toBe(2);
  await expect.poll(async () => (await sharedRows(page, store.id, "sales")).length).toBe(0);
  expect(readPayloads.at(-1)?.cursor).toBeUndefined();
  await expect(button("QR・バーコードをスキャン")).toBeEnabled();
});

test("500件超の差分をページ分割して取得し、変更と削除をまとめて確定する", async ({ page }) => {
  const store = { id: crypto.randomUUID(), name: "大きな差分店舗", role: "owner" };
  const first = { id: "PFFFFFFFFFFFFFFFF", name: "差分で削除", stock: 1, price: 100, taxRate: 10, category: "", createdAt: 1, updatedAt: 1 };
  const products = Array.from({ length: 500 }, (_, index) => ({
    ...first, id: "P" + index.toString(16).toUpperCase().padStart(16, "0"), name: "新規" + index,
  }));
  const issuedAt = Date.now();
  const grant = { actor: "actor", issuedAt, expiresAt: issuedAt + 600000 };
  let version = 1, full = 0;
  const offsets: number[] = [];
  let finish!: () => void;
  const gate = new Promise<void>((resolve) => { finish = resolve; });
  await page.addInitScript((id) => {
    localStorage.setItem("pos.remote", id);
    localStorage.setItem("pos.session", "d".repeat(64));
  }, store.id);
  await page.route("https://neglegere.com/api/pos", async (route) => {
    const { action, payload } = route.request().postDataJSON();
    const summary = { role: store.role, version, serverTime: Date.now(), offlineGrant: { ...grant, proofs: {} } };
    let json: unknown;
    if (action === "account") json = { owner: true, deltaSync: true, offlineCheckout: true, stores: [store], members: [], invitations: [] };
    else if (payload.snapshot?.complete) {
      await gate;
      json = { ...summary, delta: true, cursor: "v2", deleted: {}, data: {} };
    } else if (payload.snapshot) {
      const { offset } = payload.snapshot;
      offsets.push(offset);
      json = {
        ...summary, delta: true,
        data: { products: offset === 0 ? products : [] },
        deleted: { products: offset === 500 ? [first.id] : [] },
        offlineGrant: { ...grant, proofs: offset === 0 ? Object.fromEntries(products.map((row) => [row.id, "proof"])) : {} },
      };
    } else if (payload.cursor === "v1" && version === 2) {
      json = { ...summary, delta: true, data: {}, snapshotPlan: { token: "delta-v2", delta: true, collections: { products: 501 }, pageSize: 500 } };
    } else if (payload.cursor === "v2") {
      json = { ...summary, delta: true, cursor: "v2", deleted: {}, data: {} };
    } else {
      full++;
      json = { ...summary, cursor: "v1", data: { products: [first] }, offlineGrant: { ...grant, proofs: { [first.id]: "proof" } } };
    }
    await route.fulfill({ json, headers: { "access-control-allow-origin": "*" } });
  });
  const button = page.getByRole("button", { name: "QR・バーコードをスキャン", exact: true });
  await page.goto("/");
  await expect(button).toBeEnabled();
  version = 2;
  await page.reload();
  await expect.poll(() => offsets.length).toBe(2);
  await expect(button).toBeEnabled(); // old completed snapshot remains usable
  await expect(page.locator(".initial-sync-overlay")).toHaveCount(0);
  expect((await sharedRows<typeof first>(page, store.id, "products")).map((row) => row.id)).toEqual([first.id]);
  finish();
  await expect.poll(async () => (await sharedRows(page, store.id, "products")).length).toBe(500);
  expect(offsets.sort((a, b) => a - b)).toEqual([0, 500]);
  expect(full).toBe(1);
  const local = await sharedRows<typeof first>(page, store.id, "products");
  expect(local.some((row) => row.id === first.id)).toBe(false);
  expect(local.map((row) => row.id).sort()).toEqual(products.map((row) => row.id).sort());
});

test("共有店舗の10,000件CSVは確認後1リクエスト、応答欠落後も同じ受領IDで二重登録しない", async ({ page }) => {
  test.setTimeout(180000);
  const store = { id: crypto.randomUUID(), name: "CSV一括共有店舗", role: "owner" };
  const rows = Array.from({ length: 10000 }, (_, index) => ({
    id: "P" + index.toString(16).toUpperCase().padStart(16, "0"),
    name: "一括商品" + index, price: 100, stock: 1, taxRate: 10, category: "", createdAt: 1, updatedAt: 1,
  }));
  const data = "商品名,価格,在庫\n" + rows.map((row) => row.name + ",100,1").join("\n");
  let version = 1, capability = false, commits = 0;
  const releaseImport = Promise.withResolvers<void>();
  const submissions: { importId: string; expectedVersion: number; csv: string }[] = [];
  await page.addInitScript((id) => {
    localStorage.setItem("pos.remote", id);
    localStorage.setItem("pos.session", "e".repeat(64));
  }, store.id);
  await page.route("https://neglegere.com/api/pos", async (route) => {
    const { action, payload } = route.request().postDataJSON();
    let json: unknown = {};
    if (action === "account") json = { owner: true, deltaSync: true, productBulkImport: capability, stores: [store], members: [], invitations: [] };
    if (action === "read") json = {
      role: store.role, version, cursor: "import-v" + version, serverTime: Date.now(),
      data: { products: version === 1 ? [] : rows },
    };
    if (action === "importProductsCsv") {
      submissions.push(payload);
      expect(payload.csv).toBe(data);
      expect(payload.expectedVersion).toBe(1);
      if (submissions.length === 1) {
        expect(payload.importId).toMatch(/^[0-9a-f-]{36}$/);
        commits++;
        version = 2;
        await releaseImport.promise;
        return route.abort("failed");
      }
      expect(payload).toEqual(submissions[0]);
      json = { importId: payload.importId, rows: 10000, inserted: 10000, updated: 0, version: 2 };
    }
    await route.fulfill({ json, headers: { "access-control-allow-origin": "*" } });
  });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await page.goto("/");
  await expect(button("QR・バーコードをスキャン")).toBeEnabled();
  await button("商品").click();
  await page.getByText("商品の一括登録・保存（CSV）", { exact: true }).click();
  await expect(page.getByLabel("CSV取込")).toHaveCount(0);
  await expect(button("商品CSVを保存")).toBeDisabled();
  capability = true;
  await page.reload();
  await button("商品").click();
  await page.getByText("商品の一括登録・保存（CSV）", { exact: true }).click();
  const file = { name: "bulk.csv", mimeType: "text/csv", buffer: Buffer.from(data) };
  // A malformed file fails locally and cannot submit any data.
  await page.getByLabel("CSV取込").setInputFiles({ name: "invalid.csv", mimeType: "text/csv", buffer: Buffer.from("商品名,価格\n不正,-1") });
  await expect(page.getByText("価格と在庫数は小数点のない数字で入力してください。", { exact: true })).toBeVisible();
  expect(submissions).toHaveLength(0);
  await page.getByLabel("CSV取込").setInputFiles(file);
  const dialog = page.getByRole("dialog", { name: "確認" });
  await expect(dialog).toContainText("10000件（新規10000件・更新0件）");
  expect(submissions).toHaveLength(0);
  await dialog.getByRole("button", { name: "続ける" }).click();
  try {
    const overlay = page.locator(".loading-overlay:visible");
    await expect(overlay).toHaveCount(1);
    await expect(overlay).toContainText("商品CSVを取り込み中…");
    await expect(overlay.locator(".pos-logo")).toBeVisible();
    await expect(overlay.getByRole("progressbar", { name: "処理の進捗" })).not.toHaveAttribute("aria-valuenow", /.+/);
    await expect(page.locator("main")).toHaveAttribute("inert", "");
  } finally {
    releaseImport.resolve();
  }
  await expect(page.getByText(/商品が登録されたか確認できません。同じファイルを選び直して結果を確認してください/)).toBeVisible({ timeout: 30000 });
  expect(submissions).toHaveLength(1);
  expect(commits).toBe(1);
  expect(await sharedRows(page, store.id, "sharedImports")).toHaveLength(1);
  await expect.poll(async () => (await sharedRows(page, store.id, "products")).length).toBe(10000);
  await page.reload();
  await button("商品").click();
  const disclosure = page.getByText("商品の一括登録・保存（CSV）", { exact: true });
  await disclosure.click();
  await page.getByLabel("CSV取込").setInputFiles(file);
  await expect(dialog).toContainText("前回のCSV取込結果が未確定です");
  await dialog.getByRole("button", { name: "続ける" }).click();
  await expect(page.getByText(/10000件を取り込みました/)).toBeVisible({ timeout: 30000 });
  expect(submissions).toHaveLength(2); // one POST per explicitly confirmed attempt
  expect(commits).toBe(1);
  expect(await sharedRows(page, store.id, "sharedImports")).toHaveLength(0);
  expect(await sharedRows(page, store.id, "products")).toHaveLength(10000);
});

test("商品メイン一覧を絞込後に全件並べ替え、ページを先頭へ戻す", async ({ page, context }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.getByRole("button", { name: "商品", exact: true }).click();
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open("neglegere-pos");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const transaction = open.result.transaction("products", "readwrite");
      transaction.oncomplete = () => { open.result.close(); resolve(); };
      transaction.onabort = () => reject(transaction.error);
      for (let index = 1; index <= 25; index++) {
        transaction.objectStore("products").add({
          id: "P" + String(index).padStart(16, "0"),
          name: index === 1 ? "あめ2" : index === 2 ? "アメ10" : "商品" + index,
          stock: 1,
          category: index % 2 === 0 ? "食品" : "文具",
          price: index * 10,
          taxRate: index % 2 === 0 ? 10 : 0,
          createdAt: index,
          updatedAt: 26 - index,
        });
      }
    };
  }));
  await context.setOffline(true);
  await page.reload();
  const trigger = page.getByRole("button", { name: "絞り込み・並び替え", exact: true });
  const rows = page.locator("main section button.line.text-left");
  const nameOf = (index: number) => rows.nth(index).locator("b").first();
  const count = page.getByText("25件の商品", { exact: true });
  const search = page.getByRole("searchbox",{name:"商品検索"});
  const initialSheet=await productFilterSheet(page);
  const initialSort=initialSheet.getByLabel("並べ替え");
  await expect(initialSort).toHaveValue("updated-new");
  await expect(initialSort.locator("option")).toHaveText(productSortLabels);
  await initialSheet.getByRole("button",{name:"絞り込みを閉じる"}).click();
  await expect(page.getByRole("button",{name:"商品を登録",exact:true})).toBeEnabled();
  await expect(count).toBeVisible();
  await expect(rows).toHaveCount(20);
  await expect(nameOf(0)).toHaveText("あめ2");
  // 320px / dark: unchanged full-width search, count left, filter button right.
  await expect.poll(async () => (await trigger.boundingBox())?.y).toBeGreaterThan((await search.boundingBox())!.y);
  expect((await count.boundingBox())!.x).toBeLessThan((await trigger.boundingBox())!.x);
  expect((await trigger.boundingBox())!.x + (await trigger.boundingBox())!.width).toBeLessThanOrEqual(320);
  await page.getByRole("button", { name: "次へ", exact: true }).click();
  await expect(rows).toHaveCount(5);
  await expect(nameOf(0)).toHaveText("商品21");
  await productFilter(page,{sort:"created-new"});
  await expect(rows).toHaveCount(20);
  await expect(page.getByText("1 / 2 ページ", { exact: true })).toBeVisible();
  await expect(nameOf(0)).toHaveText("商品25");
  await productFilter(page,{sort:"created-old"});
  await expect(nameOf(0)).toHaveText("あめ2");
  await productFilter(page,{sort:"updated-old"});
  await expect(nameOf(0)).toHaveText("商品25");
  await productFilter(page,{sort:"name-asc"});
  await expect(nameOf(0)).toHaveText("あめ2");
  await expect(nameOf(1)).toHaveText("アメ10");
  await search.fill("商品");
  await expect(page.getByText("23件の商品", { exact: true })).toBeVisible();
  await expect(nameOf(0)).toHaveText("商品3");
  await expect(nameOf(6)).toHaveText("商品9");
  await expect(nameOf(7)).toHaveText("商品10");
  await productFilter(page,{sort:"name-desc"});
  await expect(nameOf(0)).toHaveText("商品25");
  await productFilter(page,{category:"category:食品"});
  await expect(page.getByText("11件の商品", { exact: true })).toBeVisible();
  await productFilter(page,{sort:"price-asc"});
  await expect(nameOf(0)).toHaveText("商品4");
  await expect(nameOf(10)).toHaveText("商品24");
  await productFilter(page,{sort:"price-desc"});
  await expect(nameOf(0)).toHaveText("商品24");
  await expect(nameOf(10)).toHaveText("商品4");
  await search.fill("見つからない");
  await expect(page.getByText("0件の商品", { exact: true })).toBeVisible();
  await expect(rows).toHaveCount(0);
  await finishSearch(page);
  await page.getByRole("button", { name: "レジ", exact: true }).click();
  await page.getByRole("button", { name: "商品一覧から追加", exact: true }).click();
  const registerSheet=await productFilterSheet(page);
  await expect(registerSheet.getByLabel("並べ替え")).toHaveCount(0); // register has category only
});

test("商品一覧の実タッチ横スワイプは削除ボタンだけを表示し、確認後に論理削除する", async ({ page, context }) => {
  await page.setViewportSize({ width: 320, height: 780 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.getByRole("button", { name: "商品", exact: true }).click();
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const req = indexedDB.open("neglegere-pos");
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const tx = req.result.transaction("products", "readwrite");
      tx.oncomplete = () => { req.result.close(); resolve(); };
      tx.onabort = () => reject(tx.error);
      for (let i = 1; i <= 25; i++) tx.objectStore("products").add({
        id: "P" + String(i).padStart(16, "0"), name: "スワイプ商品" + i,
        price: 100, stock: 4, category: "", taxRate: 0, createdAt: i, updatedAt: 26 - i,
      });
    };
  }));
  await context.setOffline(true);
  await page.reload();
  const rows = page.locator(".product-swipe-row");
  const first = rows.first();
  const second = rows.nth(1);
  await expect(rows).toHaveCount(20);
  const client = await context.newCDPSession(page);
  async function swipe(row: typeof first, dx: number, dy = 0) {
    // 縦スワイプ直後は一部だけ見える行の中央が固定ヘッダーに隠れる場合がある。
    // A previous real touch can leave momentum scrolling active. Wait for
    // the row's actual hit target instead of issuing a new gesture under the
    // sticky header. The normal interaction and delete assertions are unchanged.
    await expect.poll(async()=>{
      await row.evaluate(node=>node.scrollIntoView({block:"center",behavior:"instant"}));
      return row.evaluate(node=>{
        const r=node.getBoundingClientRect(),x=r.left+r.width*.55,y=r.top+r.height/2;
        return document.elementFromPoint(x,y)?.closest(".product-swipe-row")===node;
      });
    },{timeout:5000}).toBe(true);
    const box = (await row.boundingBox())!;
    const x = box.x + box.width * .55, y = box.y + box.height / 2;
    const trace = await row.evaluate((node, point) => {
      const events: string[] = [];
      for (const name of ["pointerdown", "pointermove", "pointerup", "pointercancel", "gotpointercapture", "lostpointercapture", "click"])
        node.addEventListener(name, (event) => events.push(name + ":" + (event.target as Element).tagName), { capture: true });
      (window as unknown as { __swipeTrace: string[] }).__swipeTrace = events;
      return { x: point.x, y: point.y, target: document.elementFromPoint(point.x, point.y)?.closest(".product-swipe-row") === node };
    }, { x, y });
    expect(trace.target, JSON.stringify(trace)).toBeTruthy();
    await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    for (const fraction of [.25, .5, 1])
      await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + dx * fraction, y: y + dy * fraction }] });
    // End the vertical drag without a fling. The following test gesture
    // is a separate deliberate swipe, not a tap used to arrest momentum.
    if (dy !== 0) {
      await page.waitForTimeout(350);
      await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + dx, y: y + dy }] });
    }
    await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    if (dy !== 0) {
      await row.evaluate(node => new Promise<void>(resolve => {
        let top = node.getBoundingClientRect().top;
        let stableSince = performance.now();
        function frame(now: number) {
          const next = node.getBoundingClientRect().top;
          if (Math.abs(next - top) > .1) stableSince = now;
          top = next;
          if (now - stableSince >= 250) resolve();
          else requestAnimationFrame(frame);
        }
        requestAnimationFrame(frame);
      }));
    }
  }
  await swipe(first, -12, 0);
  await expect(page.locator(".product-swipe-row[data-open]")).toHaveCount(0);
  await swipe(first, -6, -100);
  await expect(page.locator(".product-swipe-row[data-open]")).toHaveCount(0);
  await swipe(first, -90);
  await expect(first, JSON.stringify(await page.evaluate(() => (window as unknown as { __swipeTrace: string[] }).__swipeTrace))).toHaveAttribute("data-open", "");
  const deletion = page.getByRole("button", { name: "スワイプ商品1を削除", exact: true });
  await expect(deletion).toBeVisible();
  await expect(page.getByText("商品を編集", { exact: true })).toHaveCount(0);
  const buttonBox = (await deletion.boundingBox())!;
  expect(buttonBox.width).toBe(66);
  expect(buttonBox.height).toBe(54);
  await expect(deletion).toHaveCSS("background-color", "rgb(169, 64, 49)");
  await swipe(second, -90);
  await expect(page.locator(".product-swipe-row[data-open]")).toHaveCount(1);
  await expect(second).toHaveAttribute("data-open", "");
  await swipe(second, 85);
  await expect(page.locator(".product-swipe-row[data-open]")).toHaveCount(0);
  await swipe(first, -90);
  await second.locator(".product-swipe-content").tap();
  await expect(page.locator(".product-swipe-row[data-open]")).toHaveCount(0);
  await expect(page.getByText("商品を編集", { exact: true })).toHaveCount(0);
  await swipe(first, -90);
  await page.getByRole("button", { name: "次へ", exact: true }).click();
  await expect(rows).toHaveCount(5);
  await page.getByRole("button", { name: "前へ", exact: true }).click();
  await expect(page.locator(".product-swipe-row[data-open]")).toHaveCount(0);
  await swipe(first, -90);
  await productFilter(page,{sort:"updated-old"});
  await expect(page.locator(".product-swipe-row[data-open]")).toHaveCount(0);
  await productFilter(page,{sort:"updated-new"});
  await first.locator(".product-swipe-content").focus();
  await page.keyboard.press("ArrowLeft");
  await expect(first).toHaveAttribute("data-open", "");
  await deletion.click();
  const confirm = page.getByRole("dialog", { name: "確認" });
  await expect(confirm).toContainText("「スワイプ商品1」を削除しますか？");
  await confirm.getByRole("button", { name: "キャンセル" }).click();
  await expect(page.getByText("25件の商品", { exact: true })).toBeVisible();
  await swipe(page.locator(".product-swipe-row").first(), -90);
  await page.getByRole("button", { name: "スワイプ商品1を削除" }).click();
  await page.evaluate(() => localStorage.setItem("neglegere-pos:active", crypto.randomUUID()));
  await confirm.getByRole("button", { name: "続ける" }).click();
  await expect(page.getByText("店舗が変更されました。開き直してください", { exact: true })).toBeVisible();
  await expect(page.getByText("25件の商品", { exact: true })).toBeVisible();
  await page.evaluate(() => localStorage.removeItem("neglegere-pos:active"));
  await swipe(page.locator(".product-swipe-row").first(), -90);
  await page.getByRole("button", { name: "スワイプ商品1を削除" }).click();
  await confirm.getByRole("button", { name: "続ける" }).click();
  await expect(page.getByText("24件の商品", { exact: true })).toBeVisible();
  const saved = await page.evaluate(() => new Promise<{deleted?: boolean} | undefined>((resolve, reject) => {
    const req = indexedDB.open("neglegere-pos");
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const get = req.result.transaction("products").objectStore("products").get("P0000000000000001");
      get.onsuccess = () => { req.result.close(); resolve(get.result); };
      get.onerror = () => reject(get.error);
    };
  }));
  expect(saved?.deleted).toBe(true);
  await page.getByRole("button", { name: "レジ", exact: true }).click();
  await expect(page.locator(".product-swipe-row")).toHaveCount(0);
});


for (const standalone of [false, true]) {
  test(`商品一覧の前後ページは画面最上部へ戻る（${standalone ? "iOS PWA" : "モバイルブラウザ"}）`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 740 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    if (standalone) {
      await page.addInitScript(() => Object.defineProperty(navigator, "standalone", { value: true }));
    }
    await page.goto("/");
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
    await page.getByRole("button", { name: "商品", exact: true }).click();
    await page.evaluate(() => new Promise<void>((resolve, reject) => {
      const req = indexedDB.open("neglegere-pos");
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const tx = req.result.transaction("products", "readwrite");
        tx.oncomplete = () => { req.result.close(); resolve(); };
        tx.onabort = () => reject(tx.error);
        for (let i = 1; i <= 47; i++) tx.objectStore("products").add({
          id: "P" + String(i).padStart(16, "0"), name: (i <= 46 ? "対象商品" : "別商品") + i,
          price: i, stock: 1, category: i === 46 ? "文具" : "食品", taxRate: 0, createdAt: i, updatedAt: i,
        });
      };
    }));
    await page.reload();
    if (standalone) await expect(page.locator("html")).toHaveAttribute("data-ios-standalone", "");
    const search = page.getByRole("searchbox",{name:"商品検索"});
    await search.fill("対象");
    await productFilter(page,{category:"category:食品",sort:"price-desc"});
    const rows = page.locator(".product-swipe-row");
    const firstName = rows.first().locator("b").first();
    const next = page.getByRole("button", { name: "次へ", exact: true });
    const prev = page.getByRole("button", { name: "前へ", exact: true });
    const position = () => page.evaluate(() => document.documentElement.hasAttribute("data-ios-standalone")
      ? document.querySelector("main")!.scrollTop : window.scrollY);
    await expect(page.getByText("45件の商品", { exact: true })).toBeVisible();
    await expect(firstName).toHaveText("対象商品45");
    await next.scrollIntoViewIfNeeded();
    await expect.poll(position).toBeGreaterThan(300);
    await next.click();
    await expect(firstName).toHaveText("対象商品25");
    await expect.poll(position).toBeLessThanOrEqual(1);
    expect((await search.boundingBox())!.y).toBeLessThan(500);
    await expect(page.getByText("2 / 3 ページ", { exact: true })).toBeVisible();
    await prev.scrollIntoViewIfNeeded();
    await expect.poll(position).toBeGreaterThan(300);
    await prev.focus();
    await page.keyboard.press("Enter");
    await expect(firstName).toHaveText("対象商品45");
    await expect.poll(position).toBeLessThanOrEqual(1);
    await expect(search).toHaveValue("対象");
    await assertProductFilters(page,{category:"category:食品",sort:"price-desc"});
    await expect(page.getByText("1 / 3 ページ", { exact: true })).toBeVisible();

    // Opening details is still a full screen at the top. Returning restores the
    // second page plus the exact list offset, not just the first visible row.
    await next.scrollIntoViewIfNeeded();
    await next.click();
    await expect(firstName).toHaveText("対象商品25");
    const selected = rows.nth(10).locator(".product-swipe-content");
    await selected.scrollIntoViewIfNeeded();
    const savedOffset = await position();
    expect(savedOffset).toBeGreaterThan(300);
    await selected.click();
    await expect(page.getByRole("heading", { name: "商品を編集" })).toBeVisible();
    await expect(page.getByLabel("商品名", { exact: true })).toHaveValue("対象商品15");
    await expect.poll(position).toBeLessThanOrEqual(1);
    await page.getByRole("button", { name: "戻る", exact: true }).click();
    await expect(firstName).toHaveText("対象商品25");
    await expect(page.getByText("2 / 3 ページ", { exact: true })).toBeVisible();
    await expect.poll(async () => Math.abs((await position()) - savedOffset)).toBeLessThanOrEqual(2);
    await expect(search).toHaveValue("対象");
    await assertProductFilters(page,{category:"category:食品",sort:"price-desc"});

    // Exercise the installed/home-screen and browser swipe path with real
    // CDP touches, including the inert return preview's selected page.
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await selected.scrollIntoViewIfNeeded();
    const swipeOffset = await position();
    await selected.click();
    const heading = page.getByRole("heading", { name: "商品を編集" });
    await expect(heading).toBeVisible();
    await expect.poll(position).toBeLessThanOrEqual(1);
    await expect(page.locator("html")).not.toHaveAttribute("data-pos-detail-slide", /.+/);
    const headingBox = (await heading.boundingBox())!;
    const x = Math.min(150, headingBox.x + headingBox.width * .75);
    const y = headingBox.y + headingBox.height / 2;
    const client = await page.context().newCDPSession(page);
    await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + 100, y }] });
    // The selected page is the real retained list, not a transient clone.
    const retained=page.locator(".product-list-layout[hidden][inert]");
    await expect(retained).toHaveCount(1);
    await expect(retained.locator(".product-swipe-row").first().locator("b").first()).toHaveText("対象商品25");
    await expect(retained.getByText("2 / 3 ページ",{exact:true})).toHaveCount(1);
    await expect(page.locator(".back-preview")).toHaveCount(0);
    // The test performs DOM assertions mid-drag; complete a deliberate
    // distance (over 42% of 390px), rather than relying on IPC speed.
    await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + 190, y }] });
    await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect(retained).toHaveCount(0);
    await expect(firstName).toHaveText("対象商品25");
    await expect(page.getByText("2 / 3 ページ", { exact: true })).toBeVisible();
    await expect.poll(async () => Math.abs((await position()) - swipeOffset)).toBeLessThanOrEqual(2);
    await expect(search).toHaveValue("対象");
    await assertProductFilters(page,{category:"category:食品",sort:"price-desc"});
  });
}

test("共有店舗の商品CSVは最後の完全同期の全件を出力し、未同期・別セッション・権限不足を拒否する", async ({ page, context }) => {
  test.setTimeout(120000);
  let role: "owner" | "staff" | "cashier" = "owner";
  const store = { id: crypto.randomUUID(), name: "CSV出力テスト店舗" };
  const products = Array.from({ length: 31 }, (_, index) => ({
    id: "P" + index.toString(16).toUpperCase().padStart(16, "0"),
    name: index === 0 ? "=SUM(1,2)" : "共通商品" + index,
    price: 10 + index, stock: index === 0 ? null : index + 1,
    taxRate: index % 2 ? 8 : 10, category: index % 2 ? "食品" : "文具",
    scanCode: index === 0 ? "0123456789012" : null,
    createdAt: 1, updatedAt: index + 1,
    deleted: index === 30,
  }));
  let requests = 0;
  const session = "f".repeat(64);
  await page.addInitScript(({ store, session }) => {
    localStorage.setItem("pos.remote", store);
    localStorage.setItem("pos.session", session);
  }, { store: store.id, session });
  await page.route("https://neglegere.com/api/pos", async route => {
    const { action } = route.request().postDataJSON();
    requests++;
    let json: unknown;
    if (action === "account") json = {
      owner: role === "owner", name: "テスト", stores: [{ ...store, role }],
      members: [], invitations: [], productBulkImport: false, deltaSync: true,
    };
    else if (action === "read") json = { role, version: 1, cursor: "export-v1", serverTime: Date.now(), data: { products } };
    else throw Error("Unexpected API action " + action);
    await route.fulfill({ json, headers: { "access-control-allow-origin": "*" } });
  });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await page.goto("/");
  await expect(button("QR・バーコードをスキャン")).toBeEnabled({timeout:30000});
  await button("商品").click();
  await expect(page.getByText("30件の商品", { exact: true })).toBeVisible();
  await page.getByRole("searchbox",{name:"商品検索"}).fill("共通");
  await productFilter(page,{category:"category:食品",sort:"price-desc"});
  await expect(page.getByText("15件の商品", { exact: true })).toBeVisible();
  await page.getByText("商品の一括登録・保存（CSV）", { exact: true }).click();
  await expect(page.getByLabel("CSV取込")).toHaveCount(0); // no import capability
  const save = button("商品CSVを保存");
  await expect(save).toBeEnabled();
  const requestCount = requests;
  const downloading = page.waitForEvent("download");
  await save.click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe("商品.csv");
  const file = await readFile(await download.path());
  expect([...file.subarray(0, 3)]).toEqual([239, 187, 191]); // UTF-8 BOM
  const parsed = Papa.parse<Record<string, string>>(file.toString("utf8"), { header: true, skipEmptyLines: true });
  expect(parsed.errors).toEqual([]);
  expect(parsed.meta.fields).toEqual(["商品番号", "商品名", "価格", "在庫", "カテゴリー", "ID", "読取コード", "税率", "原価", "メモ"]);
  expect(parsed.data).toHaveLength(30);
  expect(new Set(parsed.data.map(row => row.ID))).toEqual(new Set(products.filter(p => !p.deleted).map(p => p.id)));
  expect(parsed.data.find(row => row.ID === products[0].id)).toEqual({
    商品番号: "", 商品名: "'=SUM(1,2)", 価格: "10", 在庫: "", カテゴリー: "文具", ID: products[0].id, 読取コード: "0123456789012", 税率: "10", 原価: "", メモ: "",
  });
  expect(parsed.data.find(row => row.ID === products[1].id)).toEqual({
    商品番号: "", 商品名: "共通商品1", 価格: "11", 在庫: "2", カテゴリー: "食品", ID: products[1].id, 読取コード: "", 税率: "8", 原価: "", メモ: "",
  });
  expect(requests).toBe(requestCount); // all rows came from completed local snapshot

  // A concurrent session change cannot export a prior actor's cached products.
  let unexpectedDownloads = 0;
  page.on("download", () => unexpectedDownloads++);
  await save.evaluate(el=>{localStorage.setItem("pos.session","other-user");(el as HTMLButtonElement).click();});
  await expect(page.getByText("共有店舗を同期してからCSVを保存してください", { exact: true })).toBeVisible();
  expect(unexpectedDownloads).toBe(0);
  // Catalog publication now fails closed when the session changes, so the
  // guarded export pane may unmount. Restore the verified actor and reopen it
  // before the independent store-switch/race test.
  async function reopenExport(){
    await page.reload();
    await expect(page.getByText("30件の商品",{exact:true})).toBeVisible();
    await page.getByText("商品の一括登録・保存（CSV）",{exact:true}).click();
    await expect(save).toBeEnabled();
  }
  await page.evaluate(value => localStorage.setItem("pos.session", value), session);
  await reopenExport();

  await save.evaluate(el=>{localStorage.setItem("pos.remote",crypto.randomUUID());(el as HTMLButtonElement).click();});
  await expect(page.getByText("店舗または権限を確認し、開き直してください", { exact: true })).toBeVisible();
  expect(unexpectedDownloads).toBe(0);
  await page.evaluate(id => localStorage.setItem("pos.remote", id), store.id);
  await reopenExport();

  // Simulate a checkout acknowledgement before authoritative stock refresh.
  await page.evaluate(id => new Promise<void>((resolve, reject) => {
    const req = indexedDB.open("neglegere-pos-remote-" + id);
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const tx = req.result.transaction("sharedSync", "readwrite");
      tx.oncomplete = () => { req.result.close(); resolve(); };
      tx.onabort = () => reject(tx.error);
      const table = tx.objectStore("sharedSync"), get = table.get("snapshot");
      get.onsuccess = () => table.put({ ...get.result, dirtyProductIds: ["P0000000000000001"] });
    };
  }), store.id);
  if (await save.isEnabled()) {
    await save.click();
    await expect(page.getByText("共有店舗を同期してからCSVを保存してください", { exact: true })).toBeVisible();
  } else await expect(save).toBeDisabled();
  expect(unexpectedDownloads).toBe(0);

  // A staff member can export as before with product-write access; cashier
  // and offline users cannot reach the action.
  role = "staff";
  await page.reload();
  await expect(page.getByText("30件の商品", { exact: true })).toBeVisible();
  await page.getByText("商品の一括登録・保存（CSV）", { exact: true }).click();
  await expect(save).toBeEnabled();
  await context.setOffline(true);
  await expect(save).toHaveCount(0);
  await context.setOffline(false);
  role = "cashier";
  await page.reload();
  await expect(button("商品")).toBeDisabled();
  await expect(save).toHaveCount(0);
});

test("端末内商品のCSV入出力は従来どおりオフラインで全商品を保存できる", async ({ page, context }) => {
  await page.goto("/");
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("商品").click();
  await button("商品を登録").click();
  await page.getByLabel("商品名", { exact: true }).fill("端末内CSV商品");
  await page.getByLabel("価格（円）").fill("100");
  await button("保存する").click();
  await expect(page.getByText("1件の商品", { exact: true })).toBeVisible();
  await context.setOffline(true);
  await page.getByText("商品の一括登録・保存（CSV）", { exact: true }).click();
  await expect(page.getByLabel("CSV取込")).toBeVisible();
  const downloading = page.waitForEvent("download");
  await button("商品CSVを保存").click();
  const parsed = Papa.parse<Record<string, string>>((await readFile(await (await downloading).path())).toString("utf8"), { header: true, skipEmptyLines: true });
  expect(parsed.errors).toEqual([]);
  expect(parsed.data).toHaveLength(1);
  expect(parsed.data[0]["商品名"]).toBe("端末内CSV商品");
  expect(parsed.data[0]["価格"]).toBe("100");
});


test("1％税率選択をJSTの開始・終了時刻で更新し保存する", async ({ page }) => {
  const before = new Date("2027-03-31T14:59:59.000Z");
  await page.clock.setFixedTime(before);
  await page.goto("/");
  await page.getByRole("button",{name:"商品",exact:true}).click();
  await page.getByRole("button",{name:"商品を登録",exact:true}).click();
  const select = page.getByLabel("税込価格の税率");
  const one = select.locator('option[value="1"]');
  await expect(one).toBeDisabled();
  await page.clock.setFixedTime(new Date("2027-03-31T15:00:00.000Z"));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(one).toBeEnabled();
  await select.selectOption("1");
  await page.getByLabel("商品名").fill("期間内飲料");
  await page.getByLabel("価格（円）").fill("101");
  await page.getByRole("button",{name:"保存する",exact:true}).click();
  await expect(page.getByText("期間内飲料",{exact:true})).toBeVisible();
  await page.getByRole("button",{name:/期間内飲料/}).click();
  await expect(select).toHaveValue("1");
  await page.clock.setFixedTime(new Date("2029-03-31T15:00:00.000Z"));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(one).toBeDisabled();
  await expect(select).toHaveValue("1");
  await page.getByRole("button",{name:"保存する",exact:true}).click();
  await expect(page.getByText(/1％の税率は.*のみ利用できます/)).toBeVisible();
  await select.selectOption("8");
  await page.getByRole("button",{name:"保存する",exact:true}).click();
  await expect(page.getByRole("button",{name:/期間内飲料/})).toBeVisible();
});


test.describe("冷起動の選択テーマ", () => {
  test.use({ serviceWorkers: "block" });
  for (const mode of ["light", "dark"] as const) {
    test(`保存した${mode}テーマをSSRと商品復元の最初から適用する`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: mode === "light" ? "dark" : "light" });
      await page.addInitScript(({ theme }) => {
        Object.defineProperty(navigator, "standalone", { configurable: true, value: true });
        localStorage.setItem("pos.theme", theme);
        localStorage.setItem("pos.tab", "0");
        const frames: { shop: string; shopText: string; row: string; rowText: string; nav: string; transitionProperty: string; }[] = [];
        Object.defineProperty(window, "__startupColors", { value: frames });
        function sample() {
          const shop = document.querySelector(".shop-select");
          const row = document.querySelector(".product-swipe-content");
          const tab = document.querySelector('nav button[aria-current="false"]');
          const shopStyle = shop && getComputedStyle(shop);
          const rowStyle = row && getComputedStyle(row);
          const tabStyle = tab && getComputedStyle(tab);
          // The shop selector is intentionally mounted only after the
          // local store is opened in IndexedDB; SSR contains the bottom nav.
          if (tabStyle && document.body && getComputedStyle(document.body).backgroundColor !== "rgba(0, 0, 0, 0)") {
            frames.push({
              shop: shopStyle?.backgroundColor ?? "",
              shopText: shopStyle?.color ?? "",
              row: rowStyle?.backgroundColor ?? "",
              rowText: rowStyle?.color ?? "",
              nav: tabStyle.color,
              transitionProperty: tabStyle.transitionProperty,
            });
          }
          if (frames.length < 1200) requestAnimationFrame(sample);
        }
        requestAnimationFrame(sample);
      }, { theme: mode });

      await page.goto("/");
      await page.getByRole("button", { name: "商品を登録", exact: true }).click();
      await page.getByLabel("商品名", { exact: true }).fill("冷起動商品");
      await page.getByLabel("価格（円）", { exact: true }).fill("110");
      await page.getByRole("button", { name: "保存する", exact: true }).click();
      await expect(page.locator(".product-swipe-content")).toBeVisible();

      // Hold the JS chunks so SSR's first paint is observed separately
      // from hydration and IndexedDB product restoration.
      const hydration = Promise.withResolvers<void>();
      await page.route("**/_next/static/chunks/*.js", async route => {
        await hydration.promise;
        await route.continue();
      });
      const paper = mode === "light" ? "rgb(255, 255, 255)" : "rgb(46, 37, 30)";
      const ink = mode === "light" ? "rgb(75, 46, 30)" : "rgb(248, 241, 230)";
      const ordinaryNav = ink;
      const shop = page.locator(".shop-select");
      try {
        await page.reload({ waitUntil: "commit" });
        await expect(page.locator("html")).toHaveAttribute("data-theme", mode);
        await expect(page.locator("html")).toHaveCSS("color-scheme", mode);
        // SSR has the main nav but not the asynchronously opened shop.
        await expect(page.locator('nav button[aria-current="false"]').first()).toHaveCSS("color", ordinaryNav);
        await expect(page.locator("html")).not.toHaveAttribute("data-pos-control-interacted");
      } finally { hydration.resolve(); }
      await expect(shop).toHaveCSS("background-color", paper);
      await expect(shop).toHaveCSS("color", ink);
      const row = page.locator(".product-swipe-content");
      await expect(row).toContainText("冷起動商品");
      await expect(row).toHaveCSS("background-color", paper);
      // Wait real animation frames to catch a 140ms interpolation if it
      // appears during hydration or initial IndexedDB paint.
      await expect.poll(async () => page.evaluate(() => {
        const frames = (window as unknown as { __startupColors: { row: string }[] }).__startupColors;
        return frames.filter(frame => frame.row).length;
      })).toBeGreaterThan(10);
      const frames = await page.evaluate(() => (window as unknown as {
        __startupColors: { shop: string; shopText: string; row: string; rowText: string; nav: string; transitionProperty: string; }[];
      }).__startupColors);
      expect(frames.length).toBeGreaterThan(10);
      for (const frame of frames) {
        if (frame.shop) {
          expect(frame.shop).toBe(paper);
          expect(frame.shopText).toBe(ink);
        }
        expect(frame.nav).toBe(ordinaryNav);
        expect(frame.transitionProperty).not.toMatch(/(?:^|,\s*)(?:all|color|background(?:-color)?)(?:,|$)/);
        if (frame.row) {
          expect(frame.row).toBe(paper);
          expect(frame.rowText).toBe(ink);
        }
      }
      await page.getByRole("button", { name: "設定", exact: true }).click();
      await expect(page.locator("html")).not.toHaveAttribute("data-pos-control-interacted");
      expect(await page.locator("nav button").first().evaluate(button => getComputedStyle(button).transitionProperty)).not.toMatch(/(?:^|,\s*)(?:all|color|background(?:-color)?)(?:,|$)/);
    });
  }
});

test("商品写真の背景編集は明示選択まで元画像を保持し、結果を未保存の下書きだけに反映する", async ({ page, context }) => {
  let requests = 0;
  const editor = "https://neglegere.com/pos-background-editor";
  // The bridge stands in for the separately deployed editor. The origin,
  // postMessage Blob transfer, sandbox, and parent UI are real browser paths.
  await context.route(editor, async route => {
    requests++;
    await route.fulfill({ contentType: "text/html", body: `<!DOCTYPE html><meta name="viewport" content="width=device-width"><script>
      const session=new URLSearchParams(location.hash.slice(1)).get("session");
      const post=(type,more={},token=session)=>parent.postMessage({type:"pos-background:"+type,version:1,session:token,...more},"*");
      let calls=0;
      addEventListener("message",e=>{
        if(e.source!==parent||e.data.type!=="pos-background:init"||e.data.session!==session) return;
        calls++;
        document.getElementById("received").textContent=[calls,e.data.image instanceof Blob,e.data.image.type,Object.keys(e.data).sort().join(",")].join("|");
      });
      async function finish(kind){
        const canvas=document.createElement("canvas");
        canvas.width=kind==="oversize"?961:60; canvas.height=40;
        const ctx=canvas.getContext("2d");ctx.fillStyle="red";ctx.fillRect(0,0,canvas.width,canvas.height);
        const blob=await new Promise(r=>canvas.toBlob(r,"image/jpeg"));
        post("result",{image:kind==="bad"?new Blob(["not a jpeg"],{type:"image/jpeg"}):blob},kind==="stale"?"stale":session);
      }
      addEventListener("DOMContentLoaded",()=>{post("ready");post("ready");});
      </script><p id="received"></p><button onclick="finish('ok')">result</button><button onclick="finish('bad')">bad</button>
      <button onclick="finish('oversize')">oversize</button><button onclick="finish('stale')">stale</button><button onclick="post('cancel')">cancel</button>` });
  });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto("/");
  await button("商品").click();
  await button("商品を登録").click();
  await expect(button("背景を変更")).toHaveCount(0);
  await button("画像を追加").click();
  await button("絵文字を使う").click();
  await page.getByRole("button", {name:"🍪",exact:true}).click();
  await expect(button("背景を変更")).toHaveCount(0);
  await page.getByLabel("商品名").fill("背景テスト");
  await page.getByLabel("価格（円）").fill("123");
  await page.getByLabel("在庫数").fill("7");
  await page.getByLabel("商品写真",{exact:true}).setInputFiles({name:"product.png",mimeType:"image/png",buffer:await QR.toBuffer("background test")});
  const photo = page.getByAltText("商品画像プレビュー");
  await expect(photo).toBeVisible();
  // The previous emoji preview remains visible while the new photo is resized.
  // Capture the actual photo only after its background action becomes enabled.
  await expect(button("背景を変更")).toBeEnabled();
  const original = await photo.getAttribute("src");
  expect(requests).toBe(0);
  const dialog=page.getByRole("dialog",{name:"背景を編集"});
  const inner=page.frameLocator('iframe[title="商品画像の背景編集"]');
  const open = async () => {
    await button("背景を変更").click();
    await expect(dialog).toBeVisible();
    await expect(inner.locator("#received")).toHaveText("1|true|image/jpeg|image,session,type,version");
    await expect(dialog.locator("iframe")).toHaveAttribute("sandbox","allow-scripts allow-same-origin");
    await expect(dialog.locator("iframe")).toHaveAttribute("referrerpolicy","no-referrer");
  };
  await open();
  await inner.getByRole("button",{name:"stale",exact:true}).click();
  await page.evaluate(() => {
    const frame = document.querySelector<HTMLIFrameElement>('iframe[title="商品画像の背景編集"]')!;
    const session = new URLSearchParams(new URL(frame.src).hash.slice(1)).get("session");
    const data = {type:"pos-background:cancel",version:1,session};
    window.dispatchEvent(new MessageEvent("message",{origin:"https://evil.invalid",source:frame.contentWindow,data}));
    window.dispatchEvent(new MessageEvent("message",{origin:"https://neglegere.com",source:window,data}));
  });
  await expect(dialog).toBeVisible();
  await expect(button("この画像を使う")).toHaveCount(0);
  // Header close cancels while editing, without changing the draft.
  await expect(photo).toHaveAttribute("src", original!);
  await dialog.getByRole("button",{name:"背景変更を閉じる",exact:true}).click();
  await expect(dialog).toHaveCount(0);
  await expect(photo).toHaveAttribute("src",original!);
  await open();
  await inner.getByRole("button",{name:"bad",exact:true}).click();
  await expect(dialog.getByRole("alert")).toContainText("元の画像は保持");
  await dialog.getByRole("button",{name:"背景変更を閉じる",exact:true}).click();
  await expect(photo).toHaveAttribute("src",original!);
  await open();
  await inner.getByRole("button",{name:"oversize",exact:true}).click();
  await expect(dialog.getByRole("alert")).toContainText("元の画像は保持");
  await dialog.getByRole("button",{name:"背景変更を閉じる",exact:true}).click();
  await expect(photo).toHaveAttribute("src",original!);
  await open();
  // Child result is the user's explicit use-this-image action. One tap
  // applies a validated JPEG to the draft and closes the editor, not the DB.
  await inner.getByRole("button",{name:"result",exact:true}).click();
  await expect(dialog).toHaveCount(0);
  await expect(photo).not.toHaveAttribute("src",original!);
  const changed=await photo.getAttribute("src");
  expect(changed).toMatch(/^data:image\/jpeg;base64,/);
  expect(await page.evaluate(() => new Promise<number>((resolve,reject)=>{
    const open=indexedDB.open("neglegere-pos");
    open.onerror=()=>reject(open.error);
    open.onsuccess=()=>{
      const db=open.result;
      const tx=db.transaction(["products","productImages"]);
      const count=tx.objectStore("products").count();
      tx.oncomplete=()=>{resolve(count.result);db.close();};
      tx.onerror=()=>{reject(tx.error);db.close();};
    };
  }))).toBe(0);
  await expect(page.getByLabel("商品名")).toHaveValue("背景テスト");
  await expect(page.getByLabel("価格（円）")).toHaveValue("123");
  await expect(page.getByLabel("在庫数")).toHaveValue("7");
  await open();
  await inner.getByRole("button",{name:"cancel",exact:true}).click();
  await expect(dialog).toHaveCount(0);
  await expect(photo).toHaveAttribute("src",changed!);
  const beforeOffline = requests;
  await context.setOffline(true);
  await page.evaluate(() => {
    Object.defineProperty(navigator,"onLine",{value:false,configurable:true});
    window.dispatchEvent(new Event("offline"));
  });
  await button("背景を変更").click();
  await expect(page.getByText("オフラインです。接続が復旧してから背景を変更してください。")).toBeVisible();
  await expect(dialog).toHaveCount(0);
  expect(requests).toBe(beforeOffline);
  await button("保存する").click();
  await page.getByRole("button",{name:/背景テスト/}).click();
  await expect(photo).toHaveAttribute("src",changed!);
  await expect(page.getByLabel("価格（円）")).toHaveValue("123");
});

test("共有店舗の背景編集は店舗・権限・通信の有効範囲に限定する", async ({ page, context }) => {
  test.setTimeout(90000); // distinct actor/role cases re-open and verify the authorized UI
  let role = "owner";
  let requests = 0;
  const store = { id: "99ef7e42-8908-4f1e-a35c-0148239edcd3", name: "画像編集テスト" };
  const session = "f".repeat(64);
  await page.addInitScript(({ store, session }) => {
    localStorage.setItem("pos.remote", store);
    localStorage.setItem("pos.session", session);
  }, {store:store.id,session});
  await page.route("https://neglegere.com/api/pos", async route => {
    const {action}=route.request().postDataJSON();
    let json: unknown;
    if(action==="account") json={owner:role==="owner",name:"テスト",stores:[{...store,role}],members:[],invitations:[],productScanCodes:true,deltaSync:true};
    else if(action==="read") json={role,version:1,cursor:"image-test-v1",serverTime:Date.now(),data:{products:[]}};
    else throw Error("Unexpected API "+action);
    await route.fulfill({json,headers:{"access-control-allow-origin":"*"}});
  });
  await context.route("https://neglegere.com/pos-background-editor",async route=>{
    requests++;
    await route.fulfill({contentType:"text/html",body:`<!DOCTYPE html><script>
    const session=new URLSearchParams(location.hash.slice(1)).get("session");
    addEventListener("message", event=>{if(event.source===parent&&event.data.session===session) document.body.textContent="ready";});
    addEventListener("DOMContentLoaded",()=>parent.postMessage({type:"pos-background:ready",version:1,session},"*"));
    </script><body></body>`});
  });
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  const image=await QR.toBuffer("background permission");
  async function openFreshDraft(){
    await button("商品").click();
    await button("商品を登録").click();
    await page.getByLabel("商品写真",{exact:true}).setInputFiles({name:"test.png",mimeType:"image/png",buffer:image});
    await expect(button("背景を変更")).toBeEnabled();
  }
  async function restoreActor(){
    // Reauthenticate before independent cases. Never reuse a previous
    // actor's draft after the authorization-aware catalog unmounts it.
    await page.evaluate(value=>localStorage.setItem("pos.session",value),session);
    await page.reload();
    await openFreshDraft();
  }
  await page.goto("/");
  await expect(button("QR・バーコードをスキャン")).toBeEnabled();
  await openFreshDraft();
  // A session change before opening cannot send the old draft bytes.
  // Exercise the race in one task, before React can detach the old button.
  // The existing action guard still has to refuse a stale click.
  await button("背景を変更").evaluate(el=>{
    localStorage.setItem("pos.session","other-user");
    (el as HTMLButtonElement).click();
  });
  await expect(page.getByText(/店舗または権限を確認し、開き直してください/).first()).toBeVisible();
  await expect(button("背景を変更")).toHaveCount(0);
  await expect(page.getByAltText("商品画像プレビュー")).toHaveCount(0);
  expect(requests).toBe(0);
  await restoreActor();
  await button("背景を変更").click();
  const dialog=page.getByRole("dialog",{name:"背景を編集"});
  await expect(dialog).toBeVisible();
  await expect(page.frameLocator('iframe[title="商品画像の背景編集"]').locator("body")).toHaveText("ready");
  await page.evaluate(()=>{
    localStorage.setItem("pos.session","other-user");
    // Real cross-tab actor change delivers a storage event.
    window.dispatchEvent(new StorageEvent("storage",{key:"pos.session",newValue:"other-user"}));
  });
  await expect(dialog).toHaveCount(0);
  await expect(page.getByAltText("商品画像プレビュー")).toHaveCount(0);
  await expect(button("背景を変更")).toHaveCount(0);
  expect(requests).toBe(1);
  await restoreActor();
  await context.setOffline(true);
  // Chromium's network emulation may not dispatch the browser offline event
  // while an intercepted iframe is active. Explicitly deliver the same
  // signal a real device receives, while the network itself stays offline.
  await page.evaluate(() => {
    Object.defineProperty(navigator,"onLine",{value:false,configurable:true});
    window.dispatchEvent(new Event("offline"));
  });
  // Offline may make the shared product form disappear; in either case
  // the editor cannot be opened and no additional image is sent.
  await expect.poll(()=>page.evaluate(()=>navigator.onLine)).toBe(false);
  // Read both absence and disabled state in a single DOM snapshot. A separate
  // count() followed by isDisabled() races with a shared-store form unmount:
  // isDisabled can wait for a button that has already disappeared.
  await expect.poll(()=>button("背景を変更").evaluateAll(nodes=>
    nodes.every(node=>(node as HTMLButtonElement).disabled))).toBe(true);
  // Even a synthetic click on a remaining disabled DOM node must not open
  // the external editor or transmit a second image.
  await button("背景を変更").evaluateAll(nodes=>nodes.forEach(node=>
    node.dispatchEvent(new MouseEvent("click",{bubbles:true}))));
  await expect(dialog).toHaveCount(0);
  expect(requests).toBe(1);
  role="cashier";
  await context.setOffline(false);
  await page.evaluate(() => { Reflect.deleteProperty(navigator,"onLine");window.dispatchEvent(new Event("online")); });
  await page.reload();
  await expect(button("商品")).toBeDisabled();
  await expect(button("背景を変更")).toHaveCount(0);
});

test("複数ページ印刷は1ページだけプレビューし、全ページのPDFを保存", async ({ page }) => {
  await page.goto("/");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("商品").click();
  await button("商品を登録").click();
  await page.getByLabel("商品名").fill("複数ページ商品");
  await page.getByLabel("価格（円）").fill("100");
  await button("保存する").click();
  await button("バーコード").click();
  await button("印刷する商品を選ぶ").click();
  // A4 medium label: 3 columns x 9 rows, 28 copies gives two pages.
  await page.getByLabel("複数ページ商品の枚数").fill("28");
  await button("決定").click();
  await page.getByRole("button", { name: /プレビューを作成/ }).click();
  const image = page.locator("#sheets img");
  await expect(image).toHaveCount(1);
  await expect(image).toHaveAttribute("alt", "プレビュー 1");
  await expect(page.getByText("1 / 2 ページ", { exact: true })).toBeVisible();
  expect(await image.evaluate(async (el: HTMLImageElement) => {
    await el.decode();
    return [el.naturalWidth, el.naturalHeight];
  })).toEqual([2520, 3564]);
  await expect(button("前へ")).toBeDisabled();
  const zoom = page.getByRole("group", { name: "プレビューの拡大・縮小" });
  await expect(zoom.getByLabel("表示倍率")).toHaveText("100%");
  await zoom.getByRole("button",{name:"拡大",exact:true}).click();
  await expect(zoom.getByLabel("表示倍率")).toHaveText("150%");
  const paper = page.getByRole("region",{name:"用紙プレビュー"});
  await expect(paper).toHaveAttribute("data-zoomed","");
  const transform = await image.evaluate(el=>el.style.transform);
  await paper.focus();
  await paper.press("ArrowLeft");
  expect(await image.evaluate(el=>el.style.transform)).not.toBe(transform);
  await zoom.getByRole("button",{name:"元に戻す"}).click();
  await expect(zoom.getByLabel("表示倍率")).toHaveText("100%");
  if (page.context().browser()?.browserType().name() === "chromium") {
    // Real two-finger input rather than invoking the component handler.
    await paper.scrollIntoViewIfNeeded();
    const box = (await paper.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = Math.max(130, Math.min(page.viewportSize()!.height - 140, box.y + 150));
    const client = await page.context().newCDPSession(page);
    await client.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x:x-25,y,id:0},{x:x+25,y,id:1}]});
    await client.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{x:x-45,y,id:0},{x:x+45,y,id:1}]});
    await client.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
    await expect(paper).toHaveAttribute("data-zoomed","");
    await expect(zoom.getByLabel("表示倍率")).not.toHaveText("100%");
    const beforeDrag=await image.evaluate(el=>el.style.transform);
    await client.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x,y,id:0}]});
    await client.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{x:x+32,y:y+10,id:0}]});
    await client.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
    expect(await image.evaluate(el=>el.style.transform)).not.toBe(beforeDrag);
    await zoom.getByRole("button",{name:"元に戻す"}).click();
    await client.detach();
  }
  await zoom.getByRole("button",{name:"拡大",exact:true}).click();
  await button("次へ").click();
  await expect(zoom.getByLabel("表示倍率")).toHaveText("100%");
  await expect(image).toHaveCount(1);
  await expect(image).toHaveAttribute("alt", "プレビュー 2");
  await expect(button("次へ")).toBeDisabled();
  await expect(page.getByText("2 / 2 ページ", { exact: true })).toBeVisible();
  await button("前へ").click();
  await expect(image).toHaveAttribute("alt", "プレビュー 1");
  // Delay only the next encoding, to exercise the real cancel UI while
  // PDF generation is in flight and then retry without losing the selection.
  await page.evaluate(() => {
    const original = HTMLCanvasElement.prototype.toBlob;
    const hold = Promise.withResolvers<void>();
    (window as unknown as { releasePrintBlob: () => void }).releasePrintBlob = hold.resolve;
    HTMLCanvasElement.prototype.toBlob = function(callback, type, quality) {
      HTMLCanvasElement.prototype.toBlob = original;
      original.call(this, (blob) => { void hold.promise.then(() => callback(blob)); }, type, quality);
    };
  });
  await button("PDFを保存").click();
  const overlay = page.locator(".loading-overlay:visible");
  await expect(overlay.getByRole("progressbar")).toHaveAttribute("aria-valuemax", "2");
  await expect(overlay.getByText("0 / 2 ページ")).toBeVisible();
  const cancel = overlay.getByRole("button", { name: "中止" });
  await expect(cancel).toBeVisible({ timeout: 8000 });
  await expect(cancel.locator("svg")).toBeVisible();
  await cancel.click();
  await page.evaluate(() => (window as unknown as { releasePrintBlob: () => void }).releasePrintBlob());
  await expect(overlay).toHaveCount(0);
  await expect(image).toHaveAttribute("alt", "プレビュー 1");
  await expect(page.getByText("1 / 2 ページ", { exact: true })).toBeVisible();
  const saving = page.waitForEvent("download");
  await button("PDFを保存").click();
  const pdf = await PDFDocument.load(await readFile(await (await saving).path()));
  expect(pdf.getPageCount()).toBe(2);
  expect(pdf.getPage(0).getWidth()).toBeCloseTo(210 * 72 / 25.4, 4);
  expect(pdf.getPage(1).getHeight()).toBeCloseTo(297 * 72 / 25.4, 4);
  await button("戻る").click();
  await expect(page.locator("main fieldset").getByText(/1商品を選択中・28枚/)).toBeVisible();
  await page.getByLabel("用紙").selectOption("L");
  await page.getByRole("button", { name: /プレビューを作成/ }).click();
  await expect(image).toHaveCount(1);
  expect(await image.evaluate(async (el: HTMLImageElement) => {
    await el.decode();
    return [el.naturalWidth, el.naturalHeight];
  })).toEqual([1068, 1524]);
  await button("次へ").click();
  await expect(image).toHaveAttribute("alt", "プレビュー 2");
  const jpeg = page.waitForEvent("download");
  await button("JPEGを保存（2）").click();
  const file = await jpeg;
  expect(file.suggestedFilename()).toBe("印刷2.jpg");
  expect((await readFile(await file.path())).subarray(0, 2)).toEqual(Buffer.from([255, 216]));
});

test("100ページの実ラベルPDFを一枚ずつ生成し、101ページを拒否する", async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto("/");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("商品").click();
  await button("商品を登録").click();
  await page.getByLabel("商品名").fill("100ページ実印刷");
  await page.getByLabel("価格（円）").fill("1234");
  await button("保存する").click();
  await button("バーコード").click();
  await page.getByLabel("ラベルサイズ").selectOption("カスタム");
  await page.getByLabel("幅（mm）").fill("200");
  await page.getByLabel("高さ（mm）").fill("150");
  // A4 standard margins: 200 x 287 mm -> exactly one label per page.
  await button("印刷する商品を選ぶ").click();
  await page.getByLabel("100ページ実印刷の枚数").fill("101");
  await button("決定").click();
  await page.getByRole("button", { name: /プレビューを作成/ }).click();
  await expect(page.getByText("一度に100ページ以内で作成してください", { exact: true })).toBeVisible();
  await expect(page.locator("#sheets")).toHaveCount(0);
  await button("印刷する商品を選ぶ").click();
  await page.getByLabel("100ページ実印刷の枚数").fill("100");
  await button("決定").click();
  await page.getByRole("button", { name: /プレビューを作成/ }).click();
  await expect(page.getByText("1 / 100 ページ")).toBeVisible();
  await expect(page.locator("#sheets img")).toHaveCount(1);
  const start = Date.now();
  const saving = page.waitForEvent("download", { timeout: 150_000 });
  await button("PDFを保存").click();
  await expect(page.locator(".loading-overlay:visible").getByRole("progressbar")).toHaveAttribute("aria-valuemax", "100");
  const bytes = await readFile(await (await saving).path());
  const pdf = await PDFDocument.load(bytes);
  expect(pdf.getPageCount()).toBe(100);
  expect(pdf.getPage(99).getWidth()).toBeCloseTo(210 * 72 / 25.4, 4);
  expect(pdf.getPage(99).getHeight()).toBeCloseTo(297 * 72 / 25.4, 4);
  expect(bytes.length).toBeLessThan(96 * 1024 * 1024);
  console.log("100-page A4 PDF (bytes/ms)", bytes.length, Date.now() - start);
  await expect(page.locator("#sheets img")).toHaveCount(1);
  await expect(page.getByText("PDF作成済み（100ページ）")).toBeVisible();
});

test("iOS PWAの背景編集は見出しと44px閉じるボタンを保ちiframe全高を確保する", async ({ page, context }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "standalone", { value: true }));
  await page.emulateMedia({ reducedMotion: "reduce" });
  let opened = 0;
  await context.route("https://neglegere.com/pos-background-editor", async route => {
    opened++;
    await route.fulfill({ contentType: "text/html", body: `<!DOCTYPE html><meta name="viewport" content="width=device-width"><body style="margin:0;font-family:system-ui"><p id="ready"></p><script>
      const session=new URLSearchParams(location.hash.slice(1)).get("session");
      addEventListener("message", e=>{if(e.source===parent&&e.data.type==="pos-background:init"&&e.data.session===session)document.getElementById("ready").textContent="ready"});
      parent.postMessage({type:"pos-background:ready",version:1,session},"*");
      </script></body>` });
  });
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-ios-standalone", "");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("商品").click();
  await button("商品を登録").click();
  await page.getByLabel("商品写真", { exact: true }).setInputFiles({ name:"test.png", mimeType:"image/png", buffer:await QR.toBuffer("layout test") });
  const photo = page.getByAltText("商品画像プレビュー");
  await expect(photo).toBeVisible();
  const original = await photo.getAttribute("src");
  await expect(page.getByLabel("商品名")).toHaveCSS("-webkit-tap-highlight-color", "rgba(0, 0, 0, 0)");
  const dialog = page.getByRole("dialog", { name: "背景を編集", exact: true });
  const close = dialog.getByRole("button", { name: "背景変更を閉じる", exact: true });
  for (const [width, height] of [[375,667],[390,844]]) {
    await page.setViewportSize({ width, height });
    await button("背景を変更").click();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("heading", { name: "背景を編集" })).toBeVisible();
    await expect(close).toBeVisible();
    await expect(dialog.locator("iframe")).toBeVisible();
    await expect(page.frameLocator('iframe[title="商品画像の背景編集"]').locator("#ready")).toHaveText("ready");
    await expect(dialog.getByRole("button", { name:"この画像を使う" })).toHaveCount(0);
    await expect(dialog.getByRole("button", { name:"キャンセル" })).toHaveCount(0);
    await expect(close).toHaveCSS("-webkit-tap-highlight-color", "rgba(0, 0, 0, 0)");
    const boxes = await dialog.evaluate((node) => {
      const bounds = node.getBoundingClientRect();
      const heading = node.querySelector(".background-editor-heading")!.getBoundingClientRect();
      const title = node.querySelector("h2")!.getBoundingClientRect();
      const button = node.querySelector(".background-editor-heading button")!;
      const close = button.getBoundingClientRect();
      const frame = node.querySelector("iframe")!.getBoundingClientRect();
      const hit = document.elementFromPoint(close.x + close.width/2, close.y + close.height/2);
      return { width:bounds.width,height:bounds.height, headingHeight:heading.height, headingBottom:heading.bottom,
        titleCenter: title.x+title.width/2, dialogCenter: bounds.x+bounds.width/2,
        closeWidth:close.width,closeHeight:close.height, frameWidth:frame.width, frameHeight:frame.height,frameTop:frame.top,
        frameBottom:frame.bottom,dialogBottom:bounds.bottom,hit:hit===button||button.contains(hit),scrollWidth:node.scrollWidth };
    });
    expect(boxes.width).toBeCloseTo(width,0);
    expect(boxes.height).toBeCloseTo(height,0);
    expect(boxes.headingHeight).toBeGreaterThanOrEqual(44);
    expect(boxes.headingHeight).toBeLessThanOrEqual(100);
    expect(boxes.titleCenter).toBeCloseTo(boxes.dialogCenter,0);
    expect(boxes.closeWidth).toBeCloseTo(44,0);
    expect(boxes.closeHeight).toBeCloseTo(44,0);
    expect(boxes.frameWidth).toBeCloseTo(width,0);
    expect(boxes.frameHeight).toBeGreaterThan(height-101);
    expect(boxes.frameTop).toBeCloseTo(boxes.headingBottom,0);
    expect(boxes.frameBottom).toBeCloseTo(boxes.dialogBottom,0);
    expect(boxes.scrollWidth).toBeLessThanOrEqual(width);
    expect(boxes.hit).toBe(true);
    // Keyboard mode still exposes a focus indication; no blanket outline
    // suppression is introduced by disabling the native tap highlight.
    await page.keyboard.press("Tab");
    await close.focus();
    expect(await close.evaluate(node => node.matches(":focus-visible"))).toBe(true);
    await close.tap();
    await expect(dialog).toHaveCount(0);
    await expect(photo).toHaveAttribute("src", original!);
  }
  expect(opened).toBe(2);
});

test("招待・スタッフ編集の権限比較が正確で選択を変えない", async ({ page, context }) => {
  const store = { id: crypto.randomUUID(), name: "権限説明店舗", role: "owner" };
  const member = { staff: crypto.randomUUID(), store: store.id, role: "staff", name: "テストスタッフ" };
  let writes = 0;
  await page.addInitScript((id) => {
    localStorage.setItem("pos.remote", id);
    localStorage.setItem("pos.session", "a".repeat(64));
  }, store.id);
  await page.route("https://neglegere.com/api/pos", async route => {
    const { action } = route.request().postDataJSON();
    let json: unknown;
    if (action === "account") json = { owner: true, stores: [store], members: [member], invitations: [] };
    else if (action === "read") json = { role: "owner", version: 1, data: {
      products: [], productImages: [], categories: [], sales: [], saleItems: [], paymentQrs: [],
    } };
    else { writes++; throw Error("unexpected mutation " + action); }
    await route.fulfill({ json, headers: { "access-control-allow-origin": "*" } });
  });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await page.setViewportSize({ width: 320, height: 680 });
  await page.goto("/");
  await expect(page.locator(".shop-select")).toContainText(store.name);
  await button("設定").click();
  await button("スタッフ・招待").click();
  const role = page.getByRole("radio",{name:/レジのみ/});
  await expect(role).not.toBeChecked();
  await expect(button("招待を発行")).toBeDisabled();
  await role.check();
  const help = button("権限の詳細を見る");
  const dialog = page.getByRole("dialog", { name: "権限について" });
  await help.click();
  await expect(dialog).toBeVisible();
  const table = dialog.getByRole("table", { name: "スタッフとレジのみの権限比較" });
  await expect(table.getByRole("columnheader")).toHaveText(["操作", "スタッフ", "レジのみ"]);
  const expected = [
    ["スキャン・会計", "可能", "可能"],
    ["商品登録・編集・削除", "可能", "不可"],
    ["バーコード印刷", "可能", "不可"],
    ["売上確認・出力", "可能", "不可"],
    ["返品・返金・会計取消", "不可", "不可"],
    ["レジ締め", "不可", "不可"],
    ["決済QR設定", "不可", "不可"],
    ["店舗・スタッフ管理", "不可", "不可"],
  ];
  for (const [label, staff, cashier] of expected) {
    const row = table.getByRole("row").filter({ has: page.getByRole("rowheader", { name: label, exact: true }) });
    await expect(row.getByRole("cell")).toHaveText([staff, cashier]);
  }
  await expect(dialog).toContainText("参加済みスタッフは「この店舗から外す」");
  await expect(dialog).toContainText("管理者は表のすべての操作が可能");
  const bounds = await dialog.boundingBox();
  expect(bounds).not.toBeNull();
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(320);
  expect(bounds!.height).toBeLessThanOrEqual(680);
  expect(await table.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.keyboard.press("Tab");
  await expect(dialog.locator("button:focus")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(role).toBeChecked();
  await expect(help).toBeFocused();
  await help.click();
  await dialog.getByRole("button",{name:"権限の説明を閉じる",exact:true}).click();
  await expect(role).toBeChecked();
  await help.click();
  await dialog.getByRole("button",{name:"閉じる",exact:true}).click();
  await expect(role).toBeChecked();
  // Use a physical gesture starting in the right half, not the edge.
  await help.click();
  await expect(dialog).toBeVisible();
  const box = (await dialog.boundingBox())!;
  const x = box.x + box.width*.54, y = box.y + 65;
  const client = await context.newCDPSession(page);
  await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  for (const distance of [25, 65, 110])
    await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x + distance, y }] });
  await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await client.detach();
  await expect(dialog).toHaveCount(0);
  await expect(role).toBeChecked();
  await page.emulateMedia({ colorScheme: "dark" });
  await help.click();
  await expect(dialog).toHaveCSS("background-color", "rgb(46, 37, 30)");
  await expect(dialog.locator(".role-guide-allowed").first()).toHaveCSS("color", "rgb(181, 220, 181)");
  await dialog.getByRole("button",{name:"閉じる",exact:true}).click();
  await page.getByRole("button",{name:/スタッフ一覧/}).click();
  await page.getByRole("button",{name:/テストスタッフ.*権限を編集/}).click();
  const selection=page.getByRole("group",{name:"スタッフの権限"});
  const staffRole=selection.getByRole("radio",{name:/スタッフ/});
  const cashierRole=selection.getByRole("radio",{name:/レジのみ/});
  await expect(selection.getByRole("radio")).toHaveCount(2);
  await expect(staffRole).toBeChecked();
  await expect(button("変更を保存")).toBeDisabled();
  await cashierRole.check();
  await button("権限について").click();
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("この店舗から外す");
  await dialog.getByRole("button",{name:"閉じる",exact:true}).click();
  await expect(cashierRole).toBeChecked();
  await expect(button("この店舗から外す")).toBeVisible();
  await button("戻る").click();
  await page.getByRole("dialog",{name:"変更を破棄しますか？"}).getByRole("button",{name:"破棄して戻る"}).click();
  await button("戻る").click();
  await expect(role).toBeChecked();
  expect(writes).toBe(0);
});

test("お支払いの鉛筆で金額だけを変更し現金・領収書・反転・カートを保つ", async ({ page, context }) => {
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await page.clock.setFixedTime(new Date("2027-04-01T03:00:00Z"));
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto("/");
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await context.setOffline(true);
  await button("商品").click();
  const rates = [0, 1, 8, 10];
  for (const rate of rates) {
    await button("商品を登録").click();
    await page.getByLabel("商品名").fill("商品" + rate);
    await page.getByLabel("価格（円）").fill("100");
    await page.getByLabel("税込価格の税率").selectOption(String(rate));
    await page.getByLabel("在庫数").fill("5");
    await button("保存する").click();
    await expect(page.getByText("商品" + rate, {exact:true})).toBeVisible();
  }
  await button("レジ").click();
  for (const rate of rates) {
    await button("商品一覧から追加").click();
    await selectRegisterPickerProduct(page,"商品" + rate);
  }
  await button("会計へ進む").click();
  const summary = page.locator(".payment-amount-summary");
  await expect(summary).toContainText("¥400");
  await expect(summary.locator(".payment-amount-discount")).toHaveCount(0);
  const pencil = button("会計金額を変更");
  const bounds = (await pencil.boundingBox())!;
  expect(bounds.width).toBeGreaterThanOrEqual(44);
  expect(bounds.height).toBeGreaterThanOrEqual(44);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(320);
  const dialog = page.getByRole("dialog", { name: "会計金額を変更" });
  const input = dialog.getByLabel("変更後の会計金額");
  await page.getByLabel("お預かり（円）").fill("500");
  await pencil.click();
  await expect(input).toHaveValue("400");
  for (const invalid of ["", "-1", "1.5", "401"]) {
    await input.fill(invalid);
    await expect(dialog.getByRole("button", {name:"変更を反映"})).toBeDisabled();
  }
  await input.fill("299");
  await expect(dialog).toContainText("−¥101");
  await dialog.getByRole("button",{name:"金額変更を閉じる"}).click();
  await page.getByRole("dialog",{name:"変更を破棄しますか？"}).getByRole("button",{name:"破棄して戻る"}).click();
  await expect(summary).toContainText("¥400");
  await pencil.click();
  await input.fill("399");
  await button("変更を反映").click();
  await expect(summary).toContainText("¥399");
  await expect(summary).toContainText("商品合計 ¥400");
  await expect(summary).toContainText("会計値引き −¥1");
  await expect(page.getByLabel("お預かり（円）")).toHaveValue("500");
  await expect(page.getByText("¥101",{exact:true})).toBeVisible();
  await button("領収書（見本・発行）").click();
  await button("今までの手書き用の見本を見る").click();
  const receipt=page.getByRole("dialog",{name:"領収書の見本"});
  await expect(receipt).toContainText("¥399－");
  for (const rate of [1,8,10]) await expect(receipt).toContainText(rate+"％対象（税込）");
  await expect(receipt).toContainText("税設定なし");
  await receipt.getByRole("button",{name:"閉じる"}).click();
  await button("お客さま向けに反転").click();
  const customer=page.getByRole("dialog",{name:"お客さま向け会計表示"});
  await expect(customer).toContainText("¥399");
  await customer.getByRole("button",{name:"戻る"}).click();
  await pencil.click();
  await button("元の金額に戻す").click();
  await expect(input).toHaveValue("400");
  await button("変更を反映").click();
  await expect(summary.locator(".payment-amount-discount")).toHaveCount(0);
  await pencil.click();
  await input.fill("399");
  await button("変更を反映").click();
  await button("戻る").click();
  await expect(page.getByLabel("値引き（円）")).toHaveValue("1");
  await button("増やす").first().click();
  await expect(page.getByLabel("値引き（円）")).toHaveValue("");
  await button("減らす").first().click();
  await button("会計へ進む").click();
  await expect(summary).toContainText("¥400");
  await pencil.click();
  await input.fill("399");
  await button("変更を反映").click();
  await page.getByLabel("支払い方法").selectOption("クレジットカード");
  await expect(page.getByLabel("お預かり（円）")).toHaveCount(0);
  await button("会計を完了").click();
  await expect(page.getByRole("status").filter({hasText:"会計完了"})).toBeVisible();
  await button("売上").click();
  await expect(page.getByText("¥399",{exact:true}).first()).toBeVisible();
  await button("商品").click();
  for (const rate of rates) await expect(page.getByRole("button",{name:new RegExp("^商品"+rate+" No[.]\\d+\\s+在庫 4 ¥100(?: 税込)?$")})).toBeVisible();
});

test("商品画像の中央プレビュー・写真絵文字シート・44px削除は下書きだけを編集する", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "standalone", { value: true }));
  await page.setViewportSize({ width: 375, height: 667 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-ios-standalone", "");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("商品").click();
  await button("商品を登録").click();
  await page.getByLabel("商品名").fill("画像カードテスト");
  await page.getByLabel("価格（円）").fill("200");
  await page.getByLabel("在庫数").fill("9");
  const img = page.getByAltText("商品画像プレビュー");
  const picker = page.locator("dialog.product-image-picker");
  await expect(img).toHaveCount(0);
  await button("画像を追加").click();
  await expect(picker).toBeVisible();
  await expect(picker.getByRole("heading",{name:"画像を追加"})).toBeVisible();
  await expect(picker.getByRole("button",{name:"写真を使う"})).toBeVisible();
  await expect(picker.getByRole("button",{name:"絵文字を使う"})).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(picker).toHaveCount(0);
  await expect(img).toHaveCount(0);
  await button("画像を追加").click();
  await picker.getByRole("button",{name:"絵文字を使う"}).click();
  await picker.getByRole("button",{name:"画像の選択に戻る"}).click();
  await expect(picker.getByRole("heading",{name:"画像を追加"})).toBeVisible();
  await picker.getByRole("button",{name:"絵文字を使う"}).click();
  await picker.getByRole("button",{name:"🍪",exact:true}).click();
  await expect(picker).toHaveCount(0);
  await expect(img).toHaveAttribute("src",/^data:image\/jpeg/);
  await expect(button("背景を変更")).toHaveCount(0);
  const emoji = await img.getAttribute("src");
  await button("画像を変更").click();
  await picker.getByRole("button",{name:"絵文字を使う"}).click();
  await picker.getByLabel("好きな絵文字").fill("🎁");
  await picker.getByRole("button",{name:"画像選択を閉じる"}).click();
  await page.getByRole("dialog",{name:"変更を破棄しますか？"}).getByRole("button",{name:"破棄して戻る"}).click();
  await expect(img).toHaveAttribute("src",emoji!);
  // The photo chooser is opened by an explicit tap from the native sheet.
  await button("画像を変更").click();
  let chooser = page.waitForEvent("filechooser");
  await picker.getByRole("button",{name:"写真を使う"}).click();
  await (await chooser).setFiles([]);
  await expect(picker).toHaveCount(0);
  await expect(img).toHaveAttribute("src",emoji!);
  await button("画像を変更").click();
  chooser = page.waitForEvent("filechooser");
  await picker.getByRole("button",{name:"写真を使う"}).click();
  await (await chooser).setFiles({name:"test.png",mimeType:"image/png",buffer:await QR.toBuffer("image card photo")});
  await expect(picker).toHaveCount(0);
  await expect(img).not.toHaveAttribute("src",emoji!);
  await expect(button("背景を変更")).toBeEnabled();
  const original = await img.getAttribute("src");
  for (const [width,height] of [[320,667],[375,667],[390,844]]) {
    await page.setViewportSize({width,height});
    const card = page.locator(".product-image-card");
    await card.scrollIntoViewIfNeeded();
    await expect(img).toBeVisible();
    await expect(img).toHaveCSS("object-fit","contain");
    const boxes = await card.evaluate(node=>{
      const card = node.getBoundingClientRect(), preview=node.querySelector("img")!.getBoundingClientRect();
      const remove=node.querySelector<HTMLButtonElement>(".product-image-remove")!;
      const x=remove.getBoundingClientRect();
      const [left,right]=Array.from(node.querySelectorAll(".product-image-actions button"), button=>button.getBoundingClientRect());
      const hit=document.elementFromPoint(x.x+x.width/2,x.y+x.height/2);
      return {cardWidth:card.width,cardCenter:card.x+card.width/2,
        previewWidth:preview.width,previewCenter:preview.x+preview.width/2,previewHeight:preview.height,
        xWidth:x.width,xHeight:x.height, leftWidth:left.width,rightWidth:right.width,
        leftY:left.y,rightY:right.y, hit:hit===remove||remove.contains(hit),scrollWidth:node.scrollWidth};
    });
    expect(boxes.previewWidth).toBeGreaterThan(150);
    expect(boxes.previewHeight).toBeGreaterThan(120);
    expect(boxes.previewCenter).toBeCloseTo(boxes.cardCenter,0);
    expect(boxes.xWidth).toBeGreaterThanOrEqual(44);
    expect(boxes.xHeight).toBeGreaterThanOrEqual(44);
    expect(boxes.hit).toBe(true);
    expect(boxes.leftWidth).toBeCloseTo(boxes.rightWidth,0);
    expect(boxes.leftY).toBeCloseTo(boxes.rightY,0);
    expect(boxes.scrollWidth).toBeLessThanOrEqual(Math.ceil(boxes.cardWidth));
    await button("画像を変更").click();
    await expect(picker).toBeVisible();
    const sheet = await picker.boundingBox();
    expect(sheet).not.toBeNull();
    expect(sheet!.width).toBeLessThanOrEqual(width+1);
    expect(sheet!.y+sheet!.height).toBeLessThanOrEqual(height+1);
    await picker.getByRole("button",{name:"画像選択を閉じる"}).tap();
    await expect(img).toHaveAttribute("src",original!);
  }
  await page.emulateMedia({colorScheme:"dark"});
  await expect(page.locator("html")).toHaveAttribute("data-theme","dark");
  await expect(page.locator(".product-image-card")).toHaveCSS("background-color","rgb(46, 37, 30)");
  await expect(page.getByLabel("商品名")).toHaveValue("画像カードテスト");
  await expect(page.getByLabel("価格（円）")).toHaveValue("200");
  await expect(page.getByLabel("在庫数")).toHaveValue("9");
  await button("保存する").click();
  await page.getByRole("button",{name:/画像カードテスト/}).click();
  await expect(img).toHaveAttribute("src",original!);
  await button("画像を外す").tap();
  await expect(img).toHaveCount(0);
  await expect(button("画像を追加")).toBeVisible();
  await button("戻る").click();
  await page.getByRole("dialog",{name:"変更を破棄しますか？"}).getByRole("button",{name:"破棄して戻る"}).click();
  await page.getByRole("button",{name:/画像カードテスト/}).click();
  await expect(img).toHaveAttribute("src",original!);
  await button("画像を外す").tap();
  await button("保存する").click();
  await page.getByRole("button",{name:/画像カードテスト/}).click();
  await expect(img).toHaveCount(0);
  await expect(page.getByLabel("価格（円）")).toHaveValue("200");
});

test("商品登録ボタンは一覧カードの外、絞り込みシートの並び替え順序", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator,"standalone",{value:true}));
  await page.emulateMedia({colorScheme:"dark",reducedMotion:"reduce"});
  await page.setViewportSize({width:375,height:667});
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-ios-standalone","");
  await page.getByRole("button",{name:"商品",exact:true}).click();
  const names = ["あめ2","アメ10","さくら","バナナ"];
  await page.evaluate(names => new Promise<void>((resolve,reject)=>{
    const open=indexedDB.open("neglegere-pos");
    open.onerror=()=>reject(open.error);
    open.onsuccess=()=>{
      const transaction=open.result.transaction("products","readwrite");
      transaction.oncomplete=()=>{open.result.close();resolve();};
      transaction.onabort=()=>reject(transaction.error);
      names.forEach((name,index)=>transaction.objectStore("products").add({
        id:"P"+String(index+1).padStart(16,"0"),name,
        updatedAt:[400,100,300,200][index],createdAt:[100,400,200,300][index],
        price:[300,100,400,200][index],category:"テスト",stock:1,taxRate:0,
      }));
    };
  }), names);
  // Raw IndexedDB fixture writes are outside Dexie liveQuery; reload the
  // app to read them through the normal product-list entry point.
  await page.reload();
  await page.getByRole("button",{name:"商品",exact:true}).click();
  const create=page.getByRole("button",{name:"商品を登録",exact:true});
  const card=page.locator(".product-list-layout > section.product-list-card");
  const trigger=page.getByRole("button",{name:"絞り込み・並び替え",exact:true});
  const count=page.getByText("4件の商品",{exact:true});
  const rows=page.locator(".product-swipe-row");
  await expect(rows).toHaveCount(4);
  await expect(card).toHaveCSS("background-color","rgb(46, 37, 30)");
  await expect(create).toHaveCSS("background-color","rgb(167, 212, 177)");
  const sheet=await productFilterSheet(page);
  const sort=sheet.getByLabel("並べ替え");
  await expect(sort.locator("option")).toHaveText(productSortLabels);
  expect(await sort.evaluate(el=>el.tagName)).toBe("SELECT");
  await sheet.getByRole("button",{name:"絞り込みを閉じる"}).click();
  for(const [width,height] of [[320,667],[375,667],[390,844]]) {
    await page.setViewportSize({width,height});
    const a=(await create.boundingBox())!, b=(await card.boundingBox())!, c=(await trigger.boundingBox())!, d=(await count.boundingBox())!;
    expect(a.x).toBeCloseTo(b.x,0);
    expect(a.width).toBeCloseTo(b.width,0);
    expect(b.y-(a.y+a.height)).toBeGreaterThanOrEqual(12);
    expect(b.y-(a.y+a.height)).toBeLessThanOrEqual(16);
    expect(a.height).toBeGreaterThanOrEqual(44);
    expect(c.x).toBeGreaterThan(d.x+d.width);
    expect(c.x+c.width).toBeLessThanOrEqual(width);
    expect(await create.evaluate(el=>el.parentElement?.classList.contains("product-list-layout") && !el.closest("section"))).toBe(true);
  }
  for (const [value, order] of [
    ["updated-new",[0,2,3,1]],["updated-old",[1,3,2,0]],
    ["created-new",[1,3,2,0]],["created-old",[0,2,3,1]],
    ["name-asc",[0,1,2,3]],["name-desc",[3,2,1,0]],
    ["price-asc",[1,3,0,2]],["price-desc",[2,0,3,1]],
  ] as const) {
    await productFilter(page,{sort:value});
    await expect.poll(()=>rows.evaluateAll(elements=>elements.map(el=>el.querySelector(".product-swipe-content b")?.textContent))).toEqual(order.map(i=>names[i]));
  }
  const search=page.getByRole("searchbox",{name:"商品検索"});
  await search.fill("あめ2");
  await expect(rows).toHaveCount(1);
  await finishSearch(page);
  await create.click();
  await expect(page.getByRole("heading",{name:"新規商品"})).toBeVisible();
  await page.getByRole("button",{name:"戻る",exact:true}).click();
  await expect(search).toHaveValue("あめ2");
  await assertProductFilters(page,{sort:"price-desc"});
  await expect(rows).toHaveCount(1);
});


test("保留中の会計を複数保存・再起動・再開・交換・削除し、在庫と売上は会計時だけ変わる", async ({ page, context }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("商品").click();
  await button("商品を登録").click();
  await page.getByLabel("商品名", { exact: true }).fill("保留商品");
  await page.getByLabel("価格（円）").fill("100");
  await page.getByLabel("在庫数").fill("5");
  await button("保存する").click();
  await button("レジ").click();
  async function add() {
    await button("商品一覧から追加").click();
    await selectRegisterPickerProduct(page,"保留商品");
    await expect(page.locator(".cart .line").first()).toBeVisible();
  }
  await add();
  await button("増やす").click();
  await expect(page.locator(".cart .cart-quantity-value")).toHaveText("2");
  await page.getByLabel("値引き（円）").fill("10");
  await expect(page.getByRole("textbox", { name: "合計金額（円）" })).toHaveValue("190");
  await button("保留").click();
  await expect(page.getByText("カートは空です。スキャンまたは商品一覧から追加しましょう。", { exact: true }).filter({visible:true})).toBeVisible();
  await add(); await button("保留").click();
  await expect(page.getByText("カートは空です。スキャンまたは商品一覧から追加しましょう。", { exact: true }).filter({visible:true})).toBeVisible();
  await context.setOffline(true);
  await page.reload();
  const opener = page.getByRole("button", { name: /保留中の会計/ });
  await expect(opener).toContainText("2");
  await opener.click();
  const sheet = page.getByRole("dialog", { name: "保留中の会計" });
  await expect(sheet).toBeVisible();
  const cards = sheet.locator(".held-cart-card");
  await expect(cards).toHaveCount(2);
  await expect(cards.nth(1)).toContainText("¥190");
  expect(await sheet.evaluate(el => el.scrollWidth <= el.clientWidth)).toBeTruthy();
  await cards.nth(1).getByRole("button", { name: "再開", exact: true }).click();
  await expect(sheet).toBeHidden();
  await expect(page.locator(".cart .cart-quantity-value")).toHaveText("2");
  await expect(page.getByRole("textbox", { name: "合計金額（円）" })).toHaveValue("190");
  await opener.click();
  await cards.first().getByRole("button", { name: "再開", exact: true }).click();
  await expect(sheet.getByText("現在のカートをどうしますか？")).toBeVisible();
  await sheet.getByRole("button", { name: "キャンセル", exact: true }).click();
  await cards.first().getByRole("button", { name: "再開", exact: true }).click();
  await sheet.getByRole("button", { name: "現在のカートを保留して再開", exact: true }).click();
  await expect(sheet).toBeHidden();
  await expect(page.locator(".cart .cart-quantity-value")).toHaveText("1");
  await opener.click();
  await cards.first().getByRole("button", { name: "削除", exact: true }).click();
  const confirm = page.getByRole("dialog", { name: "確認" });
  await confirm.getByRole("button", { name: "続ける", exact: true }).click();
  await expect(cards).toHaveCount(0);
  await sheet.getByRole("button", { name: "閉じる", exact: true }).last().click();
  await button("会計へ進む").click();
  await button("丁度").click();
  await button("会計を完了").click();
  await expect(page.getByText(/会計完了/)).toBeVisible();
  await button("商品").click();
  await expect(page.getByText("在庫 4")).toBeVisible();
  await button("売上").click();
  await expect(page.getByText("¥100", { exact: true }).first()).toBeVisible();
});

test("保留中の会計は店舗ごとに分離し、再開前に価格変更・在庫不足を確認する", async ({ page, context }) => {
  test.setTimeout(120000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await button("商品").click();
  await button("商品を登録").click();
  await page.getByLabel("商品名", { exact: true }).fill("店舗別保留商品");
  await page.getByLabel("価格（円）").fill("100");
  await page.getByLabel("在庫数").fill("2");
  await button("保存する").click();
  await button("レジ").click();
  await button("商品一覧から追加").click();
  await selectRegisterPickerProduct(page,"店舗別保留商品");
  await button("増やす").click();
  await button("保留").click();
  const opener = page.getByRole("button", { name: /保留中の会計/ });
  await expect(opener).toContainText("1");
  await context.setOffline(true);
  await page.locator(".shop-select").click();
  await button("店舗管理").click();
  await button("店舗を追加").click();
  await expect(page.getByRole("heading", { name: "店舗を追加", exact: true })).toBeVisible();
  await page.getByLabel("店舗名", { exact: true }).fill("保留のない店舗");
  await Promise.all([page.waitForNavigation(), button("追加して切り替え").click()]);
  await page.getByRole("dialog",{name:"はじめてガイド"}).getByRole("button",{name:"スキップ",exact:true}).click({timeout:20000});
  await expect(page.locator(".shop-select")).toContainText("保留のない店舗");
  await expect(page.getByRole("main",{name:"設定",exact:true})).toBeVisible();
  await button("レジ").click();
  await expect(opener).toContainText("0");
  await page.locator(".shop-select").click();
  await Promise.all([page.waitForNavigation(), button("店舗1").click()]);
  await expect(opener).toContainText("1");
  async function edit(price: string, stock: string) {
    await button("商品").click();
    await page.getByText("店舗別保留商品", { exact: true }).click();
    await page.getByLabel("価格（円）").fill(price);
    await page.getByLabel("在庫数").fill(stock);
    await button("保存する").click();
    await button("レジ").click();
  }
  await edit("120", "1");
  await opener.click();
  const sheet = page.getByRole("dialog", { name: "保留中の会計" });
  await sheet.getByRole("button", { name: "再開", exact: true }).click();
  await expect(page.getByText(/在庫が不足しています/)).toBeVisible();
  await expect(sheet.locator(".held-cart-card")).toHaveCount(1);
  await sheet.getByRole("button", { name: "閉じる", exact: true }).last().click();
  await edit("120", "2");
  await opener.click();
  await sheet.getByRole("button", { name: "再開", exact: true }).click();
  await expect(sheet.getByText(/商品情報が変更されています/)).toBeVisible();
  await sheet.getByRole("button", { name: "キャンセル", exact: true }).click();
  await expect(sheet.locator(".held-cart-card")).toHaveCount(1);
  await sheet.getByRole("button", { name: "再開", exact: true }).click();
  await sheet.getByRole("button", { name: "最新の内容で再開", exact: true }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByRole("textbox", { name: "合計金額（円）" })).toHaveValue("240");
  await expect(opener).toContainText("0");
  await page.reload();
  await expect(page.getByRole("textbox", { name: "合計金額（円）" })).toHaveValue("240");
});

test("保留中の会計の複数タブ競合は既存会計を上書きせず二重に売上登録しない", async ({ page, context }) => {
  await page.goto("/");
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  const btn = (name: string) => page.getByRole("button", {name, exact:true});
  await btn("商品").click();
  await btn("商品を登録").click();
  await page.getByLabel("商品名", { exact:true }).fill("競合保留商品");
  await page.getByLabel("価格（円）").fill("100");
  await page.getByLabel("在庫数").fill("5");
  await btn("保存する").click();
  await btn("レジ").click();
  await btn("商品一覧から追加").click();
  await selectRegisterPickerProduct(page,"競合保留商品");
  await btn("保留").click();
  const other = await context.newPage();
  await other.goto(page.url());
  const open = (p: typeof page) => p.getByRole("button", {name:/保留中の会計/});
  await expect(open(other)).toContainText("1");
  await open(page).click();
  await open(other).click();
  await page.getByRole("dialog",{name:"保留中の会計"}).getByRole("button",{name:"再開",exact:true}).click();
  await expect(page.locator(".cart .cart-quantity-value")).toHaveText("1");
  await expect(other.getByRole("dialog",{name:"保留中の会計"}).locator(".held-cart-card")).toHaveCount(0);
  await other.getByRole("dialog",{name:"保留中の会計"}).getByRole("button",{name:"閉じる",exact:true}).last().click();
  await other.reload();
  await expect(other.locator(".cart .cart-quantity-value")).toHaveText("1");
  await btn("会計へ進む").click();
  await btn("丁度").click();
  await btn("会計を完了").click();
  await expect(page.getByText(/会計完了/)).toBeVisible();
  await other.getByRole("button",{name:"会計へ進む",exact:true}).click();
  await other.getByRole("button",{name:"丁度",exact:true}).click();
  await other.getByRole("button",{name:"会計を完了",exact:true}).click();
  await expect(other.getByText(/別の画面でカートが更新されました/)).toBeVisible();
  await other.reload();
  await expect(other.getByText("カートは空です。スキャンまたは商品一覧から追加しましょう。",{exact:true}).filter({visible:true})).toBeVisible();
  await btn("商品").click();
  await expect(page.getByText("在庫 4")).toBeVisible();
  await other.close();
});

// WebKit routing does not intercept mock API calls once a real service
// worker controls the page. Separate API-transport failures from the
// real offline-PWA test above, which remains mandatory in Chromium.
test.describe("共有APIのモックを使う保留中の会計", () => {
  test.use({ serviceWorkers: "block" });

test("共有店舗はAPI通信切断中も保留から会計を再開し再起動後に自動再送する", async ({ page, context }) => {
  const store = { id: crypto.randomUUID(), name: "通信断テスト店舗", role: "owner" };
  const product = { id: "P1234567890ABCDEF", name: "通信断テスト商品", price: 100, taxRate: 10, stock: 2, category: "", createdAt: 1, updatedAt: 1 };
  const saved = new Map<string, { id: string; method: string; discount: number; paid: number; cashPayment: boolean; lines: { id: string; price: number; quantity: number; taxRate: number }[] }>();
  let reachable = true;
  let loseFirstResponse = true;
  let receivedOffline = 0;
  await page.addInitScript((id) => {
    localStorage.setItem("pos.remote", id);
    if (!localStorage.getItem("pos.session")) localStorage.setItem("pos.session", "a".repeat(64));
  }, store.id);
  await context.route("https://neglegere.com/api/pos", async (route) => {
    if (route.request().method() === "OPTIONS") return route.fulfill({status:204,headers:{ "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, content-type", "access-control-allow-methods": "POST, OPTIONS" }});
    if (!reachable) return route.abort("failed");
    const { action, payload, store: target } = route.request().postDataJSON();
    expect(target).toBe(store.id);
    let json: unknown = {};
    if (action === "account") json = {
      owner: true, cashClosing: true, canManageStores: true, offlineCheckout: true,
      stores: [store], members: [], invitations: [],
    };
    if (action === "read") {
      const issuedAt = Date.now();
      const sales = [...saved.values()].map((sale) => ({
        id: sale.id, total: 100 - sale.discount, discount: sale.discount, paid: sale.paid, method: "現金", cashPayment: true, void: false,
        createdAt: Date.now(), updatedAt: Date.now(),
      }));
      json = {
        role: store.role, version: 1 + saved.size,
        offlineGrant: { actor: "test-actor", issuedAt, expiresAt: issuedAt + 600000, proofs: { [product.id]: "signed" } },
        data: { products: [{ ...product, stock: Math.max(0, 2 - saved.size) }], sales, saleItems: [], categories: [], productImages: [], paymentQrs: [], cashSessions: [], cashMovements: [] },
      };
    }
    if (action === "checkout") {
      expect(payload.taxRateOne).toBe(true);
      if (payload.offline) {
        expect(payload.offline.lines[0]).toMatchObject({ name: product.name, tracked: true, proof: "signed" });
        expect(payload.lines[0]).toMatchObject({ price: 100, taxRate: 10 });
        receivedOffline++;
      }
      const previous = saved.get(payload.id);
      if (previous) {
        const { offline: _offline, ...replay } = payload;
        expect(replay).toEqual(previous);
      } else saved.set(payload.id, payload);
      if (loseFirstResponse) {
        loseFirstResponse = false;
        reachable = false;
        return route.abort("failed");
      }
    }
    await route.fulfill({ json, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, content-type", "access-control-allow-methods": "POST, OPTIONS" } });
  });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  async function checkout(adjusted: number) {
    await button("商品一覧から追加").click();
    await selectRegisterPickerProduct(page,product.name);
    if (adjusted === 0) {
      await button("保留").click();
      await expect(page.getByText("カートは空です。スキャンまたは商品一覧から追加しましょう。", { exact: true }).filter({visible:true})).toBeVisible();
      await expect.poll(async () => (await sharedRows<{status:string}>(page, store.id, "cartDrafts")).map(row => row.status)).toEqual(["held"]);
      await page.reload();
      await page.getByRole("button", { name: /保留中の会計/ }).click();
      await page.getByRole("dialog", { name: "保留中の会計" }).getByRole("button", { name: "再開", exact: true }).click();
      await expect(page.locator(".cart .cart-quantity-value")).toHaveText("1");
    }
    await button("会計へ進む").click();
    await button("会計金額を変更").click();
    await page.getByLabel("変更後の会計金額").fill(String(adjusted));
    await button("変更を反映").click();
    await page.getByLabel("お預かり（円）").fill(String(adjusted));
    await button("会計を完了").click();
  }
  await page.goto("/");
  await expect(page.locator(".shop-select")).toContainText(store.name);
  await checkout(83);
  await expect(page.getByText("クラウド保存待ちの会計 1 件", { exact: true })).toBeVisible();
  await expect.poll(() => saved.size).toBe(1);
  await expect(button("設定")).toBeDisabled();
  // The app shell remains reachable; only the shared API is disconnected.
  await page.reload();
  await expect(page.getByText("クラウド保存待ちの会計 1 件", { exact: true })).toBeVisible();
  await checkout(0);
  await expect(page.getByText("クラウド保存待ちの会計 2 件", { exact: true })).toBeVisible();
  expect(await sharedRows(page, store.id, "cartDrafts")).toHaveLength(0);
  await expect.poll(() => saved.size).toBe(1);
  await expect(button("売上")).toBeDisabled();
  // A visible durable pending checkout must survive immediate restart
  // without resurrecting the already completed cart or replaying early.
  await page.reload();
  await expect(page.getByText("クラウド保存待ちの会計 2 件", { exact: true })).toBeVisible();
  await expect(page.getByText("カートは空です。スキャンまたは商品一覧から追加しましょう。", { exact: true }).filter({visible:true})).toBeVisible();
  expect(await sharedRows(page, store.id, "cartDrafts")).toHaveLength(0);
  expect(saved.size).toBe(1);
  reachable = true;
  await button("クラウド保存を確認").click();
  await expect(page.locator(".initial-sync-overlay")).toHaveCount(0);
  await expect(page.getByText("クラウド保存待ちの会計 2 件", { exact: true })).toHaveCount(0);
  await expect(button("売上")).toBeEnabled();
  await expect.poll(() => saved.size).toBe(2);
  expect(receivedOffline).toBe(2);
  expect([...saved.values()].map(sale => [sale.discount, sale.paid]).sort((a,b) => a[0] - b[0])).toEqual([[17,83],[100,0]]);
  await button("売上").click();
  await expect(page.getByText("¥83", { exact: true }).first()).toBeVisible();
});

test("保留中の会計は共有店舗の利用者と権限が同じ時だけ再開できる", async ({ page, context }) => {
  const store = { id: crypto.randomUUID(), name: "保留権限店舗", role: "owner" };
  const product = { id: "P1234567890ABCDEF", name: "権限保留商品", price: 100, taxRate: 10, stock: 5, category: "", createdAt: 1, updatedAt: 1 };
  const ownerA = "a".repeat(64), ownerB = "b".repeat(64), ownerAnew = "c".repeat(64), staffA = "d".repeat(64);
  let checkoutCalls = 0;
  await page.addInitScript(({id,token}) => {
    localStorage.setItem("pos.remote", id);
    if (!localStorage.getItem("pos.session")) localStorage.setItem("pos.session", token);
  }, {id:store.id,token:ownerA});
  await context.route("https://neglegere.com/api/pos", async route => {
    if (route.request().method() === "OPTIONS") return route.fulfill({status:204,headers:{ "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, content-type", "access-control-allow-methods": "POST, OPTIONS" }});
    const {action} = route.request().postDataJSON();
    const auth = route.request().headers()["authorization"];
    const actor = auth === "Bearer " + ownerB ? "other-user" : "first-user";
    const role = auth === "Bearer " + staffA ? "staff" : "owner";
    const accountStore = {...store,role};
    let json: unknown = {};
    if (action === "account") json = {owner:role === "owner", offlineCheckout:true, cashClosing:true, canManageStores:role === "owner", stores:[accountStore], members:[], invitations:[]};
    if (action === "read") {
      const issuedAt = Date.now();
      json = {role,version:1,offlineGrant:{actor,issuedAt,expiresAt:issuedAt+600000,proofs:{[product.id]:"signed"}},
        data:{products:[product],sales:[],saleItems:[],categories:[],productImages:[],paymentQrs:[],cashSessions:[],cashMovements:[]}};
    }
    if (action === "checkout") checkoutCalls++;
    await route.fulfill({json,headers:{ "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, content-type", "access-control-allow-methods": "POST, OPTIONS" }});
  });
  await page.goto("/");
  await page.getByRole("button",{name:"商品一覧から追加",exact:true}).click();
  await selectRegisterPickerProduct(page,product.name);
  await page.getByRole("button",{name:"保留",exact:true}).click();
  const opener = page.getByRole("button",{name:/保留中の会計/});
  await expect(opener).toContainText("1");
  async function switchSession(token:string) {
    await page.evaluate(value=>localStorage.setItem("pos.session",value),token);
    await page.reload();
    await expect(opener).toBeEnabled();
  }
  await switchSession(ownerB);
  await expect(opener).toContainText("0");
  await switchSession(staffA);
  await expect(opener).toContainText("0");
  await switchSession(ownerAnew);
  await expect(opener).toContainText("1");
  await opener.click();
  await page.getByRole("dialog",{name:"保留中の会計"}).getByRole("button",{name:"再開",exact:true}).click();
  await expect(page.locator(".cart .cart-quantity-value")).toHaveText("1");
  expect(checkoutCalls).toBe(0);
});

test("保留から再開した共有会計を別の利用者の資格で送信しない", async ({ page, context }) => {
  const store = { id: crypto.randomUUID(), name: "会計競合店舗", role: "owner" };
  const product = { id: "P1234567890ABCDEF", name: "資格競合商品", price: 100, taxRate: 10, stock: 5, category: "", createdAt: 1, updatedAt: 1 };
  const sent: string[] = [];
  await page.addInitScript(id => {
    localStorage.setItem("pos.remote", id);
    if (!localStorage.getItem("pos.session")) localStorage.setItem("pos.session", "a".repeat(64));
  }, store.id);
  await context.route("https://neglegere.com/api/pos", async route => {
    if (route.request().method() === "OPTIONS") return route.fulfill({status:204,headers:{ "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, content-type", "access-control-allow-methods": "POST, OPTIONS" }});
    const {action} = route.request().postDataJSON();
    const actor = route.request().headers()["authorization"] === "Bearer " + "a".repeat(64) ? "first-user" : "second-user";
    let json: unknown = {};
    if (action === "account") json = {owner:true, offlineCheckout:true, cashClosing:true, canManageStores:true, stores:[store], members:[], invitations:[]};
    if (action === "read") {
      const issuedAt=Date.now();
      json={role:store.role,version:1,offlineGrant:{actor,issuedAt,expiresAt:issuedAt+600000,proofs:{[product.id]:"signed"}},data:{products:[product],sales:[],saleItems:[],categories:[],productImages:[],paymentQrs:[],cashSessions:[],cashMovements:[]}};
    }
    if (action === "checkout") sent.push(actor);
    await route.fulfill({json,headers:{ "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, content-type", "access-control-allow-methods": "POST, OPTIONS" }});
  });
  await page.goto("/");
  test.skip(!await page.evaluate(() => Boolean(navigator.locks)), "Web Locks required for the deterministic scheduling race");
  const btn = (name:string) => page.getByRole("button",{name,exact:true});
  await btn("商品一覧から追加").click();
  await selectRegisterPickerProduct(page,product.name);
  await btn("保留").click();
  await page.getByRole("button",{name:/保留中の会計/}).click();
  await page.getByRole("dialog",{name:"保留中の会計"}).getByRole("button",{name:"再開",exact:true}).click();
  await btn("会計へ進む").click();
  await btn("丁度").click();
  await page.evaluate(id => new Promise<void>(resolve => {
    void navigator.locks.request("pos-shared-"+id, () => new Promise<void>(release => {
      (window as Window & {releaseCheckoutTest?:()=>void}).releaseCheckoutTest=release;
      resolve();
    }));
  }),store.id);
  await btn("会計を完了").click();
  await expect.poll(async () => (await sharedRows<{status:string}>(page,store.id,"cartDrafts"))[0]?.status).toBe("committing");
  await page.evaluate(() => {
    localStorage.setItem("pos.session","b".repeat(64));
    (window as Window & {releaseCheckoutTest?:()=>void}).releaseCheckoutTest?.();
  });
  await expect(page.getByText(/店舗またはログイン状態が変更されました/)).toBeVisible();
  expect(sent).toEqual([]);
  expect(await sharedRows(page,store.id,"pendingSales")).toHaveLength(0);
});

test("保留中の会計は店舗の共有・削除・復元で失わない", async ({ page, context }) => {
  test.setTimeout(120000);
  let shares = 0;
  await context.route("https://neglegere.com/api/pos", async route => {
    if (route.request().method() === "OPTIONS") return route.fulfill({status:204,headers:{ "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, content-type", "access-control-allow-methods": "POST, OPTIONS" }});
    const {action} = route.request().postDataJSON();
    if (action === "share") shares++;
    await route.fulfill({json:{owner:true,canManageStores:true,offlineCheckout:true,cashClosing:true,stores:[],members:[],invitations:[]},headers:{ "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, content-type", "access-control-allow-methods": "POST, OPTIONS" }});
  });
  await page.goto("/");
  await page.evaluate(()=>localStorage.setItem("pos.session","a".repeat(64)));
  const btn=(name:string)=>page.getByRole("button",{name,exact:true});
  await btn("商品").click();
  await btn("商品を登録").click();
  await page.getByLabel("商品名",{exact:true}).fill("保留保護商品");
  await page.getByLabel("価格（円）").fill("100");
  await btn("保存する").click();
  await btn("レジ").click();
  await btn("商品一覧から追加").click();
  await selectRegisterPickerProduct(page,"保留保護商品");
  await btn("保留").click();
  await btn("設定").click();
  await page.reload();
  await btn("アカウント管理").click();
  const share=btn("共有店舗に切り替える");
  await expect(page.locator("html")).not.toHaveAttribute("data-pos-detail-slide",/.+/);
  await share.evaluate(el=>el.scrollIntoView({block:"center",behavior:"instant"}));
  await expect(share).toBeInViewport();
  await share.click();
  await expect(page.getByText("会計中・保留中のカートを完了するか削除してください",{exact:true})).toBeVisible();
  expect(shares).toBe(0);
  await btn("戻る").click();
  await btn("バックアップ").click();
  const download=page.waitForEvent("download");
  await btn("全データを保存").click();
  const buffer=await readFile(await (await download).path());
  expect(buffer.toString()).not.toContain("cartDrafts");
  // Do not accidentally accept the old sharing-error toast as restore feedback.
  await expect(page.getByText("会計中・保留中のカートを完了するか削除してください",{exact:true})).toBeHidden();
  await page.getByLabel("ファイルから復元").setInputFiles({name:"backup.json",mimeType:"application/json",buffer});
  await page.getByRole("dialog",{name:"確認"}).getByRole("button",{name:"続ける",exact:true}).click();
  await expect(page.getByText("会計中・保留中のカートを完了するか削除してください",{exact:true})).toBeVisible();
  await page.locator(".shop-select").click();
  await btn("店舗管理").click();
  await expect(page.getByRole("heading",{name:"店舗名を変更"})).toBeVisible();
  await expect(page.getByText("会計中・保留中のカートを完了するか削除してください",{exact:true})).toBeHidden();
  await btn("店舗を削除").click();
  await expect(page.getByText("会計中・保留中のカートを完了するか削除してください",{exact:true})).toBeVisible();
  await btn("レジ").click();
  await expect(page.getByRole("button",{name:/保留中の会計/})).toContainText("1");
});

});

test("返品の受領サインは既存署名フレームを任意で開き、返品確定と履歴・バックアップに保存する",async({page,context})=>{
  await page.setViewportSize({width:375,height:667});
  let frames = 0;
  await page.route("https://neglegere.com/pos-refund-sign",async route=>{
    frames++;
    await route.fulfill({contentType:"text/html; charset=utf-8",body:`<!doctype html><meta charset="utf-8"><button id="save">サインを使用する</button><button id="cancel">キャンセル</button><script>
      const session=new URLSearchParams(location.hash.slice(1)).get('session');
      const message=(type,image,s=session)=>parent.postMessage({type:'pos-refund-sign:'+type,session:s,version:1,image},location.ancestorOrigins?.[0]||'*');
      addEventListener('message',e=>{if(e.source===parent && e.data.type==='pos-refund-sign:init' && e.data.session===session) document.body.dataset.initialized=Object.keys(e.data).sort().join(',');});message('ready',null,'wrong-session');message('ready');
      document.querySelector('#cancel').onclick=()=>message('cancel');
      document.querySelector('#save').onclick=()=>{const c=document.createElement('canvas');c.width=512;c.height=256;const x=c.getContext('2d');x.lineWidth=6;x.beginPath();x.moveTo(15,25);x.lineTo(200,90);x.lineTo(300,15);x.stroke();c.toBlob(b=>message('result',b),'image/png');};
    </script>`});
  });
  await page.goto("/");
  const btn=(name:string)=>page.getByRole("button",{name,exact:true});
  await btn("商品").click();await btn("商品を登録").click();
  await page.getByLabel("商品名",{exact:true}).fill("署名確認商品");
  await page.getByLabel("価格（円）").fill("100");await page.getByLabel("在庫数").fill("3");
  await btn("保存する").click();await btn("レジ").click();
  await btn("商品一覧から追加").click();await selectRegisterPickerProduct(page,"署名確認商品");
  await btn("増やす").click();await btn("会計へ進む").click();await btn("丁度").click();await btn("会計を完了").click();
  await expect(page.getByText(/会計完了/)).toBeVisible();
  await btn("売上").click();await page.locator("summary").filter({hasText:"¥200"}).click();
  await btn("商品を返品").click();await btn("署名確認商品の返品数量を増やす").click();await btn("返品内容を確認").click();
  expect(frames).toBe(0);
  async function openSign(){
    await btn("受領サインを追加").click();
    const dialog=page.getByRole("dialog",{name:"受領サイン"});
    await expect(dialog).toBeVisible();
    const frame=page.frameLocator('iframe[title="Neglegere 署名エディター"]');
    await expect(frame.locator("body")).toHaveAttribute("data-initialized","session,type,version",{timeout:10000});
    await expect(frame.locator("#save")).toBeVisible();
    return frame;
  }
  let frame=await openSign();
  await frame.locator("#cancel").click();
  await expect(page.getByRole("dialog",{name:"受領サイン"})).toHaveCount(0);
  frame=await openSign();
  await frame.locator("#save").click();
  await expect(page.getByAltText("受領サインの確認画像")).toBeVisible();
  await page.getByRole("checkbox",{name:"在庫に戻す"}).uncheck();
  await expect(page.getByAltText("受領サインの確認画像")).toHaveCount(0);
  frame=await openSign();await frame.locator("#save").click();
  await expect(page.getByAltText("受領サインの確認画像")).toBeVisible();
  await btn("¥100の返品を確定").click();
  await expect(btn("署名済み・受領サインを見る")).toBeVisible();
  await btn("署名済み・受領サインを見る").click();
  await expect(page.getByAltText("記録された受領サイン")).toBeVisible();
  await page.getByRole("dialog",{name:"受領サイン"}).getByRole("button",{name:"閉じる",exact:true}).last().click();
  await btn("返品を取り消す").click();await page.getByRole("dialog",{name:"確認"}).getByRole("button",{name:"続ける"}).click();
  await expect(btn("署名済み・受領サインを見る")).toBeVisible();
  const beforeOffline=frames;await context.setOffline(true);
  await btn("商品を返品").click();await btn("署名確認商品の返品数量を増やす").click();await btn("返品内容を確認").click();
  await expect(btn("受領サインを追加")).toHaveCount(0);await btn("¥100の返品を確定").click();
  await expect(page.getByText("返品を登録しました")).toBeVisible();expect(frames).toBe(beforeOffline);
  await btn("設定").click();await btn("バックアップ").click();const download=page.waitForEvent("download");await btn("全データを保存").click();
  const data=JSON.parse((await readFile(await (await download).path())).toString());
  const store=data.stores[0].data;
  expect(store.refundSignatures).toHaveLength(1);
  expect(store.refundSignatures[0].signature).toMatch(/^data:image\/png;base64,/);
  expect(store.sales[0].refunds[0]).toMatchObject({signed:true,cancelledAt:expect.any(Number)});
});

test.describe("共有返品API契約（ネットワークをfixtureで分離）",()=>{
  test.use({serviceWorkers:"block"});
test("共有店舗の受領サインは管理者が履歴を開いた時だけ取得し、スタッフには表示しない",async({page,context})=>{
  const store={id:crypto.randomUUID(),name:"署名履歴共有店",role:"owner"};
  const now=Date.now(), sale={id:"sale-signed",createdAt:now,updatedAt:now,method:"現金",paid:100,total:100,discount:0,void:false,refunds:[{id:"receipt",createdAt:now,restock:false,returnDate:new Date(now+9*3600000).toISOString().slice(0,10),lines:[{itemId:"line",quantity:1,net:100}],signed:true}]};
  const product={id:"P0123456789ABCDE0",name:"署名履歴",price:100,taxRate:0,stock:2,category:"",createdAt:now,updatedAt:now};
  const item={id:"line",saleId:sale.id,productId:product.id,name:product.name,taxRate:0,price:100,quantity:1,net:100,tracked:true,createdAt:now,updatedAt:now};
  const png=await page.evaluate(()=>{
    const canvas=document.createElement("canvas");canvas.width=64;canvas.height=32;
    const ctx=canvas.getContext("2d")!;ctx.lineWidth=3;ctx.beginPath();ctx.moveTo(1,1);ctx.lineTo(50,20);ctx.stroke();
    return canvas.toDataURL("image/png");
  });
  let signatureCalls=0;
  await page.addInitScript(id=>{
    localStorage.setItem("pos.remote",id);
    if(!localStorage.getItem("pos.session"))localStorage.setItem("pos.session","a".repeat(64));
  },store.id);
  await context.route("https://neglegere.com/api/pos",async route=>{
    if(route.request().method()==="OPTIONS"){await route.fulfill({status:204,headers:{"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"Authorization, Content-Type"}});return;}
    const {action,payload}=route.request().postDataJSON();
    const owner=route.request().headers().authorization==="Bearer "+"a".repeat(64);
    const role=owner?"owner":"staff";
    let json:unknown={};
    if(action==="account")json={owner,refundSignatures:owner,stores:[{...store,role}],members:[],invitations:[]};
    if(action==="read")json={role,version:1,data:{products:[product],sales:[sale],saleItems:[item],categories:[],productImages:[],paymentQrs:[],cashSessions:[],cashMovements:[]}};
    if(action==="refundSignature"){
      signatureCalls++;expect(owner).toBe(true);expect(payload).toEqual({saleId:sale.id,refundId:"receipt"});json={signature:png};
    }
    await route.fulfill({json,headers:{"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"Authorization, Content-Type"}});
  });
  async function report(){
    await page.goto("/");
    await expect(page.getByRole("button",{name:"売上",exact:true})).toBeEnabled();
    await page.getByRole("button",{name:"売上",exact:true}).click();
    await page.locator("summary").filter({hasText:"¥100"}).click();
  }
  await report();
  expect(signatureCalls).toBe(0);
  await page.getByRole("button",{name:"署名済み・受領サインを見る"}).click();
  await expect(page.getByAltText("記録された受領サイン")).toBeVisible();
  expect(signatureCalls).toBe(1);
  await page.evaluate(()=>localStorage.setItem("pos.session","b".repeat(64)));
  await report();
  await expect(page.getByText("返金 ¥100")).toBeVisible();
  await expect(page.getByRole("button",{name:"署名済み・受領サインを見る"})).toHaveCount(0);
  expect(signatureCalls).toBe(1);
});

test("共有店舗の署名付き返品は通信応答欠落後も同じIDと署名で再送する",async({page,context})=>{
  const store={id:crypto.randomUUID(),name:"署名返品共有店",role:"owner"};
  const now=Date.now();
  const product={id:"P0123456789ABCDEF",name:"署名返品商品",price:100,taxRate:0,stock:2,category:"",createdAt:now,updatedAt:now};
  const sale={id:"sale-sign-retry",createdAt:now,updatedAt:now,method:"現金",paid:200,total:200,discount:0,void:false,refunds:[] as Record<string,unknown>[]};
  const item={id:"retry-line",saleId:sale.id,productId:product.id,name:product.name,taxRate:0,price:100,quantity:2,net:200,tracked:true,createdAt:now,updatedAt:now};
  const attempts:unknown[]=[];
  await page.addInitScript(id=>{localStorage.setItem("pos.remote",id);localStorage.setItem("pos.session","a".repeat(64));},store.id);
  await context.route("https://neglegere.com/api/pos", async route=>{
    if(route.request().method()==="OPTIONS"){await route.fulfill({status:204,headers:{"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"Authorization, Content-Type"}});return;}
    const {action,payload}=route.request().postDataJSON();
    let json:unknown={};
    if(action==="account")json={owner:true,refundSignatures:true,stores:[store],members:[],invitations:[]};
    if(action==="read")json={role:"owner",version:1,data:{products:[product],sales:[sale],saleItems:[item],categories:[],productImages:[],paymentQrs:[],cashSessions:[],cashMovements:[]}};
    if(action==="returnProducts"){
      attempts.push(payload);
      if(attempts.length<=4)expect(payload.signature).toMatch(/^data:image\/png;base64,/);
      else expect(payload.signature).toBeUndefined();
      if(attempts.length===1) {await route.fulfill({status:503,json:{error:"timeout"},headers:{"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"Authorization, Content-Type"}});return;}
      if(attempts.length===2){await route.fulfill({status:400,json:{error:"返品結果を確認してください"},headers:{"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"Authorization, Content-Type"}});return;}
      if(attempts.length===4){await route.fulfill({status:400,json:{error:"受領サインを保存できませんでした"},headers:{"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"Authorization, Content-Type"}});return;}
      sale.updatedAt=now+attempts.length;
      sale.refunds.push({...payload.request,createdAt:sale.updatedAt,...(payload.signature?{signed:true}:{})});
    }
    await route.fulfill({json,headers:{"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"Authorization, Content-Type"}});
  });
  await context.route("https://neglegere.com/pos-refund-sign",route=>route.fulfill({contentType:"text/html; charset=utf-8",body:`<meta charset="utf-8"><button id="sign">サインを使用する</button><script>
    const session=new URLSearchParams(location.hash.slice(1)).get("session");window.parent.postMessage({type:"pos-refund-sign:ready",version:1,session},"*");
    addEventListener("message",event=>{if(event.data.type==="pos-refund-sign:init"){if(Object.keys(event.data).sort().join(",")!=="session,type,version")throw Error("unexpected data");}});
    document.getElementById("sign").onclick=()=>{const c=document.createElement("canvas");c.width=64;c.height=32;const x=c.getContext("2d");x.fillRect(5,5,15,4);c.toBlob(image=>window.parent.postMessage({type:"pos-refund-sign:result",version:1,session,image},"*"),"image/png");};
  </script>`}));
  await page.goto("/");
  const btn=(name:string)=>page.getByRole("button",{name,exact:true});
  await expect(btn("売上")).toBeEnabled();await btn("売上").click();await page.locator("summary").filter({hasText:"¥200"}).click();
  await btn("商品を返品").click();await btn("署名返品商品の返品数量を増やす").click();await btn("返品内容を確認").click();
  await btn("受領サインを追加").click();
  await page.frameLocator('iframe[title="Neglegere 署名エディター"]').locator("#sign").click();
  await expect(page.getByAltText("受領サインの確認画像")).toBeVisible();
  await btn("¥100の返品を確定").click();await expect(page.getByText(/同じ内容で再試行してください/)).toBeVisible();
  await expect(btn("商品選択に戻る")).toBeDisabled();await expect(btn("サインを削除")).toBeDisabled();
  await btn("¥100の返品を確定").click();await expect(page.getByText("返品結果を確認してください")).toBeVisible();
  await expect(btn("サインを削除")).toBeDisabled();
  await btn("¥100の返品を確定").click();await expect(page.getByText("返品を登録しました")).toBeVisible();
  expect(attempts).toHaveLength(3);expect(attempts[0]).toEqual(attempts[1]);expect(attempts[1]).toEqual(attempts[2]);
  await btn("商品を返品").click();await btn("署名返品商品の返品数量を増やす").click();await btn("返品内容を確認").click();
  await btn("受領サインを追加").click();await page.frameLocator('iframe[title="Neglegere 署名エディター"]').locator("#sign").click();
  await expect(page.getByAltText("受領サインの確認画像")).toBeVisible();
  await btn("¥100の返品を確定").click();await expect(page.getByText("受領サインを保存できませんでした")).toBeVisible();
  await expect(btn("サインを削除")).toBeEnabled();await btn("サインを削除").click();
  await btn("¥100の返品を確定").click();await expect.poll(()=>attempts.length).toBe(5);
  expect((attempts[3] as {request:unknown}).request).toEqual((attempts[4] as {request:unknown}).request);
});

test("署名付き端末店舗の共有移行は一度の明示同意、取消・変更では署名を送信しない",async({page,context})=>{
  test.setTimeout(90000);
  const now=Date.now(),signature="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAEElEQVR4AQEFAPr/AAAAAP8BBAEAeX5eMQAAAABJRU5ErkJggg==";
  const product={id:"P0123456789ABCDEF",createdAt:now,updatedAt:now,name:"署名移行商品",price:100,stock:2,taxRate:0,category:""};
  const line={id:"line-transfer",saleId:"sale-transfer",productId:product.id,createdAt:now,updatedAt:now,name:product.name,price:100,quantity:1,taxRate:0,net:100,tracked:true};
  const refund={id:"refund-transfer",createdAt:now+1,restock:false,lines:[{itemId:line.id,quantity:1,net:100}],signed:true};
  const sale={id:line.saleId,createdAt:now,updatedAt:now+1,total:100,paid:100,discount:0,method:"現金",void:false,refunds:[refund]};
  const signatures=[{saleId:sale.id,refundId:refund.id,signature}];
  const data={format:"neglegere-pos",version:7,products:[product],sales:[sale],saleItems:[line],categories:[],productImages:[],settings:[],paymentQrs:[],cashSessions:[],cashMovements:[],refundSignatures:signatures};
  const store={id:crypto.randomUUID(),name:"店舗1",role:"owner"};
  let shared=false;const payloads:Record<string,unknown>[]=[];
  await context.route("https://neglegere.com/api/pos",async route=>{
    const headers={"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"Authorization, Content-Type"};
    if(route.request().method()==="OPTIONS"){await route.fulfill({status:204,headers});return;}
    const {action,payload}=route.request().postDataJSON();
    let json:unknown={};
    if(action==="account")json={owner:true,refundSignatures:true,stores:shared?[store]:[],members:[],invitations:[],canManageStores:true};
    if(action==="share"){payloads.push(payload);shared=true;json={id:store.id};}
    if(action==="read")json={role:"owner",version:1,data:{products:[product],sales:[sale],saleItems:[line],categories:[],productImages:[],paymentQrs:[],cashSessions:[],cashMovements:[]}};
    await route.fulfill({json,headers});
  });
  await page.addInitScript(()=>localStorage.setItem("pos.session","a".repeat(64)));
  await page.goto("/");
  const btn=(name:string)=>page.getByRole("button",{name,exact:true});
  await btn("設定").click();
  await btn("バックアップ").click();
  await page.getByLabel("ファイルから復元").setInputFiles({name:"signed.json",mimeType:"application/json",buffer:Buffer.from(JSON.stringify(data))});
  const confirm=page.getByRole("dialog",{name:"確認"});
  await confirm.getByRole("button",{name:"続ける"}).click();
  await expect(page.getByText("復元しました")).toBeVisible();
  await btn("戻る").click();
  await btn("アカウント管理").click();
  await expect(btn("共有店舗に切り替える")).toBeVisible();
  async function first(){
    await expect(page.locator("html")).not.toHaveAttribute("data-pos-detail-slide", /.+/);
    await btn("共有店舗に切り替える").evaluate(el=>el.scrollIntoView({block:"center",behavior:"instant"}));
    await expect(btn("共有店舗に切り替える")).toBeInViewport();
    await btn("共有店舗に切り替える").click();
    await expect(confirm).toContainText("共有店舗に切り替えますか？");
    await expect(confirm).toContainText("受領サイン 1件");
    await expect(confirm).toContainText("管理者のみ閲覧");
  }
  const signatureRows=(replacement?:typeof signatures)=>page.evaluate(replacement=>new Promise<unknown[]>((resolve,reject)=>{
    const req=indexedDB.open("neglegere-pos");req.onerror=()=>reject(req.error);req.onsuccess=()=>{
      const db=req.result,tx=db.transaction("refundSignatures",replacement?"readwrite":"readonly"),table=tx.objectStore("refundSignatures");
      if(replacement){table.clear();for(const row of replacement)table.put(row);}
      const rows=table.getAll();tx.oncomplete=()=>{db.close();resolve(rows.result);};tx.onabort=()=>reject(tx.error);
    };
  }),replacement);
  await first();await confirm.getByRole("button",{name:"キャンセル"}).click();
  expect(payloads).toHaveLength(0);expect(await signatureRows()).toEqual(signatures);
  // A concurrent change to the signature set invalidates the exact consent
  // snapshot. Restore the synthetic record afterwards, never upload it under
  // a consent for a different set.
  await first();await signatureRows([]);
  await confirm.getByRole("button",{name:"続ける"}).click();
  await expect(page.getByText(/署名またはログイン状態が変更されました/)).toBeVisible();
  expect(payloads).toHaveLength(0);await signatureRows(signatures);
  await expect(page.getByText(/署名またはログイン状態が変更されました/)).toBeHidden();
  await first();
  await page.evaluate(()=>localStorage.setItem("pos.session","b".repeat(64)));
  await confirm.getByRole("button",{name:"続ける"}).click();
  await expect(page.getByText(/署名またはログイン状態が変更されました/)).toBeVisible();
  expect(payloads).toHaveLength(0);
  await page.evaluate(()=>localStorage.setItem("pos.session","a".repeat(64)));
  await first();await confirm.getByRole("button",{name:"続ける"}).click();
  await expect(confirm).toBeHidden();
  await expect.poll(()=>payloads.length).toBe(1);
  expect(payloads[0].refundSignaturesConfirmed).toBe(true);
  expect(payloads[0].refundSignatures).toEqual(signatures);
  expect(payloads[0].data).not.toHaveProperty("refundSignatures");
  await expect(page.locator(".shop-select")).toContainText("管理者");
});

});

test("署名画像はiPhoneのBlob URLデコード障害を回避し、拒否後も同じ入力画面で再試行できる",async({page,context})=>{
  await page.setViewportSize({width:320,height:667});
  await context.route("https://neglegere.com/pos-refund-sign",route=>route.fulfill({
    contentType:"text/html; charset=utf-8",body:`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
      <button id="bad">不正画像</button><button id="duplicate">古い試行</button><button id="valid">有効画像</button>
      <p id="state">original strokes</p><script>
      const session=new URLSearchParams(location.hash.slice(1)).get("session");
      const attempt="11111111-1111-4111-8111-111111111111";
      const next="22222222-2222-4222-8222-222222222222";
      const post=(type,more={})=>parent.postMessage({type:"pos-refund-sign:"+type,version:1,session,...more},"*");
      addEventListener("message",e=>{
        if(e.source!==parent || e.data.session!==session || e.data.version!==1)return;
        if(e.data.type==="pos-refund-sign:init")document.body.dataset.init=Object.keys(e.data).sort().join(",");
        if(e.data.type==="pos-refund-sign:rejected"&&e.data.attempt===attempt)document.body.dataset.rejected="true";
      });
      post("ready",{retry:true});
      const send=(id)=>{const canvas=document.createElement("canvas");canvas.width=64;canvas.height=32;const ctx=canvas.getContext("2d");ctx.fillRect(5,5,20,4);canvas.toBlob(image=>post("result",{attempt:id,image}),"image/png");};
      document.querySelector("#bad").onclick=()=>post("result",{attempt,image:new Blob(["invalid png"],{type:"image/png"})});
      document.querySelector("#duplicate").onclick=()=>send(attempt);
      document.querySelector("#valid").onclick=()=>send(next);
      </script>`
  }));
  await page.goto("/");
  const btn=(name:string)=>page.getByRole("button",{name,exact:true});
  await btn("商品").click();await btn("商品を登録").click();await page.getByLabel("商品名",{exact:true}).fill("署名復旧テスト");
  await page.getByLabel("価格（円）").fill("100");await page.getByLabel("在庫数").fill("2");await btn("保存する").click();
  await btn("レジ").click();await btn("商品一覧から追加").click();await selectRegisterPickerProduct(page,"署名復旧テスト");
  await btn("会計へ進む").click();await btn("丁度").click();await btn("会計を完了").click();await expect(page.getByText(/会計完了/)).toBeVisible();
  await btn("売上").click();await page.locator("summary").filter({hasText:"¥100"}).click();await btn("商品を返品").click();
  await btn("署名復旧テストの返品数量を増やす").click();await btn("返品内容を確認").click();
  await page.evaluate(()=>{
    const create=URL.createObjectURL.bind(URL);
    URL.createObjectURL=value=>{if(value instanceof Blob&&value.type==="image/png")throw Error("iOS PNG Blob URL failure");return create(value);};
    Image.prototype.decode=()=>Promise.reject(new DOMException("Loading error","EncodingError"));
  });
  await btn("受領サインを追加").click();
  const dlg=page.getByRole("dialog",{name:"受領サイン",exact:true}), iframe=dlg.locator("iframe"), child=page.frameLocator('iframe[title="Neglegere 署名エディター"]');
  await expect(child.locator("body")).toHaveAttribute("data-init","retry,session,type,version");
  await expect(dlg.locator(".background-editor-heading")).toHaveCount(0);
  await dlg.evaluate(el=>Promise.all(el.getAnimations().map(animation=>animation.finished)));
  const before=await iframe.boundingBox();expect(before).toBeTruthy();expect(before!.height).toBeGreaterThanOrEqual(660);
  await child.locator("#bad").click();await expect(child.locator("body")).toHaveAttribute("data-rejected","true");
  await expect(child.locator("#state")).toHaveText("original strokes");
  await expect(dlg.getByRole("alert")).toHaveCount(0);
  const after=await iframe.boundingBox();expect(after).toBeTruthy();
  expect(after!.width).toBeCloseTo(before!.width,0);expect(after!.height).toBeCloseTo(before!.height,0);
  await child.locator("#duplicate").click();await expect(dlg).toBeVisible();
  await expect(page.getByAltText("受領サインの確認画像")).toHaveCount(0);
  await child.locator("#valid").click();await expect(dlg).toHaveCount(0);
  await expect(page.getByAltText("受領サインの確認画像")).toBeVisible();
  // Signature receipt is only a draft; no refund is recorded before explicit confirm.
  await expect(page.getByText("返金 ¥100")).toHaveCount(0);
  await btn("¥100の返品を確定").click();await expect(btn("署名済み・受領サインを見る")).toBeVisible();
});

test("v2署名バイト転送はBlob構造化転送と両ブラウザ画像デコーダ障害から復旧し、拒否理由を区別する",async({page,context})=>{
  const canonical="iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAEElEQVR4AQEFAPr/AAAAAP8BBAEAeX5eMQAAAABJRU5ErkJggg==";
  function u32(value:number){const out=Buffer.alloc(4);out.writeUInt32BE(value>>>0);return out;}
  function chunk(type:string,payload:Buffer){
    const content=Buffer.concat([Buffer.from(type),payload]);let crc=-1;
    for(const byte of content){crc^=byte;for(let bit=0;bit<8;bit++)crc=(crc>>>1)^(0xedb88320&-(crc&1));}
    return Buffer.concat([u32(payload.length),content,u32(crc^-1)]);
  }
  function png(width:number,height:number,change:(compressed:Buffer)=>Buffer=bytes=>bytes){
    const raw=Buffer.alloc((width*4+1)*height);raw[4]=255;
    const compressed=change(deflateSync(raw));
    return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk("IHDR",Buffer.concat([u32(width),u32(height),Buffer.from([8,6,0,0,0])])),chunk("IDAT",compressed),chunk("IEND",Buffer.alloc(0))]).toString("base64");
  }
  const badAdler=png(1,1,bytes=>{bytes[bytes.length-1]^=1;return bytes;});
  // Additional compressed bytes after a valid zlib stream, with repeated
  // matching Adler trailer: native deflate must reject the trailing stream.
  const trailing=png(1,1,bytes=>Buffer.concat([bytes,bytes.subarray(bytes.length-4)]));
  const maximum=png(1024,512);
  await page.setViewportSize({width:375,height:667});
  await context.route("https://neglegere.com/pos-refund-sign",route=>route.fulfill({contentType:"text/html; charset=utf-8",body:`<!doctype html><meta charset="utf-8">
    <button id="wrong">wrong transport</button><button id="size">bad size</button><button id="magic">bad png</button><button id="crc">bad crc</button><button id="adler">bad adler</button><button id="trailing">trailing zlib</button><button id="maximum">max pixels</button><button id="valid">valid attempt</button><p id="stroke">drawing preserved</p><script>
    const session=new URLSearchParams(location.hash.slice(1)).get("session"),raw="${canonical}",badAdler="${badAdler}",trailing="${trailing}",maximum="${maximum}";
    function post(type,more={},version=1){parent.postMessage({type:"pos-refund-sign:"+type,version,session,...more},"*")}
    function attempt(){const id=crypto.randomUUID();document.body.dataset.current=id;delete document.body.dataset.code;return id;}
    function result(imageBase64){post("result",{attempt:attempt(),transport:"base64-v2",imageBase64},2);}
    window.addEventListener("message",e=>{
      if(e.source!==parent||e.data.session!==session)return;
      if(e.data.type==="pos-refund-sign:init")document.body.dataset.transport=e.data.transport;
      if(e.data.type==="pos-refund-sign:rejected"&&e.data.version===2&&e.data.attempt===document.body.dataset.current)document.body.dataset.code=e.data.code;
    });
    post("ready",{retry:true,transports:["base64-v2","arraybuffer-v2"]});
    document.getElementById("wrong").onclick=()=>post("result",{attempt:attempt(),image:new Blob(["wrong"],{type:"image/png"})});
    document.getElementById("size").onclick=()=>result("A".repeat(180000));
    document.getElementById("magic").onclick=()=>result("AAAA");
    document.getElementById("crc").onclick=()=>{const bytes=Uint8Array.from(atob(raw),c=>c.charCodeAt(0));bytes[40]^=1;result(btoa(String.fromCharCode(...bytes)));};
    document.getElementById("adler").onclick=()=>result(badAdler);document.getElementById("trailing").onclick=()=>result(trailing);document.getElementById("maximum").onclick=()=>result(maximum);
    document.getElementById("valid").onclick=()=>result(raw);
    </script>`}));
  await page.goto("/");
  const btn=(name:string)=>page.getByRole("button",{name,exact:true});
  await btn("商品").click();await btn("商品を登録").click();await page.getByLabel("商品名",{exact:true}).fill("署名v2試行");
  await page.getByLabel("価格（円）").fill("100");await page.getByLabel("在庫数").fill("2");await btn("保存する").click();
  await btn("レジ").click();await btn("商品一覧から追加").click();await selectRegisterPickerProduct(page,"署名v2試行");
  await btn("会計へ進む").click();await btn("丁度").click();await btn("会計を完了").click();await expect(page.getByText(/会計完了/)).toBeVisible();
  await btn("売上").click();await page.locator("summary").filter({hasText:"¥100"}).click();await btn("商品を返品").click();
  await btn("署名v2試行の返品数量を増やす").click();await btn("返品内容を確認").click();
  await page.evaluate(()=>{
    Blob.prototype.arrayBuffer=()=>Promise.reject(new Error("iOS transferred Blob unreadable"));
    const NativeImage=Image,descriptor=Object.getOwnPropertyDescriptor(HTMLImageElement.prototype,"src")!;
    window.Image=(function(width?:number,height?:number){
      const img=new NativeImage(width,height);
      Object.defineProperty(img,"src",{get:descriptor.get,set(){setTimeout(()=>img.dispatchEvent(new Event("error")),0);}});
      return img;
    }) as unknown as typeof Image;
    window.createImageBitmap=(()=>Promise.reject(new Error("iOS bitmap decode failed"))) as typeof createImageBitmap;
    const NativeDeflate=DecompressionStream;
    let first=true;
    window.DecompressionStream=(function(format:CompressionFormat){
      if(first){first=false;throw Error("decoder first failure");}
      return new NativeDeflate(format);
    }) as unknown as typeof DecompressionStream;
  });
  await btn("受領サインを追加").click();
  const dlg=page.getByRole("dialog",{name:"受領サイン",exact:true}),child=page.frameLocator('iframe[title="Neglegere 署名エディター"]');
  await expect(dlg).toHaveAttribute("data-signature-transport","base64-v2");
  await expect(child.locator("body")).toHaveAttribute("data-transport","base64-v2");
  for(const [selector,code] of [["wrong","S01"],["size","S02"],["magic","S03"],["crc","S04"],["valid","S05"],["adler","S04"],["trailing","S04"]]){
    await child.locator("#"+selector).click();
    await expect(child.locator("body")).toHaveAttribute("data-code",code,{timeout:20000});
    await expect(child.locator("#stroke")).toHaveText("drawing preserved");
    await expect(dlg).toBeVisible();
  }
  await child.locator("#maximum").click();
  await expect(dlg).toHaveCount(0,{timeout:20000});
  const image=page.getByAltText("受領サインの確認画像");
  await expect(image).toHaveAttribute("src","data:image/png;base64,"+maximum);
  await expect.poll(()=>image.evaluate(el=>(el as HTMLImageElement).naturalWidth)).toBe(1024);
  await expect.poll(()=>image.evaluate(el=>(el as HTMLImageElement).naturalHeight)).toBe(512);
  await image.evaluate(el=>el.dispatchEvent(new Event("error")));
  await expect(page.locator(".refund-sign-field").getByRole("alert")).toContainText("V03");await btn("再表示").click();
  await expect(image).toHaveAttribute("src","data:image/png;base64,"+maximum);
  await btn("¥100の返品を確定").click();
  await expect(btn("署名済み・受領サインを見る")).toBeVisible();await btn("署名済み・受領サインを見る").click();
  const recorded=page.getByAltText("記録された受領サイン");await expect(recorded).toBeVisible();
  await recorded.evaluate(el=>el.dispatchEvent(new Event("error")));
  await expect(page.getByRole("dialog",{name:"受領サイン"}).getByRole("alert")).toContainText("署名の記録は保持されています");
  await btn("再表示").click();await expect(recorded).toHaveAttribute("src","data:image/png;base64,"+maximum);
});

test("領収書は希望時だけ発行、売上履歴から再発行できる",async({page})=>{
 await page.setViewportSize({width:320,height:740});
 await page.addInitScript(()=>{
    Object.defineProperty(navigator,"share",{value:undefined,configurable:true});
    const w=window as unknown as {receiptDrawnText:string[]};w.receiptDrawnText=[];
    const original=CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText=function(text,x,y,maxWidth){
      w.receiptDrawnText.push(String(text));
      if(maxWidth===undefined)original.call(this,text,x,y);
      else original.call(this,text,x,y,maxWidth);
    };
 });
 const b=(name:string)=>page.getByRole("button",{name,exact:true});
 await page.goto("/");
 await b("商品").click();await b("商品を登録").click();
 await page.getByLabel("商品名").fill("領収書テスト商品");await page.getByLabel("価格（円）").fill("330");
 await page.getByLabel("在庫数").fill("4");await b("保存する").click();
 await b("レジ").click();
 async function add(){await b("商品一覧から追加").click();await selectRegisterPickerProduct(page,"領収書テスト商品");await b("会計へ進む").click();await b("丁度").click();}
 await add();await b("会計を完了").click();
 await expect(page.getByText(/会計完了/)).toBeVisible();await expect(page.getByRole("dialog",{name:"領収書の発行"})).toHaveCount(0);
 await add();await b("領収書（見本・発行）").click();
 await page.getByLabel("宛名").fill("宛名サンプル");await page.getByLabel("発行者名",{exact:true}).fill("お店サンプル");
 await b("発行者情報を保存").click();await expect(page.getByText("発行者情報をこの端末に保存しました")).toBeVisible();
 await b("閉じる").click();await b("破棄して戻る").click();await b("領収書（見本・発行）").click();
 await expect(page.getByLabel("発行者名",{exact:true})).toHaveValue("お店サンプル");await expect(page.getByLabel("宛名")).toHaveValue("");
 expect(await page.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith("pos.receiptIssuer.")).map(k=>localStorage.getItem(k)).join())).not.toContain("宛名サンプル");
 await page.getByLabel("宛名").fill("宛名サンプル");
 await b("明細レシート").click();await b("会計完了後に発行する").click();
 await expect(page.getByText("発行予定")).toBeVisible();
 await b("会計を完了").click();
 const issue=page.getByRole("dialog",{name:"領収書の発行"});
 await expect(page.getByRole("heading",{name:"会計完了",exact:true})).toBeVisible();
 await expect(issue).toHaveCount(0);
 await b("領収書を発行").click();
 await expect(issue).toBeVisible();await expect(issue).toContainText("宛名サンプル 様");
 await expect(issue).toContainText("¥330－");await expect(issue).toContainText("内消費税額");await expect(issue).toContainText("領収書テスト商品");
 await expect(issue).not.toContainText("領収書番号");
 await issue.getByRole("button",{name:"発行してPDFを作成"}).click();
 await expect(issue.getByRole("button",{name:"PDF保存・共有"})).toBeVisible();
 const output=page.waitForEvent("download");await issue.getByRole("button",{name:"PDF保存・共有"}).click();
 const download=await output;
 expect(download.suggestedFilename()).toMatch(/^明細レシート_[0-9-]+\.pdf$/);
 const doc=await PDFDocument.load(await readFile(await download.path()));expect(doc.getPageCount()).toBe(1);
 const drawn=await page.evaluate(()=>(window as unknown as {receiptDrawnText:string[]}).receiptDrawnText);
 expect(drawn.some(text=>text.includes("領収書番号")||/[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}/i.test(text))).toBe(false);
 expect(drawn).toContain("明細レシート");
 expect(doc.getPage(0).getWidth()).toBeCloseTo(595.28);
 await issue.getByRole("button",{name:"閉じる",exact:true}).click();
 await b("次の会計へ").click();
 await expect(b("商品一覧から追加")).toBeVisible();
 await expect(issue).toHaveCount(0);
 await b("売上").click();
 const history=page.getByText("売上履歴",{exact:true}).locator("..");
 await history.locator("details > summary").first().click();await b("領収書を発行・再発行").first().click();
 await expect(issue).toContainText("宛名サンプル 様");
 await issue.getByRole("button",{name:"再発行してPDFを作成"}).click();
 await expect(issue).toContainText("再発行");await expect(issue).not.toContainText("領収書番号");await expect(issue.getByRole("button",{name:"PDF保存・共有"})).toBeVisible();
 await issue.getByRole("button",{name:"閉じる",exact:true}).click();
 await b("会計取消").first().click();await b("続ける").click();
 await expect(history.locator("details").first()).toContainText("取消・返品済みのため領収書は発行できません");
});

test("共有店舗の遅延同期と同一権限の再同期でカートを自動復元する", async ({ page }) => {
  const store = { id: crypto.randomUUID(), name: "遅延店舗", role: "cashier" };
  const product = { id: "PABCDEF1234567890", name: "復元商品", price: 100, taxRate: 10, stock: 2, category: "", createdAt: 1, updatedAt: 1 };
  await page.addInitScript(id => {
    localStorage.setItem("pos.remote", id);
    localStorage.setItem("pos.session", "a".repeat(64));
    new MutationObserver(() => {
      const toast = document.querySelector(".notification-toast")?.textContent;
      if (toast?.includes("同期してください")) sessionStorage.setItem("syncToast", toast);
    }).observe(document, { childList: true, subtree: true, characterData: true });
  }, store.id);
  let reads = 0;
  let release!: () => void;
  const pause = () => new Promise<void>(resolve => { release = resolve; });
  let gate = pause();
  await page.route("https://neglegere.com/api/pos", async route => {
    const { action } = route.request().postDataJSON();
    if (action === "read") {
      reads++;
      await gate;
    }
    const json = action === "account" ? { owner: false, stores: [store], members: [], invitations: [] } : {
      role: store.role, version: reads,
      data: { products: [product], sales: [], saleItems: [], categories: [], productImages: [], paymentQrs: [] },
    };
    await route.fulfill({ json, headers: { "access-control-allow-origin": "*" } });
  });
  await page.goto("/");
  await expect.poll(() => reads).toBe(1);
  const add = page.getByRole("button", { name: "商品一覧から追加", exact: true });
  await expect(add).toBeHidden();
  const toast = () => page.evaluate(() => sessionStorage.getItem("syncToast"));
  expect.soft(await toast()).toBeNull();
  release();
  await add.click();
  await selectRegisterPickerProduct(page,product.name);
  const checkout = page.getByRole("button", { name: "会計へ進む", exact: true });
  await expect(checkout).toBeEnabled();
  gate = pause();
  // Simulate another tab invalidating the cursor before a full refresh.
  await page.evaluate(id => new Promise<void>((resolve, reject) => {
    const request = indexedDB.open("neglegere-pos-remote-" + id);
    request.onsuccess = () => {
      const database = request.result;
      const tx = database.transaction("sharedSync", "readwrite");
      tx.objectStore("sharedSync").clear();
      tx.onabort = () => reject(tx.error);
      tx.oncomplete = () => {
        database.close();
        document.dispatchEvent(new Event("visibilitychange"));
        resolve();
      };
    };
  }), store.id);
  await expect.poll(() => reads).toBe(2);
  await page.evaluate(() => window.dispatchEvent(new StorageEvent("storage", { key: "pos.remote" })));
  await expect.poll(async () => checkout.isEnabled({ timeout: 300 }).catch(() => false), { timeout: 2000 }).toBeFalsy();
  release();
  await expect(checkout).toBeEnabled();
  await expect(page.getByRole("region",{name:"カート"}).getByText(product.name, { exact: true })).toBeVisible();
  expect(await toast()).toBeNull();
});

test("端末容量の警告と会計保存失敗から安全に再試行",async({page})=>{
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  await page.addInitScript(()=>{
    Object.defineProperty(navigator.storage,"estimate",{value:async()=>({usage:800*1024**2,quota:1000*1024**2})});
    const state=window as unknown as {quotaFail:boolean};
    state.quotaFail=false;
    const add=IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add=function(value:unknown,key?:IDBValidKey){
      if(state.quotaFail&&this.name==="sales")throw new DOMException("quota","QuotaExceededError");
      return add.call(this,value,key);
    };
  });
  await page.goto("/");
  await expect(page.getByText("端末の保存容量が少なくなっています",{exact:true})).toBeVisible();
  await button("設定").click();
  await expect(page.getByRole("group",{name:"データ管理",exact:true}).getByRole("heading",{name:"端末の保存状況",exact:true})).toHaveCount(0);
  await expect(page.getByText("端末の保存容量が少なくなっています",{exact:true})).toBeVisible();
  await button("保存状況を見る").click();
  await expect(page.getByRole("dialog",{name:"端末の保存状況"})).toBeVisible();
  await button("閉じる").click();
  await button("商品").click();
  await button("商品を登録").click();
  await page.getByLabel("商品名").fill("容量テスト");
  await page.getByLabel("価格（円）").fill("300");
  await button("保存する").click();
  await button("レジ").click();
  await button("商品一覧から追加").click();
  await selectRegisterPickerProduct(page,"容量テスト");
  await button("会計へ進む").click();
  await page.getByLabel("お預かり").fill("300");
  await page.evaluate(()=>{(window as unknown as {quotaFail:boolean}).quotaFail=true;});
  await button("会計を完了").click();
  const dialog=page.getByRole("dialog",{name:"保存容量が不足しています"});
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("カートの商品は残っています");
  await page.evaluate(()=>{(window as unknown as {quotaFail:boolean}).quotaFail=false;});
  await button("カートに戻る").click();
  await expect(page.getByRole("region",{name:"カート"}).getByText("容量テスト",{exact:true})).toBeVisible();
  await button("会計へ進む").click();
  await page.getByLabel("お預かり").fill("300");
  await button("会計を完了").click();
  await expect(page.getByText(/会計完了/)).toBeVisible();
  await button("売上").click();
  await expect(page.locator("summary").filter({hasText:"¥300"})).toHaveCount(1);
});

test("階層遷移は共通の右進入・右退出を使い、タブや動きを減らす設定では発火しない",async({page})=>{
  await page.addInitScript(()=>{
    const w=window as unknown as {slides:string[]};w.slides=[];
    new MutationObserver(records=>{
      if(records.some(record=>record.attributeName==="data-pos-detail-slide")){
        const direction=document.documentElement.dataset.posDetailSlide;
        if(direction&&w.slides.at(-1)!==direction)w.slides.push(direction);
      }
    }).observe(document,{subtree:true,attributes:true,attributeFilter:["data-pos-detail-slide"]});
  });
  await page.goto("/");
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  await button("商品").click();
  await button("商品を登録").click();
  await expect(page.getByRole("heading",{name:"新規商品",exact:true})).toBeVisible();
  await expect.poll(()=>page.evaluate(()=>(window as unknown as {slides:string[]}).slides)).toEqual(["forward"]);
  await button("戻る").click();
  await expect(button("商品を登録")).toBeVisible();
  await expect.poll(()=>page.evaluate(()=>(window as unknown as {slides:string[]}).slides)).toEqual(["forward","back"]);
  await button("売上").click();
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.getByRole("button",{name:/レジ締め/}).click();
  await expect(page.getByRole("heading",{name:"レジ締め",exact:true})).toBeVisible();
  await expect.poll(()=>page.evaluate(()=>(window as unknown as {slides:string[]}).slides)).toEqual(["forward","back"]);
});


test("店舗情報の手入力を保存して選択中店舗の領収書に反映する",async({page})=>{
  await page.route("https://opendata.neglegere.com/**",route=>route.abort());
  await page.goto("/");
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  await button("設定").click();
  await button("店舗情報").click();
  const pane=page.locator(".store-info-screen");
  await expect(pane.getByRole("heading",{name:"店舗情報",exact:true})).toBeVisible();
  await pane.getByLabel("店舗名",{exact:true}).fill("住所テスト店");
  await pane.getByLabel(/郵便番号/).fill("225-0011");
  await pane.getByLabel(/都道府県/).fill("神奈川県");
  await pane.getByLabel(/市区町村/).fill("横浜市青葉区");
  await pane.getByLabel(/町名・番地/).fill("あざみ野1-2");
  await pane.getByLabel(/電話番号/).fill("0450000000");
  await pane.getByRole("button",{name:"保存する"}).click();
  await expect(page.getByText("店舗情報を保存しました")).toBeVisible();
  await page.reload();
  await button("設定").click();
  await button("店舗情報").click();
  await expect(pane.getByLabel(/町名・番地/)).toHaveValue("あざみ野1-2");
  await expect(pane.getByLabel("店舗名",{exact:true})).toHaveValue("住所テスト店");
  await button("戻る").click();
  await button("商品").click();
  await button("商品を登録").click();
  await page.getByLabel("商品名",{exact:true}).fill("住所テスト商品");
  await page.getByLabel("価格（円）").fill("300");
  await button("保存する").click();
  await button("レジ").click();
  await button("商品一覧から追加").click();
  await selectRegisterPickerProduct(page,"住所テスト商品");
  await button("会計へ進む").click();
  await button("領収書（見本・発行）").click();
  const dialog=page.getByRole("dialog",{name:"領収書",exact:true});
  await expect(dialog.getByLabel("発行者名",{exact:true})).toHaveValue("住所テスト店");
  await dialog.getByText("発行者の追加情報").click();
  await expect(dialog.getByLabel("住所",{exact:true})).toHaveValue("〒225-0011 神奈川県横浜市青葉区あざみ野1-2");
  await expect(dialog.getByLabel("電話番号",{exact:true})).toHaveValue("0450000000");
});


test("店舗情報は郵便番号の複数候補と都道府県・市区町村APIを利用できる",async({page})=>{
  const pref=Array.from({length:47},(_,i)=>({lg_code:String(i+1).padStart(2,"0")+"0000",pref:i===13?"神奈川県":"都道府県"+(i+1)}));
  const city={lg_code:"141178",pref:"神奈川県",city:"横浜市",ward:"青葉区"};
  const index="/postal-index/2.json";
  const path="/v1/town-postal-codes/by-key/141178";
  const responses:Record<string,unknown>={
    "/v1/prefectures/all":pref,
    "/v1/cities/all":[city,{lg_code:"011001",pref:"北海道",city:"札幌市"}],
    [index]:{"2250011":["141178"]},
    [path]:[{...city,post_code:"2250011",oaza_cho:"あざみ野"},{...city,post_code:"2250011",oaza_cho:"あざみ野二丁目"}]
  };
  await page.route("**/postal-index/2.json",route=>route.fulfill({json:responses[index]}));
  await page.route("https://opendata.neglegere.com/**",route=>route.fulfill({headers:{"access-control-allow-origin":"*"},json:responses[new URL(route.request().url()).pathname]??[]}));
  await page.goto("/");
  await page.getByRole("button",{name:"設定",exact:true}).click();
  await page.getByRole("button",{name:"店舗情報"}).click();
  const pane=page.locator(".store-info-screen");
  await pane.getByLabel(/郵便番号/).fill("2250011");
  await pane.getByRole("button",{name:"住所を検索",exact:true}).click();
  await pane.getByRole("button",{name:"神奈川県横浜市青葉区あざみ野二丁目",exact:true}).click();
  await expect(pane.getByLabel(/町名・番地/)).toHaveValue("あざみ野二丁目");
  await expect(pane.locator("select").first()).toHaveValue("神奈川県");
  await expect(pane.locator("select").nth(1)).toHaveValue("横浜市青葉区");
});

test("店舗情報の短い詳細画面と戻る遷移は不透明なビューポートを使い、ヘッダーを二重描画しない",async({page})=>{
  await page.addInitScript(()=>{
    type Sample={direction:string|undefined;rootOld:string;rootNew:string;oldOpacity:string;newOpacity:string;groupAnimation:string;oldShop:string;newShop:string;oldNav:string;newNav:string;mainCapture:string};
    const w=window as unknown as {slideFrames:Sample[]};w.slideFrames=[];
    const original=document.startViewTransition?.bind(document);
    if(!original)return;
    document.startViewTransition=(callback)=>{
      const transition=original(callback);
      void transition.ready.then(()=>{
        const root=document.documentElement;
        const css=(selector:string)=>getComputedStyle(root,selector);
        const old=css("::view-transition-old(root)"),next=css("::view-transition-new(root)");
        w.slideFrames.push({
          direction:root.dataset.posDetailSlide,rootOld:old.animationName,rootNew:next.animationName,
          oldOpacity:old.opacity,newOpacity:next.opacity,groupAnimation:css("::view-transition-group(root)").animationName,
          oldShop:css("::view-transition-old(pos-detail-shop)").display,newShop:css("::view-transition-new(pos-detail-shop)").display,
          oldNav:css("::view-transition-old(pos-detail-nav)").display,newNav:css("::view-transition-new(pos-detail-nav)").display,
          mainCapture:getComputedStyle(document.querySelector("body > main")!).viewTransitionName
        });
      }).catch(()=>undefined);
      return transition;
    };
  });
  await page.route("https://opendata.neglegere.com/**",route=>route.abort());
  await page.goto("/");
  const b=(name:string)=>page.getByRole("button",{name,exact:true});
  await b("設定").click();
  await b("店舗情報").click();
  await expect(page.locator(".store-info-screen")).toBeVisible();
  await expect(page.locator("html")).not.toHaveAttribute("data-pos-detail-slide",/.+/);
  await b("戻る").click();
  await expect(b("店舗情報")).toBeVisible();
  await expect(page.locator("html")).not.toHaveAttribute("data-pos-detail-slide",/.+/);
  const samples=await page.evaluate(()=>(window as unknown as {slideFrames:unknown[]}).slideFrames);
  expect(samples).toEqual(["forward","back"].map(direction=>({
    direction,rootOld:"pos-slide-old-"+direction,rootNew:"pos-slide-new-"+direction,
    oldOpacity:"1",newOpacity:"1",groupAnimation:"none",oldShop:"block",newShop:"none",oldNav:"block",newNav:"none",mainCapture:"none"
  })));
  await page.evaluate(()=>Object.defineProperty(document,"startViewTransition",{value:undefined,configurable:true}));
  await b("店舗情報").click();
  await expect(page.locator(".store-info-screen")).toBeVisible();
  await expect(page.locator("html")).not.toHaveAttribute("data-pos-detail-slide",/.+/);
  await b("戻る").click();
  await expect(b("店舗情報")).toBeVisible();
});

test("商品番号をスキャン画面内で自動照合し番号の競合・IME・カメラ復帰を扱う", async ({page}) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "standalone", { value: true, configurable: true });
    const streams: MediaStream[] = [], notes: number[] = [];
    Object.assign(window, { scannerTestStreams: streams, scannerTestNotes: notes });
    const tone = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function (this: OscillatorNode, when?: number) {
      notes.push(this.frequency.value);
      tone.call(this, when);
    };
    navigator.mediaDevices.getUserMedia = async () => {
      const c = document.createElement("canvas");
      // Alternate aspect ratios on reopening, as iOS can change orientation.
      c.width = streams.length % 2 ? 360 : 480;
      c.height = streams.length % 2 ? 480 : 360;
      const ctx = c.getContext("2d")!;
      const stream = c.captureStream(15);
      streams.push(stream);
      const timer = setInterval(() => {
        if (!stream.active) clearInterval(timer);
        ctx.fillStyle = "white"; ctx.fillRect(0,0,c.width,c.height);
      },60);
      return stream;
    };
  });
  await page.goto("/");
  const button = (name:string) => page.getByRole("button",{name,exact:true});
  await button("商品").click();
  await button("商品を登録").click();
  await page.getByLabel("商品名",{exact:true}).fill("番号テスト");
  await page.getByLabel("価格（円）").fill("200");
  await button("保存する").click();
  await expect(page.getByText("番号テスト",{exact:true})).toBeVisible();
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open("neglegere-pos");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction("products", "readwrite");
      tx.oncomplete = () => { open.result.close(); resolve(); };
      tx.onabort = () => reject(tx.error);
      for (const productNumber of [123, 1234]) tx.objectStore("products").add({
        id: "P" + String(productNumber).padStart(16, "0"), name: "競合商品" + productNumber,
        productNumber, price: 100, stock: 10, category: "", taxRate: 0, createdAt: productNumber, updatedAt: productNumber,
      });
    };
  }));
  await button("レジ").click();
  await button("QR・バーコードをスキャン").click();
  const input = page.getByLabel("商品番号",{exact:true});
  const status = page.locator(".scanNumberStatus");
  const result = page.getByRole("dialog",{name:"スキャン結果"});
  const notes = () => page.evaluate(() => (window as unknown as { scannerTestNotes: number[] }).scannerTestNotes);
  await expect(page.locator("#scan-number-limit")).toHaveText("最大4桁");
  await expect(button("照合")).toHaveCount(0);
  await input.fill("999");
  await expect(status).toHaveText("一致する商品番号がありません");
  await expect(input).toHaveValue("999");
  await expect(result).toHaveCount(0);
  expect(await notes()).toEqual([]);
  await input.fill("123");
  await expect(status).toContainText("完了キー");
  await expect(result).toHaveCount(0);
  await input.fill("1234");
  await expect(result).toContainText("競合商品1234");
  await expect.poll(notes).toEqual([2800]);
  await expect(button("カートを見る")).toHaveCount(0);
  await button("キャンセル").click();
  await input.fill("123");
  await expect(status).toContainText("完了キー");
  await input.press("Enter");
  await expect(result).toContainText("No.123");
  await expect(result).not.toContainText("No.1234");
  await expect.poll(notes).toEqual([2800, 2800]);
  await button("キャンセル").click();
  // The iOS numeric keypad has no Return key on some versions.
  await input.fill("123");
  await expect(status).toContainText("枠タップ");
  await page.locator(".scanner.active .target").tap();
  await expect(result).toContainText("No.123");
  await expect.poll(notes).toEqual([2800, 2800, 2800]);
  await button("キャンセル").click();
  await input.fill("1");
  await expect(status).toContainText("表示の番号");
  await input.dispatchEvent("compositionstart");
  await input.fill("００１");
  await input.press("Enter");
  await page.waitForTimeout(450);
  await expect(result).toHaveCount(0);
  expect(await notes()).toEqual([2800, 2800, 2800]);
  await input.dispatchEvent("compositionend", { data: "００１" });
  await expect(result).toContainText("No.001");
  await expect(result).toContainText("番号テスト");
  await expect.poll(notes).toEqual([2800, 2800, 2800, 2800]);
  await button("キャンセル").click();
  // Explicit completion can supersede debounce, but must not beep twice.
  await input.fill("001");
  await input.press("Enter");
  await expect(result).toContainText("No.001");
  await page.waitForTimeout(400);
  expect(await notes()).toEqual([2800, 2800, 2800, 2800, 2800]);
  await expect(button("カートを見る")).toHaveCount(0);
  await button("カートに入れる").click();
  await expect(button("カートを見る")).toBeVisible();
  const camera = page.locator(".scanner[data-full=true]");
  const video = camera.locator("video");
  // A native resize can invalidate intrinsic video dimensions before the
  // asynchronous decoder has returned. Its stale frame must be masked now.
  await expect(video).toHaveAttribute("data-camera-ready", "");
  expect(await video.evaluate(v => {
    Object.defineProperty(v, "videoWidth", { configurable: true, value: 0 });
    try {
      v.dispatchEvent(new Event("resize"));
      return v.hasAttribute("data-camera-ready");
    } finally { Reflect.deleteProperty(v, "videoWidth"); }
  })).toBe(false);
  async function cover() {
    await expect(video).toHaveAttribute("data-camera-ready", "");
    await expect.poll(() => camera.evaluate(el => {
      const v = el.querySelector("video")!;
      const p = el.getBoundingClientRect(), b = v.getBoundingClientRect();
      const cart = el.querySelector(".scanCart")!.getBoundingClientRect();
      const number = el.querySelector(".scanNumber")!.getBoundingClientRect();
      const checkout = el.querySelector(".scanCart button:last-child")!.getBoundingClientRect();
      const hit = document.elementFromPoint(checkout.x + checkout.width / 2, checkout.bottom - 2);
      return el.parentElement === document.body &&
        p.top === 0 && Math.abs(p.bottom - innerHeight) < 1 &&
        el.contains(document.elementFromPoint(p.x + 2, p.y + 2)) &&
        el.contains(document.elementFromPoint(p.x + 2, p.bottom - 2)) &&
        number.top >= p.top && cart.bottom <= p.bottom &&
        Boolean(hit?.closest(".scanCart button:last-child")) &&
        b.left <= p.left + 1 && b.right >= p.right - 1 &&
        b.top <= p.top + 1 && b.bottom >= p.bottom - 1 &&
        Math.abs(b.width / b.height - v.videoWidth / v.videoHeight) < .005 &&
        (v.srcObject as MediaStream).getVideoTracks().some(t => t.readyState === "live");
    })).toBe(true);
  }
  await cover();
  // Model WebKit clipping fixed descendants to the scrolling pane's layer.
  // The fullscreen surface is outside that clipped pane, including its controls.
  await page.locator("main").evaluate(el => {
    el.style.transform = "translateZ(0)";
    el.style.overflow = "hidden";
  });
  await cover();
  for (const event of ["visibility", "focus", "visibility"]) {
    await page.evaluate(event => {
      const v = document.querySelector<HTMLVideoElement>(".scanner[data-full=true] video")!;
      v.dataset.testPrevious = "yes";
      // Simulate the old portrait rectangle and a still-live camera track.
      // The old native layer must be destroyed, not merely restyled.
      v.style.width = "100px"; v.style.height = "150px";
      if (event === "focus") window.dispatchEvent(new Event("blur"));
      else {
        Object.defineProperty(document, "hidden", { value: true, configurable: true });
        document.dispatchEvent(new Event("visibilitychange"));
      }
    }, event);
    await expect(video).not.toHaveAttribute("data-camera-ready", "");
    await page.evaluate(event => {
      if (event === "focus") window.dispatchEvent(new Event("focus"));
      else {
        Object.defineProperty(document, "hidden", { value: false, configurable: true });
        document.dispatchEvent(new Event("visibilitychange"));
      }
    }, event);
    await expect(camera.locator("video[data-test-previous]")).toHaveCount(0);
    await cover();
  }
  expect(await page.evaluate(() => {
    const streams = (window as unknown as { scannerTestStreams: MediaStream[] }).scannerTestStreams;
    return streams.map(s => s.getTracks().every(t => t.readyState === "ended"));
  })).toEqual([true, true, true, false]);
  await expect(button("カートを見る")).toBeVisible();
  await expect(button("同じ商品を再スキャン")).toHaveCount(0);
  // Verify the user-facing path works after returning from the camera.
  await button("カートを見る").click();
  await expect(camera).toHaveCount(0);
  await expect(page.getByRole("region", { name: "カート" })).toBeInViewport();
  expect(await page.evaluate(() => (window as unknown as { scannerTestStreams: MediaStream[] }).scannerTestStreams.every(s => !s.active))).toBe(true);
});

test("スキャンの商品番号を現在の店舗の最大桁に制限し過長入力と店舗変更を安全に扱う", async ({page,context},testInfo) => {
  await page.setViewportSize({width:320,height:667});
  await page.addInitScript(sampleQr => {
    Object.defineProperty(navigator,"standalone",{value:true,configurable:true});
    const notes:number[]=[];
    Object.assign(window,{digitLimitScanNotes:notes});
    const tone=OscillatorNode.prototype.start;
    OscillatorNode.prototype.start=function(this:OscillatorNode,when?:number){notes.push(this.frequency.value);tone.call(this,when);};
    navigator.mediaDevices.getUserMedia=async()=>{
      const canvas=document.createElement("canvas");
      canvas.width=480;canvas.height=360;
      const draw=canvas.getContext("2d")!;
      const img=new Image();img.src=sampleQr;await img.decode();
      const paint=()=>{draw.fillStyle="#dfd9cf";draw.fillRect(0,0,480,360);
        // Synthetic QR stays outside the guide, so the live decoder remains idle.
        draw.drawImage(img,208,250,64,64);};
      paint();
      const stream=canvas.captureStream(15);
      const timer=setInterval(()=>{if(!stream.active)clearInterval(timer);else paint();},60);
      return stream;
    };
  },await QR.toDataURL("P0000000000000999"));
  const btn=(name:string)=>page.getByRole("button",{name,exact:true});
  await page.goto("/");
  await btn("商品").click();
  // Only two live products, but their highest number is 999.
  await page.evaluate(()=>new Promise<void>((resolve,reject)=>{
    const open=indexedDB.open("neglegere-pos");
    open.onerror=()=>reject(open.error);
    open.onsuccess=()=>{
      const tx=open.result.transaction("products","readwrite");
      tx.oncomplete=()=>{open.result.close();resolve();};tx.onabort=()=>reject(tx.error);
      for(const productNumber of [100,999])tx.objectStore("products").add({
        id:"P"+String(productNumber).padStart(16,"0"),name:"本店商品"+productNumber,
        productNumber,price:100,stock:10,category:"",taxRate:0,createdAt:productNumber,updatedAt:productNumber,
      });
    };
  }));
  await page.reload();
  await btn("レジ").click();
  await btn("QR・バーコードをスキャン").click();
  const input=page.getByLabel("商品番号",{exact:true});
  const limit=page.locator("#scan-number-limit");
  const status=page.locator(".scanNumberStatus");
  const result=page.getByRole("dialog",{name:"スキャン結果"});
  const camera=page.locator(".scanner[data-full=true]");
  const tones=()=>page.evaluate(()=>(window as unknown as {digitLimitScanNotes:number[]}).digitLimitScanNotes);
  await expect(limit).toHaveText("最大3桁");
  await expect(input).toHaveAttribute("data-max-digits","3");
  if(process.env.POS_CAPTURE_MANUAL){
    await page.setViewportSize({width:375,height:667});
    await expect(camera.locator("video")).toHaveAttribute("data-camera-ready","");
    await page.screenshot({path:testInfo.outputPath("scan-number-current.png"),animations:"disabled"});
    await page.setViewportSize({width:320,height:667});
  }
  // On a compact display the permanent hint and actual number entry fit.
  expect(await input.evaluate(el=>{
    const box=el.getBoundingClientRect(), hint=document.querySelector("#scan-number-limit")!.getBoundingClientRect();
    return hint.right<=box.left && box.right<=innerWidth && box.width>=120;
  })).toBe(true);
  await input.fill("100");
  await input.press("0");
  await expect(input).toHaveValue("100");
  await expect(status).toContainText("最大3桁まで");
  await input.press("Enter");
  await page.waitForTimeout(400);
  await expect(result).toHaveCount(0);
  expect(await tones()).toEqual([]);
  await input.fill("");
  // A complete multi-character edit/paste must be rejected, not truncated
  // to 100. Also exercise Chromium's real clipboard insertion path.
  await context.grantPermissions(["clipboard-read","clipboard-write"],{origin:new URL(page.url()).origin});
  await page.evaluate(()=>navigator.clipboard.writeText("1000"));
  await input.press("Control+V");
  await expect(input).toHaveValue("");
  await expect(status).toContainText("最大3桁まで");
  await page.keyboard.insertText("１０００");
  await expect(input).toHaveValue("");
  await expect(status).toContainText("最大3桁まで");
  await expect(result).toHaveCount(0);
  await input.dispatchEvent("compositionstart");
  await input.fill("１０００");
  await input.press("Enter");
  await page.waitForTimeout(400);
  await expect(result).toHaveCount(0);
  await input.dispatchEvent("compositionend",{data:"１０００"});
  await expect(input).toHaveValue("");
  await expect(status).toContainText("最大3桁まで");
  expect(await tones()).toEqual([]);
  await input.fill("９９９");
  await expect(result).toContainText("本店商品999");
  await expect.poll(tones).toEqual([2800]);
  await btn("キャンセル").click();

  // A second tab uses the real product registration/deletion path, as another
  // local/shared-device refresh would update Dexie's product table. The already
  // open scanner must observe the changed indexed maximum without reopening.
  const other=await context.newPage();
  try{
    await other.goto("/");
    await other.getByRole("button",{name:"商品",exact:true}).click();
    await other.getByRole("button",{name:"商品を登録",exact:true}).click();
    await other.getByLabel("商品名",{exact:true}).fill("本店新商品1000");
    await other.getByLabel("価格（円）").fill("250");
    await other.getByRole("button",{name:"保存する",exact:true}).click();
    await expect(other.getByRole("button",{name:/本店新商品1000/})).toContainText("No.1000");
    await page.bringToFront();
    await expect(camera).toBeVisible();
    await expect(limit).toHaveText("最大4桁");
    await input.fill("1000");
    await expect(result).toContainText("本店新商品1000");
    await btn("キャンセル").click();
    await other.bringToFront();
    await other.getByRole("button",{name:/本店新商品1000/}).click();
    await other.getByRole("button",{name:"削除",exact:true}).click();
    await other.getByRole("dialog",{name:"確認"}).getByRole("button",{name:"続ける",exact:true}).click();
    await expect(other.getByRole("button",{name:/本店新商品1000/})).toHaveCount(0);
    await page.bringToFront();
    await expect(limit).toHaveText("最大3桁");
    // The deleted number is not reused; another registration produces 1001.
    // Leave this store at 4 digits before switching to the empty store.
    await other.bringToFront();
    await other.getByRole("button",{name:"商品を登録",exact:true}).click();
    await other.getByLabel("商品名",{exact:true}).fill("本店新商品1001");
    await other.getByLabel("価格（円）").fill("250");
    await other.getByRole("button",{name:"保存する",exact:true}).click();
    await expect(other.getByRole("button",{name:/本店新商品1001/})).toContainText("No.1001");
    await page.bringToFront();
    await expect(limit).toHaveText("最大4桁");
  }finally{await other.close();}
  await camera.getByRole("button",{name:"戻る",exact:true}).click();
  // Store selection reloads its own local database: no previous catalogue or
  // max-number value may be inherited by a new store.
  await createLocalShopThroughSettings(page,"桁数別店舗");
  await page.getByRole("dialog",{name:"はじめてガイド"}).getByRole("button",{name:"スキップ",exact:true}).click({timeout:20000});
  await expect(page.locator(".shop-select span")).toHaveText("桁数別店舗");
  await btn("レジ").click();
  await btn("QR・バーコードをスキャン").click();
  await expect(limit).toHaveText("最大3桁");
  await input.fill("999");
  await expect(status).toHaveText("一致する商品番号がありません");
  await expect(result).toHaveCount(0);
  await camera.getByRole("button",{name:"戻る",exact:true}).click();
  await page.locator(".shop-select").click();
  await Promise.all([page.waitForNavigation(), btn("店舗1").click()]);
  await btn("レジ").click();
  await btn("QR・バーコードをスキャン").click();
  await expect(limit).toHaveText("最大4桁");
  await input.fill("1001");
  await expect(result).toContainText("本店新商品1001");
});

test("任意の原価・メモを編集し、原価率と粗利が入力中に更新される", async ({ page }) => {
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await page.goto("/");
  await button("商品").click();
  await button("商品を登録").click();
  await page.getByLabel("商品名").fill("原価確認商品");
  await page.getByLabel("価格（円）").fill("150");
  const cost = page.locator('input[name="cost"]');
  const memo = page.locator('textarea[name="memo"]');
  await expect(page.getByText("原価の割合・利益の目安：未設定")).toBeVisible();
  await cost.fill("90");
  await expect(page.locator(".product-margin-summary")).toContainText("60％");
  await expect(page.locator(".product-margin-summary")).toContainText("60円");
  await expect(page.locator(".product-margin-summary")).toContainText("40％");
  await page.getByLabel("価格（円）").fill("0");
  await expect(page.locator(".product-margin-summary")).toContainText("-90円");
  await expect(page.locator(".product-margin-summary")).not.toContainText("NaN");
  await page.getByLabel("価格（円）").fill("150");
  await cost.fill("0");
  const notes = "😀".repeat(298) + "\n茶";
  await memo.fill(notes + "a");
  await expect(memo).toHaveJSProperty("validationMessage", "メモは300文字以内にしてください");
  await memo.fill(notes);
  await expect(memo).toHaveJSProperty("validationMessage", "");
  await button("保存する").click();
  await page.getByRole("button", { name: /原価確認商品/ }).click();
  await expect(cost).toHaveValue("0");
  await expect(memo).toHaveValue(notes);
  await cost.fill("");
  await button("保存する").click();
  await page.getByRole("button", { name: /原価確認商品/ }).click();
  await expect(cost).toHaveValue("");
  await expect(page.getByText("原価の割合・利益の目安：未設定")).toBeVisible();
});

test("商品ごとの円・率値引きと会計全体率割引を併用して履歴と税率別明細を保存", async({page})=>{
  await page.goto("/");
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  await button("商品").click();
  for(const [name,price,rate] of [["値引き商品A","150","10"],["値引き商品B","199","8"]]){
    await button("商品を登録").click();
    await page.getByLabel("商品名",{exact:true}).fill(name);
    await page.getByLabel("価格（円）").fill(price);
    await page.getByLabel("税込価格の税率").selectOption(rate);
    await page.getByLabel("在庫数").fill("3");
    await button("保存する").click();
    await expect(page.getByText(name,{exact:true})).toBeVisible();
  }
  await button("レジ").click();
  for(const name of ["値引き商品A","値引き商品B"]){
    await button("商品一覧から追加").click();
    await selectRegisterPickerProduct(page,name);
  }
  await page.locator(".cart .line").filter({hasText:"値引き商品A"}).getByRole("button",{name:"増やす"}).click();
  await button("値引き商品Aの商品値引き").click();
  const dialog=page.getByRole("dialog",{name:"商品値引き"});
  await dialog.getByLabel("値引き金額（円）").fill("25");
  await dialog.getByRole("button",{name:"値引きを反映"}).click();
  await expect(dialog).toBeHidden();
  await button("値引き商品Bの商品値引き").click();
  await dialog.getByLabel("値引き方法").selectOption("percent");
  await dialog.getByLabel("割引率（%）",{exact:true}).fill("10");
  await dialog.getByRole("button",{name:"値引きを反映"}).click();
  await expect(dialog).toBeHidden();
  await page.getByRole("group",{name:"会計全体の値引き方法"}).getByRole("radio",{name:"割引率（%）"}).click();
  await page.getByLabel("割引（％）").fill("15");
  await expect(page.getByLabel("合計金額（円）")).toHaveValue("387");
  await page.reload();
  await button("レジ").click();
  await expect(page.getByLabel("合計金額（円）")).toHaveValue("387");
  await button("会計へ進む").click();
  await expect(page.locator(".payment-amount-summary")).toContainText("¥387");
  await button("領収書（見本・発行）").click();
  await button("今までの手書き用の見本を見る").click();
  const receipt=page.getByRole("dialog",{name:"領収書の見本"});
  await expect(receipt).toContainText("¥387－");
  await expect(receipt).toContainText("10％対象（税込）");
  await expect(receipt).toContainText("8％対象（税込）");
  await receipt.getByRole("button",{name:"閉じる"}).click();
  await expect(receipt).toBeHidden();
  await page.getByLabel("お預かり（円）").fill("500");
  await button("会計を完了").click();
  await expect(page.getByText(/会計完了/)).toBeVisible();
  await button("売上").click();
  await expect(page.getByText(/¥387/).first()).toBeVisible();
});

test("設定は5グループのコンパクトな一覧から個別画面へ進み、戻ると現在値を表示する", async ({page}) => {
  await page.setViewportSize({width:320,height:680});
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.goto("/");
  const b=(name:string)=>page.getByRole("button",{name,exact:true});
  await b("設定").click();
  const menu=page.locator(".settings-groups");
  await expect(menu.locator(".settings-group")).toHaveCount(5);
  await expect(menu.locator("input, select")).toHaveCount(0);
  for (const row of await menu.locator(".setting-row").all()) {
    const bounds=await row.boundingBox();
    expect(bounds&&bounds.height>=44&&bounds.x>=0&&bounds.x+bounds.width<=320).toBeTruthy();
  }
  const sections=[
    ["アカウント管理","アカウント管理"],
    ["店舗に参加する","店舗に参加する"],
    ["決済方法","決済方法の設定"],
    ["画面テーマ","画面テーマ"],
    ["スキャン音","スキャン音"],
    ["バックアップ","バックアップ"],
    ["お問い合わせ・運営","お問い合わせ・運営"],
  ];
  for(const [row,title] of sections){
    await b(row).click();
    await expect(page.getByRole("heading",{name:title,exact:true})).toBeVisible();
    await expect(menu).toBeHidden();
    await b("戻る").click();
    await expect(menu).toBeVisible();
  }
  await b("画面テーマ").click();
  await page.getByRole("radiogroup",{name:"画面テーマ"}).getByText("ダーク",{exact:true}).click();
  await b("戻る").click();
  await expect(b("画面テーマ")).toContainText("ダーク");
  await b("スキャン音").click();
  await b("設定").click();
  await expect(menu).toBeVisible();
  await expect(b("画面テーマ")).toContainText("ダーク");
});

test("モバイルの会計・商品コードのコンパクト画面で従来操作を保つ", async ({page, context}, testInfo) => {
  const button = (name: string) => page.getByRole("button", {name, exact:true});
  await page.setViewportSize({width:375,height:667});
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "standalone", {value:true, configurable:true});
    navigator.mediaDevices.getUserMedia = async () => {
      const canvas = document.createElement("canvas");
      canvas.width = 480; canvas.height = 360;
      canvas.getContext("2d")!.fillRect(0,0,480,360);
      return canvas.captureStream(15);
    };
  });
  await page.route("https://opendata.neglegere.com/v1/**", route => route.fulfill({status:404,headers:{"Access-Control-Allow-Origin":"*"}}));
  const barcode = async (value: string, format: "EAN8" | "EAN13") => {
    const {image} = await writeBarcode(value,{format,scale:5,addQuietZones:true});
    if (!image) throw Error("barcode fixture");
    return Buffer.from(await image.arrayBuffer());
  };
  const shot = async (name: string) => {
    if (!process.env.POS_CAPTURE_MANUAL) return;
    await page.evaluate(() => {
      (document.activeElement as HTMLElement | null)?.blur();
      document.querySelector("main")?.scrollTo(0,0);
    });
    await expect(page.locator(".notification-toast")).toHaveCount(0);
    await page.screenshot({path:testInfo.outputPath(name), animations:"disabled"});
  };
  await page.goto("/");
  await button("商品").click();
  await button("商品を登録").click();
  const code = page.getByRole("group",{name:"商品コード"});
  const price=page.getByLabel("価格（円）"), tax=page.getByLabel("税込価格の税率"), stock=page.getByLabel("在庫数");
  const name = page.getByLabel("商品名", {exact:true});
  await expect(page.locator(".product-code-number")).toContainText("保存時に自動付与");
  await name.fill("ウェットティッシュ");
  await price.fill("500");
  await tax.selectOption("10");
  await stock.fill("10");
  await page.getByLabel("原価（仕入れ・材料費／円）").fill("200");
  await page.getByLabel("メモ").fill("在庫管理用");
  await page.setViewportSize({width:390,height:844});
  await shot("compact-new-product.png");
  await page.setViewportSize({width:375,height:667});
  await code.getByRole("button",{name:/商品バーコードをスキャン/}).click();
  await page.locator(".scanner[data-full=true] input[type=file]").setInputFiles({name:"barcode.png",mimeType:"image/png",buffer:await barcode("2910082603601","EAN13")});
  await expect(code).toContainText("2910082603601");
  await button("保存する").click();
  await page.getByRole("button",{name:/ウェットティッシュ/}).click();
  await expect(page.locator(".product-code-number")).toContainText("No.001");
  await expect(code).toContainText("登録済みバーコード");
  await expect(code).toContainText("2910082603601");
  await expect(code.getByRole("button",{name:"再スキャン",exact:true})).toBeVisible();
  for (const width of [375,320]) {
    await page.setViewportSize({width,height:667});
    const [a,b,c,d,e] = await Promise.all([code.boundingBox(),tax.boundingBox(),stock.boundingBox(),button("再スキャン").boundingBox(),button("商品コードを外す").boundingBox()]);
    expect(a && b && c && d && e).toBeTruthy();
    expect(a!.x).toBeGreaterThanOrEqual(0);
    expect(a!.x+a!.width).toBeLessThanOrEqual(width);
    expect(d!.width).toBeGreaterThanOrEqual(44);
    expect(d!.height).toBeGreaterThanOrEqual(44);
    expect(e!.height).toBeGreaterThanOrEqual(44);
    if (width===375) {
      expect(b!.x+b!.width).toBeLessThan(c!.x);
      expect(Math.abs(b!.y-c!.y)).toBeLessThan(1);
    } else expect(b!.y+b!.height).toBeLessThan(c!.y);
    expect(await code.evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
  }
  await page.setViewportSize({width:375,height:667});
  await shot("compact-product-code.png");
  await button("再スキャン").click();
  await page.locator(".scanner[data-full=true] input[type=file]").setInputFiles({name:"jan.png",mimeType:"image/png",buffer:await barcode("45123450","EAN8")});
  await expect(code).toContainText("45123450");
  await button("保存する").click();
  await page.getByRole("button",{name:/ウェットティッシュ/}).click();
  await expect(code).toContainText("45123450");
  await button("商品コードを外す").click();
  await expect(code.getByRole("button",{name:/商品バーコードをスキャン/})).toBeVisible();
  await expect(page.locator(".product-code-number")).toContainText("No.001");
  await expect(price).toHaveValue("500");
  await expect(tax).toHaveValue("10");
  await expect(stock).toHaveValue("10");
  await expect(page.getByLabel("原価（仕入れ・材料費／円）")).toHaveValue("200");
  await expect(page.getByLabel("メモ")).toHaveValue("在庫管理用");
  await button("保存する").click();
  await page.getByRole("button",{name:/ウェットティッシュ/}).click();
  await expect(code.getByRole("button",{name:/商品バーコードをスキャン/})).toBeVisible();
  await expect(code).not.toContainText("45123450");
  await button("戻る").click();
  await button("設定").click();
  await button("決済方法").click();
  await page.getByLabel("QRコード画像").setInputFiles({name:"example.png",mimeType:"image/png",buffer:await QR.toBuffer("example only")});
  await button("決済方法を保存").click();
  await button("レジ").click();
  await button("商品一覧から追加").click();
  await selectRegisterPickerProduct(page,"ウェットティッシュ");
  await button("会計へ進む").click();
  const payment=page.locator(".payment-screen");
  await expect(payment).toContainText("¥500");
  const cash=payment.locator(".payment-cash-card"), received=page.getByLabel("お預かり（円）");
  await expect(button("会計を完了")).toBeDisabled();
  await button("丁度").click();
  await expect(received).toHaveValue("500");
  await expect(payment.locator(".payment-change-row")).toContainText("¥0");
  for (const [width,height] of [[375,667],[320,568],[390,844],[412,915],[667,375],[768,1024]]) {
    await page.setViewportSize({width,height});
    await page.locator("main").evaluate(el=>el.scrollTo(0,0));
    await expect.poll(()=>payment.evaluate(el=>{
      const rows=Array.from(el.querySelectorAll(".payment-amount-summary,.payment-method-row,.payment-customer-flip,.payment-cash-card,.payment-options"));
      const box=el.getBoundingClientRect(), rects=rows.map(row=>row.getBoundingClientRect());
      return rects.every((r,i)=>r.left>=box.left-1 && r.right<=box.right+1 && (!i||r.top>=rects[i-1].bottom+10))&&el.scrollWidth<=el.clientWidth+1;
    })).toBe(true);
    await expect.poll(()=>cash.evaluate(el=>{
      const buttons=Array.from(el.querySelectorAll(".cash-tender-buttons button"),b=>b.getBoundingClientRect());
      const input=el.querySelector("input")!.getBoundingClientRect(), label=el.querySelector("label span")!.getBoundingClientRect();
      return buttons.length===4&&buttons.every((r,i)=>r.width>=44&&r.height>=44&&buttons.slice(0,i).every(prev=>Math.abs(prev.top-r.top)>1?r.top>=prev.bottom+6:r.left>=prev.right+6))&&input.left>=label.right+6;
    })).toBe(true);
    for (const row of await payment.locator(".payment-option-row,.payment-customer-flip,.payment-complete").all())
      expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    // The CTA is fixed on narrow/landscape screens and must not occlude
    // the information rows once scrolled into view.
    if(width<=660||height<=480){
      const hit=(locator:Locator)=>locator.evaluate(el=>{
        const rect=el.getBoundingClientRect();
        const target=document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2);
        return !!target&&el.contains(target);
      });
      await expect.poll(()=>hit(button("会計を完了"))).toBe(true);
      await payment.locator(".payment-option-row").last().scrollIntoViewIfNeeded();
      await page.locator("main").evaluate(el=>el.scrollTo(0,el.scrollHeight));
      await expect.poll(()=>hit(payment.locator(".payment-option-row").last())).toBe(true);
      await expect.poll(()=>hit(button("会計を完了"))).toBe(true);
    }
  }
  await page.setViewportSize({width:390,height:844});
  await shot("payment-current-light-390.png");
  await page.setViewportSize({width:375,height:667});
  await shot("compact-payment.png");
  await page.emulateMedia({colorScheme:"dark"});
  await expect(payment).toBeVisible();
  await shot("payment-current-dark-375.png");
  await page.emulateMedia({colorScheme:"light"});
  await button("¥1,000").click();
  await expect(received).toHaveValue("1000");
  await expect(cash).toContainText("¥500");
  await payment.getByRole("button",{name:/会計メモ・値引き理由/}).click();
  const memo=page.getByRole("dialog",{name:"会計メモ・値引き理由"});
  await memo.getByLabel("会計メモ", {exact:true}).fill("サンプル");
  await button("メモを反映").click();
  await expect(payment.locator(".payment-option-row").first()).toContainText("入力済み");
  await button("領収書（見本・発行）").click();
  await expect(page.getByRole("dialog",{name:"領収書"})).toBeVisible();
  await page.getByRole("dialog",{name:"領収書"}).getByRole("button",{name:"閉じる"}).click();
  await page.getByLabel("支払い方法").selectOption("PayPay");
  await expect(cash).toHaveCount(0);
  await expect(payment).toContainText("実際の入金は決済サービスで確認してから会計を完了してください");
  await expect(page.getByAltText("PayPayの決済QRコード")).toBeHidden();
  await button("お客さま向けに反転").click();
  const customer=page.getByRole("dialog",{name:"お客さま向け会計表示"});
  await expect(customer).toContainText("¥500");
  await expect(customer.getByAltText("PayPayの決済QRコード")).toBeVisible();
  await customer.getByRole("button",{name:"戻る"}).click();
  await page.getByLabel("支払い方法").selectOption("現金");
  await expect(received).toHaveValue("1000");
  await context.setOffline(true);
  await button("会計を完了").click();
  await expect(page.getByText(/会計完了/)).toBeVisible();
});


test("登録済みの決済QRだけ選択可能・別端末の変更時に会計を自動で切り替えない",async({page,context})=>{
  test.setTimeout(90000);
  const button=(p:Page,name:string)=>p.getByRole("button",{name,exact:true});
  const methods=(p:Page)=>p.getByLabel("支払い方法");
  const labels=()=>methods(page).locator("option:not([disabled])").allTextContents();
  await page.goto("/");
  await button(page,"商品").click();
  await button(page,"商品を登録").click();
  await page.getByLabel("商品名").fill("決済QR試験");
  await page.getByLabel("価格（円）").fill("500");
  await button(page,"保存する").click();
  await button(page,"レジ").click();
  await button(page,"商品一覧から追加").click();
  await selectRegisterPickerProduct(page,"決済QR試験");
  await button(page,"会計へ進む").click();
  await expect(methods(page)).toBeVisible();
  await expect.poll(labels).toEqual(["現金","クレジットカード","その他"]);
  const settings=async(p:Page)=>{await button(p,"設定").click();await button(p,"決済方法").click();};
  await settings(page);
  const qr=await QR.toBuffer("TEST ONLY QR PAYMENT");
  const upload=async(p:Page,method:string,label:string)=>{
    await p.getByRole("combobox",{name:"決済方法",exact:true}).selectOption(method);
    await p.getByLabel("表示名").fill(label);
    await p.getByLabel("QRコード画像").setInputFiles({name:"test-only.png",mimeType:"image/png",buffer:qr});
    await button(p,"決済方法を保存").click();
    await expect(p.getByText("決済方法を保存しました")).toBeVisible();
  };
  await upload(page,"PayPay","架空決済A");
  await button(page,"レジ").click();await button(page,"会計へ進む").click();
  await expect.poll(labels).toEqual(["現金","架空決済A","クレジットカード","その他"]);
  await settings(page);
  await upload(page,"楽天ペイ","架空決済B");
  await button(page,"レジ").click();await button(page,"会計へ進む").click();
  await expect.poll(labels).toEqual(["現金","架空決済A","架空決済B","クレジットカード","その他"]);
  await methods(page).selectOption("PayPay");
  await button(page,"お客さま向けに反転").click();
  const customer=page.getByRole("dialog",{name:"お客さま向け会計表示"});
  await expect(customer.getByAltText("架空決済Aの決済QRコード")).toBeVisible();
  const other=await context.newPage();await other.goto("/");
  await settings(other);
  await other.getByRole("combobox",{name:"決済方法",exact:true}).selectOption("PayPay");
  await other.getByLabel("表示名").fill("変更後決済A");
  await button(other,"決済方法を保存").click();
  await expect(other.getByText("決済方法を保存しました")).toBeVisible();
  // Dexie's same-origin mutation notification updates the selected store.
  await page.bringToFront();
  await expect(customer).toBeHidden();
  await expect(methods(page)).toHaveValue("");
  await expect(button(page,"会計を完了")).toBeDisabled();
  await expect(page.getByText("決済QRの設定が変わりました。お支払い方法を選び直してください。")).toBeVisible();
  await methods(page).selectOption("PayPay");
  await expect(button(page,"会計を完了")).toBeEnabled();
  await other.bringToFront();
  await button(other,"画像を外す").click();await button(other,"決済方法を保存").click();
  await page.bringToFront();
  await expect.poll(labels).toEqual(["現金","架空決済B","クレジットカード","その他"]);
  await expect(methods(page)).toHaveValue("");
  await expect(button(page,"会計を完了")).toBeDisabled();
  await other.close();
  await methods(page).selectOption("楽天ペイ");
  await context.setOffline(true);
  await button(page,"会計を完了").click();
  await expect(page.getByRole("status").filter({hasText:"会計完了"})).toBeVisible();
  expect(await page.evaluate(()=>new Promise<string[]>((resolve,reject)=>{
    const open=indexedDB.open("neglegere-pos");open.onerror=()=>reject(open.error);
    open.onsuccess=()=>{const req=open.result.transaction("sales","readonly").objectStore("sales").getAll();req.onsuccess=()=>{open.result.close();resolve(req.result.map(row=>row.method))};req.onerror=()=>reject(req.error);};
  }))).toEqual(["架空決済B"]);
});
