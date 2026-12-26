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
        : ["context", "history", "id", "question", "version"],
    );
    if (count > 1) {
      expect(body.context).toBe("return");
      expect(body.history).toEqual(["返品の方法は？"]);
    }
    await route.fulfill(
      count === 1
        ? { headers, json: { answer: "合成回答", article: "return" } }
        : { headers, status: 429, json: { error: "本日の10問に達しました" } },
    );
  });
  await page.goto("/");
  await page.getByRole("button", { name: "設定", exact: true }).click();
  await expect(page.getByRole("link", {name:"利用規約"})).toHaveAttribute("href", "https://neglegere.com/terms#pos");
  await expect(page.getByRole("link", {name:"プライバシーポリシー"})).toHaveAttribute("href", "https://neglegere.com/privacy#pos");
  await page.getByRole("link", { name: /AIヘルプ/ }).click();
  const input = page.getByRole("textbox", { name: "質問" }),
    submit = page.getByRole("button", { name: "送信" });
  await expect(page.getByRole("link", {name:"送信内容の詳細"})).toHaveAttribute("href", "https://neglegere.com/privacy#pos");
  await input.fill("   ");
  await expect(submit).toBeDisabled();
  await input.fill("🧾".repeat(100));
  await expect(submit).toBeEnabled();
  await input.fill("🧾".repeat(101));
  await expect(submit).toBeDisabled();
  await page.getByText("返品の方法は？").click();
  await submit.click();
  await expect(page.getByText(/関連するマニュアル/)).toHaveAttribute(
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

test("送信直後に入力欄を空にし、回答待ちを3点で表示する", async ({ page }) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let count = 0;
  await page.route("https://neglegere.com/api/pos/help", async (route) => {
    const headers = cors(new URL(page.url()).origin);
    const body = route.request().postDataJSON();
    if (body.check) return route.fulfill({ headers, json: {} });
    count++;
    if (count === 1) {
      await gate;
      await route.fulfill({
        headers,
        json: { answer: "最初の回答", article: "return" },
      });
    } else {
      expect(body.context).toBe("return");
      expect(body.history).toEqual(["返品方法"]);
      await route.fulfill({
        headers,
        status: 429,
        json: { error: "本日の10問に達しました" },
      });
    }
  });
  await page.goto("/help");
  const input = page.getByRole("textbox", { name: "質問" });
  await input.fill("返品方法");
  await page.getByRole("button", { name: "送信" }).click();
  const typing = page.getByRole("status", { name: "AIが回答を入力中" });
  await expect(input).toHaveValue("");
  await expect(page.locator(".mine")).toHaveText("返品方法");
  await expect(typing).toBeVisible();
  await expect(typing.locator("span")).toHaveCount(3);
  await input.fill("次の質問");
  await expect(page.getByRole("button", { name: "送信" })).toBeDisabled();
  release();
  await expect(page.getByText("最初の回答")).toBeVisible();
  await expect(typing).toHaveCount(0);
  await expect(input).toHaveValue("次の質問");
  await input.press("Enter");
  await expect(page.getByRole("log").getByRole("alert")).toContainText("10問");
  await expect(input).toHaveValue("");
  await expect(page.locator(".mine")).toHaveCount(2);
  await expect(page.locator(".mine").last()).toHaveText("次の質問");
  await expect(typing).toHaveCount(0);
  await page.getByRole("button", { name: "質問を入力欄に戻す" }).click();
  await expect(input).toHaveValue("次の質問");
});
