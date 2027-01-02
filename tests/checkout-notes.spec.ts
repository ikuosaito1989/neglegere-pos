import {selectRegisterPickerProduct} from "./support/register-picker";
import { test, expect } from "@playwright/test";
import {skipOptionalCashOpening} from "./support/cash-opening";
test.beforeEach(async({page,context})=>{await skipOptionalCashOpening(page);context.on("page",p=>void skipOptionalCashOpening(p));});
import { readFile } from "node:fs/promises";
import Papa from "papaparse";

test("会計メモ・値引き理由は会計履歴とCSVへ保存、顧客表示には出さない", async ({page})=>{
  // この試験の対象は日本の店舗でのメモ保存。日次帳票とブラウザーの会計日を一致させる。
  await page.clock.setFixedTime(new Date("2026-12-29T12:00:00+09:00"));
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  await page.goto("/");
  await button("商品").click();
  await button("商品を登録").click();
  await page.getByLabel("商品名",{exact:true}).fill("内部メモ試験商品");
  await page.getByLabel("価格（円）").fill("350");
  await button("保存する").click();
  await button("レジ").click();
  await button("商品一覧から追加").click();
  await selectRegisterPickerProduct(page,"内部メモ試験商品");
  await button("会計へ進む").click();
  const methods = page.getByLabel("支払い方法");
  const reverse = button("お客さま向けに反転");
  const memo = page.getByRole("button",{name:/会計メモ・値引き理由/});
  const receipt = page.getByRole("button",{name:/領収書（見本・発行）/});
  async function assertPaymentOrder() {
    const elements=[methods,reverse,memo,receipt,button("会計を完了")];
    // New mobile checkout CTA is anchored to the viewport, so measure the
    // information rows in layout order and the final action for hit testing.
    await expect(methods).toBeVisible();
    const rects=await Promise.all(elements.slice(0,4).map(el=>el.boundingBox()));
    for(let i=1;i<rects.length;i++){
      expect(rects[i]).not.toBeNull();
      expect(rects[i]!.y).toBeGreaterThanOrEqual(rects[i-1]!.y+rects[i-1]!.height);
    }
    const final=elements[4];
    await expect(final).toBeVisible();
    // The detail transition briefly owns the viewport; wait for the
    // actual fixed action to receive hit tests rather than the animation.
    await expect.poll(()=>final.evaluate(el=>{
      const receipt=el.closest(".payment-screen")?.querySelector(".payment-options");
      const ordered=receipt&&Boolean(receipt.compareDocumentPosition(el)&Node.DOCUMENT_POSITION_FOLLOWING);
      const position=getComputedStyle(el).position;
      if(position!=="fixed")return ordered;
      const r=el.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
      return ordered&&Boolean(hit&&el.contains(hit));
    })).toBe(true);
  }
  await assertPaymentOrder();
  await expect(methods.locator("option[value='QR決済']")).toHaveCount(0);
  await methods.selectOption("クレジットカード");
  await assertPaymentOrder();
  await methods.selectOption("現金");
  await page.getByRole("button",{name:/会計メモ・値引き理由/}).click();
  const dialog=page.getByRole("dialog",{name:"会計メモ・値引き理由"});
  await dialog.getByLabel("会計メモ", {exact:true}).fill("🙂".repeat(301));
  await expect(dialog.getByRole("button",{name:"メモを反映"})).toBeDisabled();
  await dialog.getByLabel("会計メモ", {exact:true}).fill("=1+1\n商品についての補足🙂");
  await dialog.getByLabel("値引き理由", {exact:true}).fill("イベント割引");
  await dialog.getByRole("button",{name:"メモを反映"}).click();
  await expect(dialog).not.toBeVisible();
  await button("戻る").click();
  await expect(page.locator(".payment-screen")).toBeHidden();
  await button("会計へ進む").click();
  await page.getByRole("button",{name:/会計メモ・値引き理由/}).click();
  await expect(dialog.getByLabel("会計メモ", {exact:true})).toHaveValue("=1+1\n商品についての補足🙂");
  await expect(dialog.getByLabel("値引き理由", {exact:true})).toHaveValue("イベント割引");
  await dialog.getByRole("button",{name:"会計メモを閉じる"}).click();
  await expect(dialog).toBeHidden();
  await button("お客さま向けに反転").click();
  const customer=page.getByRole("dialog",{name:"お客さま向け会計表示"});
  await expect(customer).not.toContainText("商品についての補足");
  await expect(customer).not.toContainText("イベント割引");
  await customer.getByRole("button",{name:"戻る"}).click();
  await expect(customer).toBeHidden();
  await page.getByLabel("お預かり（円）").fill("350");
  await button("会計を完了").click();
  await expect(page.getByText(/会計完了/)).toBeVisible();
  await button("売上").click();
  await page.locator("summary").filter({hasText:"¥350"}).first().click();
  await expect(page.getByText("イベント割引",{exact:true})).toBeVisible();
  await expect(page.getByText(/商品についての補足🙂/)).toBeVisible();
  await page.getByLabel("帳票",{exact:true}).selectOption("売上明細表");
  const download=page.waitForEvent("download");await button("CSVを保存").click();
  const text=await readFile(await (await download).path(),"utf8");
  const parsed=Papa.parse<Record<string,string>>(text,{header:true,skipEmptyLines:true});
  expect(parsed.data[0]["会計メモ"]).toBe("'=1+1\n商品についての補足🙂");
  expect(parsed.data[0]["値引き理由"]).toBe("イベント割引");
});
