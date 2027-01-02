import {test,expect} from "@playwright/test";
import {skipOptionalCashOpening} from "./support/cash-opening";
test.use({serviceWorkers:"block",viewport:{width:375,height:667}});
test("税設定なしは自動で非課税にせず、会計ソフト別の案内から手入力できる",async({page},info)=>{
  await page.route("**/*",route=>{
    const u=new URL(route.request().url());
    return ["localhost","127.0.0.1"].includes(u.hostname)?route.continue():route.abort();
  });
  await skipOptionalCashOpening(page);
  await page.goto("/");
  const b=(name:string)=>page.getByRole("button",{name,exact:true});
  await b("商品").click();await b("商品を登録").click();
  await page.getByLabel("商品名",{exact:true}).fill("税設定なし合成商品");
  await page.getByLabel("価格（円）").fill("100");
  await page.getByLabel("税込価格の税率").selectOption("0");
  await page.getByLabel("在庫を管理しない").check();
  await b("保存する").click();
  await expect(page.getByText("税設定なし合成商品",{exact:true})).toBeVisible();
  await b("レジ").click();await b("商品一覧から追加").click();
  await page.getByRole("button",{name:/^税設定なし合成商品 No\./}).click();
  await b("会計へ進む").click();await b("丁度").click();await b("会計を完了").click();
  await expect(page.getByText(/会計完了/)).toBeVisible();
  await b("売上").click();await b("会計ソフト向け仕訳CSV").click();
  const modal=page.getByRole("dialog",{name:"会計ソフト向け仕訳CSV"});
  await modal.getByRole("radio",{name:/freee会計/}).check();
  await modal.getByRole("button",{name:"集計・出力内容を確認"}).click();
  const tax=modal.getByLabel("売上の税区分");
  await expect(tax).toHaveValue("");
  await expect(modal.getByText(/ぽすで税率が未設定です。非課税・対象外とは限りません/)).toBeVisible();
  const link=modal.getByRole("link",{name:"freeeの税区分一覧・選び方を見る"});
  await expect(link).toHaveAttribute("href","https://support.freee.co.jp/hc/ja/articles/202848290");
  await expect(link).toHaveAttribute("rel","noopener noreferrer");
  await expect(modal.getByRole("button",{name:"仕訳CSVを保存"})).toBeDisabled();
  await tax.fill("課税売上10%");
  await expect(modal.getByText(/仕訳プレビュー/)).toBeVisible();
  await modal.getByLabel("科目・税区分・期間を確認しました").check();
  await expect(modal.getByRole("button",{name:"仕訳CSVを保存"})).toBeEnabled();
  for(const width of [320,375,768]){
    await page.setViewportSize({width,height:667});
    await expect(link).toBeVisible();
    expect(await link.evaluate(e=>{const r=e.getBoundingClientRect();return r.left>=0&&r.right<=window.innerWidth+1})).toBe(true);
  }
  await page.setViewportSize({width:375,height:667});
  await link.scrollIntoViewIfNeeded();
  await page.screenshot({path:info.outputPath("tax-category-guidance.png"),animations:"disabled"});
});
