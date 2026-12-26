import { test, expect } from "@playwright/test";
// WebKit sends requests from a controlling service worker outside page.route.
test.use({ serviceWorkers: "block" });
const cors = (origin: string) => ({
  "Access-Control-Allow-Origin": origin,
  "Access-Control-Allow-Credentials": "true",
});
test("設定からAIヘルプを開き、文字数・根拠・上限と戻るを確認", async ({
  page,
  context,
}) => {
  let count = 0;
  await page.route("https://neglegere.com/api/pos/help", async (route) => {
    const headers = cors(new URL(page.url()).origin);
    const body = route.request().postDataJSON();
    if (body.check) return route.fulfill({ headers, json: {} });
    count++;
    expect(body.version).toMatch(/^[a-f0-9]{64}$/);
    expect(Object.keys(body).sort()).toEqual(
      count === 1
        ? ["id", "question", "version"]
        : ["context", "id", "question", "version"],
    );
    if (count > 1) expect(body.context).toBe("return");
    await route.fulfill(
      count === 1
        ? { headers, json: { answer: "合成回答", article: "return" } }
        : { headers, status: 429, json: { error: "本日の10問に達しました" } },
    );
  });
  await page.goto("/");
  await page.getByRole("button", { name: "設定", exact: true }).click();
  await page.getByRole("link", { name: /AIヘルプ/ }).click();
  const input = page.getByRole("textbox", { name: "質問" }),
    submit = page.getByRole("button", { name: "送信" });
  await input.fill("   ");
  await expect(submit).toBeDisabled();
  await input.fill("🧾".repeat(100));
  await expect(submit).toBeEnabled();
  await input.fill("🧾".repeat(101));
  await expect(submit).toBeDisabled();
  await page.getByText("返品の方法は？").click();
  await submit.click();
  await expect(page.getByText(/手順をすべて見る/)).toHaveAttribute(
    "href",
    "/manual#article=return",
  );
  await input.fill("返品");
  await input.press("Enter");
  await expect(page.getByRole("log").getByRole("alert")).toContainText("10問");
  await context.setOffline(true);
  await expect(page.getByText(/オフラインです/)).toBeVisible();
  await context.setOffline(false);
  await page.getByLabel("「ぽす」へ戻る").click();
  await expect(page.getByRole("heading", { name: "サポート" })).toBeVisible();
});
test("未ログインからもマニュアルへ移動できる", async ({ page }) => {
  await page.route("https://neglegere.com/api/pos/help", (route) =>
    route.fulfill({
      headers: cors(new URL(page.url()).origin),
      status: 401,
      json: {},
    }),
  );
  await page.goto("/help");
  await expect(page.getByText(/Google でログイン/)).toBeVisible();
  await page.getByRole("link", { name: "操作マニュアル" }).click();
  await expect(
    page.getByRole("heading", { name: "操作マニュアル", exact: true }),
  ).toBeVisible();
});
