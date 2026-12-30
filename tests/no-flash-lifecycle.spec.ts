import { test, expect } from "@playwright/test";

test.use({ serviceWorkers: "block", viewport: { width: 375, height: 667 } });
test.beforeEach(async ({ page }) => {
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.hostname === "localhost" || url.hostname === "127.0.0.1") return route.continue();
    return route.abort();
  });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.addInitScript(() => {
    localStorage.setItem("pos.theme", "light");
    Object.defineProperty(navigator, "standalone", { configurable: true, value: true });
  });
});

test("操作後の復帰・OSテーマ変更でも全フレームの背景と操作色が一致", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "商品", exact: true }).click();
  await expect(page.getByRole("button", { name: "商品を登録", exact: true })).toBeVisible();
  const frames = await page.evaluate(async () => {
    await new Promise<void>(resolve => setTimeout(resolve, 200));
    const frames = [];
    const sample = () => {
      const root = document.documentElement;
      const shop = document.querySelector(".shop-select")!;
      const nav = document.querySelector('nav button[aria-current="false"]')!;
      return { theme: root.dataset.theme, canvas: getComputedStyle(root).backgroundColor,
        shop: getComputedStyle(shop).backgroundColor, ink: getComputedStyle(shop).color,
        nav: getComputedStyle(nav).color,
        chrome: [...document.querySelectorAll('meta[name="theme-color"]')].map(meta => meta.getAttribute("content")) };
    };
    for (const [theme, event] of [["dark", "pageshow"], ["light", "visibilitychange"], ["system", "storage"]]) {
      localStorage.setItem("pos.theme", theme);
      if (event === "visibilitychange") document.dispatchEvent(new Event(event));
      else if (event === "storage") window.dispatchEvent(new StorageEvent(event, { key: "pos.theme" }));
      else window.dispatchEvent(new Event(event));
      frames.push(sample());
      for (let i = 0; i < 12; i++) {
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        frames.push(sample());
      }
    }
    return frames;
  });
  expect(frames).toHaveLength(39);
  for (const frame of frames) {
    const dark = frame.theme === "dark";
    expect(frame.canvas).toBe(dark ? "rgb(33, 28, 24)" : "rgb(250, 248, 243)");
    expect(frame.shop).toBe(dark ? "rgb(46, 37, 30)" : "rgb(255, 255, 255)");
    expect(frame.ink).toBe(dark ? "rgb(248, 241, 230)" : "rgb(75, 46, 30)");
    expect(frame.nav).toBe(frame.ink);
    expect(frame.chrome).not.toHaveLength(0);
    expect(new Set(frame.chrome)).toEqual(new Set([dark ? "#211c18" : "#faf8f3"]));
  }
  // The saved preference is now system: changing the actual media query
  // must resolve to the same palette, without an intermediate control tint.
  await page.evaluate(() => {
    const records: string[][] = [];
    Object.assign(window, { themeMediaFrames: records });
    matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
      function sample() {
        records.push([getComputedStyle(document.documentElement).backgroundColor,
          getComputedStyle(document.querySelector(".shop-select")!).backgroundColor,
          getComputedStyle(document.querySelector('nav button[aria-current="false"]')!).color]);
        if (records.length < 12) requestAnimationFrame(sample);
      }
      requestAnimationFrame(sample);
    }, { once: true });
  });
  await page.emulateMedia({ colorScheme: "light" });
  await expect.poll(() => page.evaluate(() => (window as unknown as { themeMediaFrames: string[][] }).themeMediaFrames.length)).toBe(12);
  expect(await page.evaluate(() => (window as unknown as { themeMediaFrames: string[][] }).themeMediaFrames)).toEqual(
    Array.from({ length: 12 }, () => ["rgb(250, 248, 243)", "rgb(255, 255, 255)", "rgb(75, 46, 30)"]),
  );
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  const meta = page.locator('meta[name="theme-color"]').first();
  await meta.evaluate(element => element.setAttribute("content", "#ffffff"));
  await expect(meta).toHaveAttribute("content", "#211c18");
  // Theme-frame assertions above run with ordinary motion. Keep this
  // subscription check independent of the separate navigation animations.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.getByRole("button", { name: "設定", exact: true }).click();
  await expect(page.getByRole("main", { name: "設定" })).toBeVisible();
  await page.getByRole("button", { name: /画面テーマ/ }).click();
  await expect(page.locator('input[type=radio][value=system]')).toBeChecked();
  await page.evaluate(() => {
    localStorage.setItem("pos.theme", "light");
    window.dispatchEvent(new Event("pageshow"));
  });
  await expect(page.locator('input[type=radio][value=light]')).toBeChecked();
});

test("LPは保存テーマがダークでも初期HTMLからライトを維持", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("pos.theme", "dark"));
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/_next/static/chunks/*.js", async route => { await hold; await route.continue(); });
  try {
    await page.goto("/lp", { waitUntil: "commit" });
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await expect(page.locator("html")).toHaveCSS("background-color", "rgb(250, 248, 243)");
    await expect(page.locator("html")).toHaveCSS("color-scheme", "light");
  } finally { release(); }
});
