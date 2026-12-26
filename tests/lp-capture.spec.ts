import { expect, test } from "@playwright/test";
import { mkdirSync } from "node:fs";

test.use({ viewport: {width: 390, height: 844}, deviceScaleFactor: 2, colorScheme: "light", reducedMotion: "reduce" });
test("LP用の実画面を架空店舗データで撮影", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "standalone", {value:true}));
  await page.goto("/");
  const button = (name:string) => page.getByRole("button",{name,exact:true});
  await button("商品").click();
  for (const [name, price, emoji, stock] of [["手づくりクッキー","300","🍪","12"],["焼き菓子セット","600","🎁","8"],["ドリップコーヒー","250","☕","15"],["ミニトート","900","👜","5"]]) {
    await button("商品を登録").click();
    await page.getByLabel("商品名").fill(name);
    await page.getByLabel("価格（円）").fill(price);
    await page.getByLabel("在庫数").fill(stock);
    await button("画像を追加").click();
    await button("絵文字を使う").click();
    await button(emoji).click();
    await button("保存する").click();
    await expect(page.getByText(name,{exact:true})).toBeVisible();
  }
  mkdirSync("lp-captures",{recursive:true});
  const take = async (name:string) => {
    await expect(page.locator('.notification-toast')).toHaveCount(0,{timeout:15000});
    await page.evaluate(async()=>{ window.scrollTo(0,0); await document.fonts.ready; await Promise.all(document.querySelector("main")!.getAnimations().map(a=>a.finished)); });
    await page.screenshot({ path: "lp-captures/"+name+".png", animations:"disabled" });
  };
  await take("products");
  await button("レジ").click();
  await button("商品一覧から追加").click();
  await page.getByText("手づくりクッキー",{exact:true}).click();
  await expect(button("QR・バーコードをスキャン")).toBeVisible();
  await take("register");
  await button("バーコード").click();
  await button("変更").click();
  await button("表示対象をすべて選択（4件）").click();
  for(const name of ["手づくりクッキー","焼き菓子セット","ドリップコーヒー","ミニトート"]) await page.getByLabel(name+"の枚数").fill("4");
  await button("完了").click();
  await page.getByText(/プレビューを作成/).click();
  await expect(page.getByRole("heading",{name:"印刷プレビュー"})).toBeVisible();
  await take("print");
  const savePDF=async(name:string)=>{
    const pending=page.waitForEvent("download");
    await button("PDFを保存").click();
    const downloaded=await pending;
    await downloaded.saveAs("lp-captures/"+name+".pdf");
  };
  await savePDF("horizontal");
  await button("戻る").click();
  await page.getByLabel("種類").selectOption("タグ");
  await page.locator('input[name="label-design"][value="ナチュラル"]').check();
  await page.getByText(/プレビューを作成/).click();
  await expect(page.getByRole("heading",{name:"印刷プレビュー"})).toBeVisible();
  await savePDF("vertical");
});
