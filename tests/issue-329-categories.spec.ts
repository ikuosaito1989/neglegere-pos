import { test, expect } from "@playwright/test";

const names = ["食品","飲料","衣類","アクセサリー","雑貨","本・CD","おもちゃ","ハンドメイド","美容・コスメ","スポーツ・アウトドア","花・植物","バッグ・財布","キャラクターグッズ","家電・電子機器","家具・インテリア","文房具"];

test("カテゴリー候補16種類を初めから表示し、小画面で選択・編集・保存できる", async ({ page }, info) => {
  await page.goto("/");
  const b = (name: string) => page.getByRole("button", { name, exact: true });
  await b("商品").click();
  await b("商品を登録").click();
  await page.getByLabel("商品名", { exact: true }).fill("合成商品");
  await page.getByLabel("価格（円）").fill("100");
  await page.getByLabel("カテゴリー", { exact: true }).selectOption("new");
  const grid = page.locator(".category-example-grid");
  const candidates = grid.getByRole("button");
  await expect(candidates).toHaveCount(16);
  await expect(grid.locator(".category-example-text strong")).toHaveText(names);
  await expect(b("ほかの候補を見る")).toHaveCount(0);
  const name = page.getByLabel(/新しいカテゴリー名/);
  const choice = grid.getByRole("button", { name: /花・植物/ });
  for (const [width,height] of [[320,568],[375,667],[390,844],[844,390],[1280,800]]) {
    await page.setViewportSize({width,height});
    await choice.evaluate(el => el.scrollIntoView({block:"center"}));
    await expect.poll(() => choice.evaluate(el => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return Boolean(hit && el.contains(hit)) && r.width >= 44 && r.height >= 44 && r.left >= 0 && r.right <= innerWidth;
    })).toBe(true);
    await choice.click();
    await expect(name).toHaveValue("花・植物");
    await expect(choice).toHaveAttribute("aria-pressed", "true");
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  await page.setViewportSize({width:375,height:667});
  await choice.evaluate(el => el.scrollIntoView({block:"center"}));
  await page.screenshot({path:info.outputPath("category-all.png"),animations:"disabled"});
  await name.fill("花・観葉植物");
  await expect(choice).toHaveAttribute("aria-pressed", "false");
  await b("保存する").click();
  await expect(page.getByText("合成商品", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: /合成商品/ }).click();
  await expect(page.getByLabel("カテゴリー", { exact: true })).toHaveValue("category:花・観葉植物");
});

test("登録済みのカテゴリー候補を正規化して除外し、候補がないときは自由入力だけ表示する", async ({ page }) => {
  await page.goto("/");
  const b = (name: string) => page.getByRole("button", { name, exact: true });
  await b("商品").click();
  await expect(b("商品を登録")).toBeVisible();
  await page.evaluate(async rows => {
    await new Promise<void>((resolve,reject) => {
      const request = indexedDB.open("neglegere-pos");
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const database = request.result, tx = database.transaction("categories", "readwrite");
        tx.oncomplete = () => {database.close(); resolve();};
        tx.onerror = () => {database.close(); reject(tx.error);};
        rows.forEach(name => tx.objectStore("categories").add({
          id:crypto.randomUUID(),name,createdAt:1,updatedAt:1
        }));
      };
    });
  }, names.slice(0,-1).map(name => name === "本・CD" ? "本・ＣＤ" : name));
  await page.reload();
  await b("商品").click();
  await b("商品を登録").click();
  const category = page.getByLabel("カテゴリー", { exact: true });
  await expect(category.locator("option")).toHaveCount(17);
  await category.selectOption("new");
  const grid = page.locator(".category-example-grid");
  await expect(grid.getByRole("button")).toHaveCount(1);
  await expect(grid.locator(".category-example-text strong")).toHaveText(["文房具"]);
  await grid.getByRole("button").click();
  await page.getByLabel("商品名",{exact:true}).fill("合成花");
  await page.getByLabel("価格（円）").fill("100");
  await b("保存する").click();
  await expect(page.getByText("合成花",{exact:true})).toBeVisible();
  await b("商品を登録").click();
  await category.selectOption("new");
  await expect(grid).toHaveCount(0);
  await expect(page.getByRole("heading",{name:"カテゴリーの候補"})).toHaveCount(0);
  await expect(page.getByText("候補を選ぶか、好きな名前に変更できます。")).toHaveCount(0);
  await page.getByLabel(/新しいカテゴリー名/).fill("独自カテゴリー");
  await page.getByLabel("商品名",{exact:true}).fill("合成別商品");
  await page.getByLabel("価格（円）").fill("200");
  await b("保存する").click();
  await expect(page.getByText("合成別商品",{exact:true})).toBeVisible();
});
