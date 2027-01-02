import { test, expect } from "@playwright/test";

type Press = { pointer: string; pressed: boolean; filter: string; scale: string; background: string };
const product = {
  id: "P0000000000000001", name: "押下色テスト商品", price: 100,
  stock: 4, category: "", taxRate: 0, createdAt: 1, updatedAt: 1,
};

for (const shared of [false, true]) {
  test(`商品一覧の押下は黒いフィルターなし、サイズ・操作を保持（${shared ? "共有" : "端末内"}）`, async ({ page, context, browserName }, testInfo) => {
    await page.setViewportSize({ width: 320, height: 720 });
    await page.emulateMedia({ colorScheme: shared ? "dark" : "light" });
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "standalone", { configurable: true, value: true });
      // Read the real native touch pointerdown after the app's window capture
      // listener has applied data-pressed. Complete only its finite CSS
      // transitions to inspect the final press effect, not an intermediate frame.
      document.addEventListener("pointerdown", event => {
        const target = (event.target as Element).closest<HTMLElement>(".product-swipe-content");
        if (!target || event.pointerType !== "touch") return;
        void getComputedStyle(target).filter;
        for (const animation of target.getAnimations()) {
          try { animation.finish(); } catch { /* Safari may already finish */ }
        }
        const style = getComputedStyle(target);
        (window as unknown as { rowPress: Press }).rowPress = {
          pointer: event.pointerType, pressed: target.hasAttribute("data-pressed"),
          filter: style.filter, scale: style.scale, background: style.backgroundColor,
        };
      }, true);
    });
    if (shared) {
      const store = { id: crypto.randomUUID(), name: "押下テスト共有店", role: "owner" };
      await page.addInitScript(id => {
        localStorage.setItem("pos.remote", id);
        localStorage.setItem("pos.session", "a".repeat(64));
      }, store.id);
      await page.route("https://neglegere.com/api/pos", async route => {
        const {action} = route.request().postDataJSON();
        let json: unknown;
        if (action === "account") json = { owner: true, stores: [store], members: [], invitations: [] };
        else if (action === "read") json = { role: "owner", version: 1, data: {
          products: [product], productImages: [], categories: [], sales: [], saleItems: [], paymentQrs: [],
        } };
        else throw Error("unexpected write " + action);
        await route.fulfill({ json, headers: { "access-control-allow-origin": "*" } });
      });
    }
    await page.goto("/");
    const button = (name: string) => page.getByRole("button", {name, exact: true});
    await button("商品").click();
    if (!shared) {
      await button("商品を登録").click();
      await page.getByLabel("商品名").fill(product.name);
      await page.getByLabel("価格（円）").fill("100");
      await page.getByLabel("在庫数").fill("4");
      await button("保存する").click();
    }
    const row = page.locator(".product-swipe-content");
    await expect(row).toBeVisible();
    await expect(row).toHaveCSS("-webkit-tap-highlight-color", "rgba(0, 0, 0, 0)");
    const before = await row.evaluate(node => getComputedStyle(node).backgroundColor);
    await row.scrollIntoViewIfNeeded();
    if (browserName === "chromium") {
      // Hold a physical touch across an actual paint. The screenshot can take
      // longer than the intended 500ms long-press shortcut on slow CI, so
      // cancel this press and test a separate, ordinary short tap below.
      const box = (await row.boundingBox())!;
      const x = box.x + box.width * .6, y = box.y + box.height * .5;
      const client = await context.newCDPSession(page);
      await client.send("Input.dispatchTouchEvent", {type:"touchStart",touchPoints:[{x,y}]});
      await expect(row).toHaveAttribute("data-pressed", "");
      await expect(row).toHaveCSS("filter", "none");
      await expect(row).toHaveCSS("scale", "0.95");
      await page.screenshot({path: testInfo.outputPath("row-pressed.png")});
      await client.send("Input.dispatchTouchEvent", {type:"touchCancel",touchPoints:[]});
      await expect(row).not.toHaveAttribute("data-pressed", "");
      await expect(page.getByRole("dialog",{name:product.name+"の操作"})).toBeHidden();
      await client.detach();
      await row.tap();
    } else {
      // WebKit uses its native touchscreen driver (no synthetic PointerEvent).
      await row.tap();
    }
    const press = await page.evaluate(() => (window as unknown as {rowPress: Press}).rowPress);
    expect(press).toMatchObject({ pointer:"touch", pressed:true, filter:"none", scale:"0.95", background:before });
    await expect(page.getByText("商品を編集",{exact:true})).toBeVisible();
    // The shared fixture may refresh and replace the editor during navigation.
    // The native press and edit entry point above are the shared-store scope;
    // the local test and existing swipe suite check return/keyboard behavior.
    if (shared) return;
    await button("戻る").click();
    // The real list is retained while editing; CSS/attribute assertions can
    // pass on its hidden DOM before the return commits. Wait for operability.
    await expect(row).toBeVisible();
    await expect.poll(()=>row.evaluate(el=>!el.closest("[hidden],[inert]"))).toBe(true);
    await expect(row).not.toHaveAttribute("data-pressed", "");
    await expect(row).toHaveCSS("filter","none");
    await row.focus();
    await expect(row).toBeFocused();
    await page.keyboard.press("ArrowLeft");
    await expect(page.locator(".product-swipe-row")).toHaveAttribute("data-open", "");
    await page.keyboard.press("Escape");
    await expect(page.locator(".product-swipe-row")).not.toHaveAttribute("data-open", "");
    await expect(row).toBeFocused();
  });
}
