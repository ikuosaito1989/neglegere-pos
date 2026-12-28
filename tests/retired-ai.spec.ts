import { test, expect } from "@playwright/test";
test.use({ serviceWorkers: "block" });

test("旧端末内AIを廃止してモデルだけを整理し、クラウドAIと他の端末データを維持する", async ({ page }) => {
  const legacy = [
    "pos-local-ai-qwen35-08b-9a4c21d8f724176b0a7edaaed36303044451886e",
    "pos-local-ai-lfm25-350m-657e078c94084481950a2d555a941481f715536b",
    "pos-local-ai-qwen35-08b-gguf-c780444ba27c6b3f71a6353e1f504639e0c7ea5d",
    "pos-local-ai-qwen3-06b-gguf-806a22a434e7998d9a23f2b219608f537fac4ea4",
  ];
  await page.route("https://neglegere.com/api/pos/help", async (route) => {
    const headers = { "Access-Control-Allow-Origin": new URL(page.url()).origin,
      "Access-Control-Allow-Credentials": "true" };
    const body = route.request().postDataJSON();
    if (body.check) return route.fulfill({ headers, json: { limit: 10, remaining: 10 } });
    expect(body.question).toBe("商品登録の方法は？");
    return route.fulfill({ headers, json: { answer: "合成回答", article: "new-product" } });
  });
  // Seed old model and unrelated files before loading the new app.
  await page.route("**/retired-ai-test-seed", (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Seed</title>" }));
  await page.goto("/retired-ai-test-seed");
  await page.evaluate(async (names) => {
    localStorage.setItem("pos.localAi.mode", "local");
    localStorage.setItem("pos.localAi.ready", "old:wasm");
    localStorage.setItem("test-business-marker", "preserve");
    const root = await navigator.storage.getDirectory();
    for (const name of [...names, "test-business-cache"]) {
      const cache = await caches.open(name);
      await cache.put("/test-retired-ai-file", new Response("keep or remove"));
      const dir = await root.getDirectoryHandle(name, { create: true });
      await dir.getFileHandle("marker", { create: true });
    }
  }, legacy);
  await page.goto("/");
  await expect.poll(async () => page.evaluate(async (names) => {
    const root = await navigator.storage.getDirectory();
    const keys = await caches.keys();
    const removed = await Promise.all(names.map((name) =>
      root.getDirectoryHandle(name).then(() => false, () => true)));
    return removed.every(Boolean) && !names.some((name) => keys.includes(name))
      && localStorage.getItem("pos.localAi.mode") === null
      && localStorage.getItem("pos.localAi.ready") === null;
  }, legacy)).toBe(true);
  expect(await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle("test-business-cache");
    await dir.getFileHandle("marker");
    return (await caches.keys()).includes("test-business-cache")
      && localStorage.getItem("test-business-marker") === "preserve";
  })).toBe(true);
  await page.getByRole("button", { name: "設定", exact: true }).click();
  await expect(page.getByText("AIチャットの利用モード")).toHaveCount(0);
  await page.getByRole("link", { name: /AIチャット/ }).click();
  await expect(page.getByText("本日残り10問 / 10問")).toBeVisible();
  await page.getByRole("textbox", { name: "質問" }).fill("商品登録の方法は？");
  await page.getByRole("button", { name: "送信" }).click();
  await expect(page.getByText("合成回答")).toBeVisible();
});
