import { chromium, expect } from "@playwright/test";
import assert from "node:assert/strict";

const origin = "http://127.0.0.1:3188";
async function pwa(t, width, ios) {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({
    viewport: { width, height: ios ? 667 : 568 },
    isMobile: true,
    hasTouch: true,
    serviceWorkers: "block",
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  t.after(() => assert.deepEqual(errors, []));
  // Headless Chromium doesn't implement standalone display-mode emulation.
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (!url.pathname.endsWith(".css")) return route.continue();
    const response = await route.fetch();
    const body = (await response.text()).replace(
      /@media\s*\(display-mode:\s*standalone\)/g,
      "@media screen",
    );
    return route.fulfill({ response, body });
  });
  await page.addInitScript((ios) => {
    if (ios) Object.defineProperty(navigator, "standalone", { value: true });
    const match = window.matchMedia.bind(window);
    window.matchMedia = (q) =>
      match(q.replace(/\(display-mode:\s*standalone\)/g, "screen"));
    Object.defineProperty(navigator, "onLine", { value: false });
  }, ios);
  await page.addLocatorHandler(
    page.getByRole("dialog", { name: "本日の営業開始" }),
    (dialog) => dialog.getByText("今回は使わない").click(),
  );
  await page.goto(origin);
  const button = (name) => page.getByRole("button", { name, exact: true });
  await expect(button("商品一覧から追加")).toBeEnabled();
  const guide = page.getByRole("dialog", { name: "はじめてガイド" });
  await expect(guide).toHaveCount(0);
  return { page, button, guide };
}

async function journey({ page, button, guide }) {
  const results = [];
  async function screen(tab) {
    const main = page.locator("body > main");
    await expect(main).toHaveAttribute("aria-label", tab);
    await expect(page.locator("body > header")).toBeHidden();
    const layout = await main.evaluate((el) => [
      el.clientWidth,
      el.offsetTop + parseFloat(getComputedStyle(el).paddingTop),
      document.documentElement.scrollWidth,
    ]);
    results.push([tab, ...layout]);
  }
  await screen("レジ");
  await button("設定").click();
  await button("はじめてガイド").click();
  for (let i = 1; i <= 5; i++) {
    await expect(guide.getByText(i + " / 5", { exact: true })).toBeVisible();
    results.push(await guide.innerText());
    await guide
      .getByRole("button", { name: i === 5 ? "はじめる" : "次へ" })
      .click();
  }
  await button("バックアップ").click();
  await expect(button("全データを保存")).toBeVisible();
  await page.waitForTimeout(400);
  const client = await page.context().newCDPSession(page);
  for (const [type, x] of [
    ["touchStart", 50],
    ["touchMove", 80],
    ["touchMove", 240],
    ["touchEnd", null],
  ]) {
    await client.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: x ? [{ x, y: 200 }] : [],
    });
  }
  await expect(button("バックアップ")).toBeVisible();
  await screen("設定");
  await button("商品").click();
  await button("商品を登録").click();
  await page.getByLabel("商品名").fill("合成商品");
  await page.getByLabel("価格（円）").fill("350");
  await button("保存する").click();
  await expect(page.getByText("在庫 1")).toBeVisible();
  await screen("商品");
  await button("バーコード").click();
  await screen("バーコード");
  await page.reload();
  await button("レジ").click();
  await button("商品一覧から追加").click();
  await page.getByText("合成商品", { exact: true }).click();
  await button("会計へ進む").click();
  await button("丁度").click();
  await expect(page.locator("main")).toContainText("350");
  await button("会計を完了").click();
  await expect(page.getByText(/会計完了/)).toBeVisible();
  await button("商品").click();
  await expect(page.getByText("在庫なし", { exact: true })).toBeVisible();
  await button("売上").click();
  await expect(page.locator("main")).toContainText("350");
  await screen("売上");
  await page.reload();
  await button("売上").click();
  await expect(page.locator("main")).toContainText("350");
  return results;
}
export async function comparePwa(t, platform, device) {
  const ios = platform === "ios",
    width = ios ? 375 : 320;
  const expected = await journey(await pwa(t, width, ios));
  assert.deepEqual(
    await journey(await device(t, width, false, platform)),
    expected,
  );
}
