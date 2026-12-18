import { test, expect } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import { readFile } from "node:fs/promises";
test("モバイルで登録、印刷、オフライン会計、取消", async ({
  page,
  context,
}) => {
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  page.on("pageerror", (e) => console.log(e.message));
  await page.goto("/");
  await expect(button("オフライン対応")).toBeVisible();
  await page.screenshot({ path: "/tmp/pos.png" });
  await context.setOffline(true);
  await page.reload();
  await button("商品").click();
  await button("商品を登録").click();
  await page.getByLabel("商品名").fill("いちご");
  await page.getByLabel("価格（円）").fill("350");
  await button("保存する").click();
  await expect(page.getByText("在庫 1")).toBeVisible();
  await button("印刷").click();
  await page
    .getByLabel(/いちご/)
    .first()
    .check();
  await page.getByText(/プレビューを作成/).click();
  const file = page.waitForEvent("download");
  await button("PDFを保存").click();
  const doc = await PDFDocument.load(await readFile(await (await file).path()));
  expect(doc.getPageCount()).toBe(1);
  await button("レジ").click();
  await button("商品一覧から追加").click();
  await page.getByText("いちご", { exact: true }).click();
  await page.setViewportSize({ width: 360, height: 740 });
  const discount = page.getByLabel("値引き（円）");
  await expect(discount).toBeInViewport({ ratio: 1 });
  await discount.fill("50");
  await expect(page.getByText("¥300", { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await button("会計へ進む").click();
  await page.getByLabel("お預かり").fill("500");
  await expect(page.getByText("¥200")).toBeVisible();
  await button("会計を完了").click();
  await expect(page.getByText(/会計完了/)).toBeVisible();
  await button("商品").click();
  await expect(page.getByText("在庫 0")).toBeVisible();
  await button("売上").click();
  await page.locator("summary").click();
  page.on("dialog", (d) => d.accept());
  await button("会計取消").click();
  await button("商品").click();
  await expect(page.getByText("在庫 1")).toBeVisible();
  expect(await page.evaluate(() => document.body.scrollWidth)).toBe(390);
});
test("offline WASM decodes QR on worker", async ({ page, context }) => {
  await page.goto("/");
  await expect(page.getByText("オフライン対応")).toBeVisible();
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
test("camera stream suppresses repeated frames and resumes after payment", async ({
  page,
}) => {
  await page.goto("/");
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button("商品").click();
  await button("商品を登録").click();
  await page.getByLabel("商品名").fill("紅茶");
  await page.getByLabel("価格（円）").fill("100");
  await page.getByLabel("在庫数").fill("5");
  await page.getByAltText("商品QR").evaluate(async (el) => {
    const img = el as HTMLImageElement;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = 480;
    c.height = 360;
    const ctx = c.getContext("2d")!;
    let calls = 0;
    navigator.mediaDevices.getUserMedia = async () => {
      if (++calls > 1) throw Error("unexpected restart");
      setInterval(() => {
        ctx.fillStyle = "white";
        ctx.fillRect(0, 0, 480, 360);
        if (!document.body.dataset.blank) ctx.drawImage(img, 140, 80, 200, 200);
      }, 60);
      return c.captureStream(15);
    };
  });
  await button("保存する").click();
  await expect(page.getByText("在庫 5")).toBeVisible();
  await button("レジ").click();
  await button("カメラを起動").click();
  await expect(page.getByText(/解析/)).toBeVisible();
  await button("全画面").click();
  const panel = page.locator(".scanner[data-full=true]");
  await expect(panel).toBeVisible();
  await expect(panel.getByText("¥100")).toBeVisible();
  await page.waitForTimeout(1100);
  await button("通常表示").click();
  await expect(panel).toHaveCount(0);
  await page.evaluate(() =>
    Object.defineProperty(HTMLElement.prototype, "requestFullscreen", {
      value: undefined,
    }),
  );
  await button("全画面").click();
  await expect(panel).toHaveCSS("height", "844px");
  await button("カートを見る").click();
  await expect(page.getByText("1 点", { exact: true })).toBeVisible();
  await page.evaluate(() => (document.body.dataset.blank = "yes"));
  await page.waitForTimeout(900);
  await button("会計へ進む").click();
  await button("丁度").click();
  await button("会計を完了").click();
  await expect(page.getByText("カートは空です")).toBeVisible();
  await page.evaluate(() => delete document.body.dataset.blank);
  await expect(page.getByText("1 点", { exact: true })).toBeVisible();
  await button("全画面").click();
  await button("停止").click();
  await expect(button("カメラを起動")).toBeVisible();
});
