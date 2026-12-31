import { test, expect } from "@playwright/test";

for (const theme of ["light", "dark"] as const) {
  test(`設定のグループ行は押下中も親カードに沿う（${theme}）`, async ({
    page,
    context,
    browserName,
  }, info) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await page.emulateMedia({ colorScheme: theme });
    await page.addInitScript((theme) => {
      Object.defineProperty(navigator, "standalone", {
        value: true,
        configurable: true,
      });
      localStorage.setItem("pos.theme", theme);
      document.addEventListener(
        "pointerdown",
        (event) => {
          const row = (event.target as Element).closest<HTMLElement>(
            ".settings-rows > .setting-row",
          );
          if (!row || event.pointerType !== "touch") return;
          const style = getComputedStyle(row);
          void style.scale;
          for (const animation of row.getAnimations())
            try {
              animation.finish();
            } catch {
              /* already finished */
            }
          const bounds = row.getBoundingClientRect(),
            parent = row.parentElement!;
          const parentStyle = getComputedStyle(parent);
          (
            window as unknown as { settingsPress: Record<string, unknown> }
          ).settingsPress = {
            pressed: row.hasAttribute("data-pressed"),
            scale: style.scale,
            filter: style.filter,
            background: style.backgroundColor,
            width: bounds.width,
            layoutWidth: row.offsetWidth,
            groupOverflow: parentStyle.overflow,
            groupRadius: parentStyle.borderRadius,
            left: bounds.left,
            parentLeft: parent.getBoundingClientRect().left + parent.clientLeft,
          };
        },
        true,
      );
    }, theme);
    await page.goto("/");
    const b = (name: string) => page.getByRole("button", { name, exact: true });
    await b("設定").click();
    await expect(page.locator(".settings-groups")).toBeVisible();
    const names = ["店舗情報", "店舗に参加する", "アカウント管理", "決済方法"];
    for (const name of names) {
      const row = b(name);
      await row.evaluate((el) =>
        el.scrollIntoView({ block: "center", behavior: "instant" }),
      );
      await expect
        .poll(() =>
          row.evaluate((el) => {
            const r = el.getBoundingClientRect();
            return el.contains(
              document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2),
            );
          }),
        )
        .toBe(true);
      const before = (await row.boundingBox())!;
      if (browserName === "chromium") {
        const client = await context.newCDPSession(page);
        await client.send("Input.dispatchTouchEvent", {
          type: "touchStart",
          touchPoints: [
            { x: before.x + before.width / 2, y: before.y + before.height / 2 },
          ],
        });
        await expect(row).toHaveAttribute("data-pressed", "");
        await expect(row).toHaveCSS("scale", "1");
        await expect(row).toHaveCSS("filter", "none");
        const during = (await row.boundingBox())!;
        expect(during).toEqual(before);
        if (name === "アカウント管理")
          await page.screenshot({
            path: info.outputPath("settings-pressed.png"),
          });
        await client.send("Input.dispatchTouchEvent", {
          type: "touchEnd",
          touchPoints: [],
        });
        await client.detach();
      } else await row.tap();
      const press = await page.evaluate(
        () =>
          (window as unknown as { settingsPress: Record<string, unknown> })
            .settingsPress,
      );
      expect(press).toMatchObject({
        pressed: true,
        scale: "1",
        filter: "none",
        groupOverflow: "hidden",
        groupRadius: "18px",
      });
      expect(Number(press.width)).toBeCloseTo(Number(press.layoutWidth), 0);
      expect(Number(press.left)).toBeCloseTo(Number(press.parentLeft), 1);
      expect(press.background).toBe(
        theme === "light" ? "rgb(240, 231, 216)" : "rgb(70, 56, 45)",
      );
      await expect(b("戻る")).toBeVisible();
      await b("戻る").click();
      await expect(row).toBeVisible();
      await expect(row).not.toHaveAttribute("data-pressed", "");
    }
    const row = b("アカウント管理");
    await row.focus();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Shift+Tab");
    await expect(row).toBeFocused();
    await expect(row).toHaveCSS("outline-style", "solid");
  });
}
