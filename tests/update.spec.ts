import { createServer, request } from "node:http";
import { test, expect } from "@playwright/test";

test("会計中の更新保留と手動更新後の商品保持", async ({
  page,
  baseURL,
  context,
}) => {
  test.skip(!!process.env.POS_URL, "ローカルのService Workerを差し替えて確認");
  let revision = 1;
  const server = createServer((req, res) => {
    const upstream = request(
      new URL(req.url!, baseURL),
      { headers: { "accept-encoding": "identity" } },
      (response) => {
        if (req.url === "/sw.js") {
          res.setHeader("Content-Type", "application/javascript");
          response.pipe(res, { end: false });
          response.on("end", () => res.end("\n// release " + revision));
        } else {
          res.writeHead(response.statusCode!, response.headers);
          response.pipe(res);
        }
      },
    );
    upstream.on("error", () => res.destroy());
    upstream.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw Error("ポート取得失敗");
    await page.goto("http://127.0.0.1:" + address.port);
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    await button("商品").click();
    await button("商品を登録").click();
    await page.getByLabel("商品名").fill("りんご");
    await page.getByLabel("価格（円）").fill("180");
    await button("保存する").click();
    await button("レジ").click();
    await button("商品一覧から追加").click();
    await page.getByText("りんご", { exact: true }).click();
    await button("設定").click();
    await context.setOffline(true);
    await button("アップデートを確認").click();
    await expect(page.getByText(/オフラインです/)).toBeVisible();
    await context.setOffline(false);
    await expect(page.getByText("最新バージョンです")).toBeVisible();
    revision++;
    await button("アップデートを確認").click();
    await expect(page.getByText("会計終了後に更新できます")).toBeVisible({
      timeout: 15000,
    });
    await expect(button("今すぐ更新")).toHaveCount(0);
    await button("レジ").click();
    const confirmation = page.getByRole("dialog", { name: "確認" });
    await button("クリア").click();
    await confirmation.getByRole("button", { name: "続ける" }).click();
    await button("あとで").click();
    await button("設定").click();
    await button("今すぐ更新").click();
    await Promise.all([page.waitForNavigation(), confirmation.getByRole("button", { name: "続ける" }).click()]);
    await button("商品").click();
    await expect(page.getByText("りんご")).toBeVisible();
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
