import {selectRegisterPickerProduct} from "./support/register-picker";
import {test,expect} from "@playwright/test";

test("数量を直接入力し、在庫・キャンセル・再起動を確認して次の会計へ",async({page,context},info)=>{
  const b=(name:string)=>page.getByRole("button",{name,exact:true});
  await page.setViewportSize({width:375,height:667});
  await page.goto("/");
  await page.evaluate(()=>navigator.serviceWorker.ready.then(()=>undefined));
  await context.setOffline(true);
  await b("商品").click();await b("商品を登録").click();
  await page.getByLabel("商品名",{exact:true}).fill("数量確認商品");
  await page.getByLabel("価格（円）").fill("300");await page.getByLabel("在庫数",{exact:true}).fill("30");
  await b("保存する").click();
  await b("レジ").click();await b("商品一覧から追加").click();await selectRegisterPickerProduct(page,"数量確認商品");
  const row=page.locator(".cart .line").filter({hasText:"数量確認商品"});
  const open=row.getByRole("button",{name:"数量確認商品の数量を変更"});
  await row.getByRole("button",{name:"増やす",exact:true}).click();
  await expect(open).toHaveText("2");
  await open.click();
  const dialog=page.getByRole("dialog",{name:"数量を変更"});
  const qty=dialog.getByLabel("数量（点）");
  const apply=dialog.getByRole("button",{name:"反映する"});
  await qty.fill("0");await expect(apply).toBeDisabled();
  await qty.fill("31");await expect(apply).toBeDisabled();
  await qty.fill("");await expect(apply).toBeDisabled();
  await qty.fill("１２");await expect(apply).toBeEnabled();
  await expect(dialog).toContainText("¥3,600");
  await page.screenshot({path:info.outputPath("quantity-375.png"),animations:"disabled"});
  await dialog.getByRole("button",{name:"キャンセル",exact:true}).click();
  await expect(dialog).toBeHidden();
  await expect(open).toHaveText("2");
  await open.click();await qty.fill("12");await apply.click();
  await expect(open).toHaveText("12");
  await expect(page.getByLabel("合計金額（円）")).toHaveValue("3600");
  await page.reload();await b("レジ").click();
  await expect(open).toHaveText("12");
  for(const [width,height] of [[320,568],[375,667],[390,844],[844,390]]){
    await page.setViewportSize({width,height});
    await expect.poll(()=>row.evaluate(el=>{
      const boxes=Array.from(el.querySelectorAll(".cart-quantity-stepper > button,.cart-line-remove"),b=>b.getBoundingClientRect());
      return boxes.length===4&&boxes.every(b=>b.width>=43&&b.height>=43)&&boxes[3].left-boxes[2].right>=8;
    })).toBe(true);
  }
  await page.setViewportSize({width:375,height:667});
  await b("会計へ進む").click();
  const reminder=page.getByRole("dialog",{name:"本日の営業開始"});
  await expect(reminder).toBeVisible();
  await reminder.getByRole("button",{name:"今回は使わない"}).click();
  await b("丁度").click();await b("会計を完了").click();
  const completion=page.locator(".checkout-next-sale");
  await expect(completion).toContainText("会計完了");await expect(completion).toContainText("¥3,600");
  await expect(page.locator(".scanner.active")).toHaveCount(0);
  await page.screenshot({path:info.outputPath("next-checkout.png"),animations:"disabled"});
  await b("次の会計へ").click();
  await expect(completion).toHaveCount(0);
  await expect(page.locator(".scanner.active")).toHaveCount(0);
  await b("商品").click();await page.getByText("数量確認商品",{exact:true}).click();
  await expect(page.getByLabel("在庫数",{exact:true})).toHaveValue("18");
  await b("売上").click();
  await b("帳票を出力する").click();
  await expect(page.getByRole("heading",{name:"帳票出力"})).toBeInViewport();
  await page.screenshot({path:info.outputPath("sales-export.png"),animations:"disabled"});
  await expect(b("CSVを保存")).toBeVisible();
  await expect(b("PDFを保存")).toBeVisible();
  await expect(b("会計ソフト向け仕訳CSV")).toBeVisible();
});

test("未登録行の数量直接入力は同じ会計だけ更新する",async({page})=>{
  const b=(name:string)=>page.getByRole("button",{name,exact:true});
  await page.goto("/");await b("レジ").click();
  await b("未登録商品を追加").click();
  const adHoc=page.getByRole("dialog",{name:"未登録商品を追加"});
  await adHoc.getByLabel("商品名").fill("臨時商品");
  await adHoc.getByLabel("単価（円）").fill("50");
  await adHoc.getByRole("button",{name:"カートに追加"}).click();
  const open=page.getByRole("button",{name:"臨時商品の数量を変更"});
  await open.click();
  const quantity=page.getByRole("dialog",{name:"数量を変更"});
  await quantity.getByLabel("数量（点）").fill("100000000");
  await expect(quantity.getByRole("button",{name:"反映する"})).toBeDisabled();
  await quantity.getByLabel("数量（点）").fill("20");
  await quantity.getByRole("button",{name:"反映する"}).click();
  await expect(open).toHaveText("20");
  await expect(page.getByLabel("合計金額（円）")).toHaveValue("1000");
});


test("編集中に在庫が減っても最新在庫と照合して数量・金額を維持する",async({page})=>{
  const b=(name:string)=>page.getByRole("button",{name,exact:true});
  await page.goto("/");await b("商品").click();await b("商品を登録").click();
  await page.getByLabel("商品名",{exact:true}).fill("在庫競合商品");
  await page.getByLabel("価格（円）").fill("300");await page.getByLabel("在庫数",{exact:true}).fill("30");
  await b("保存する").click();await b("レジ").click();await b("商品一覧から追加").click();
  await selectRegisterPickerProduct(page,"在庫競合商品");
  const count=page.getByRole("button",{name:"在庫競合商品の数量を変更"});
  await count.click();
  const modal=page.getByRole("dialog",{name:"数量を変更"});
  await modal.getByLabel("数量（点）").fill("12");
  await page.evaluate(()=>new Promise<void>((resolve,reject)=>{
    const req=indexedDB.open("neglegere-pos");req.onerror=()=>reject(req.error);
    req.onsuccess=()=>{const db=req.result,tx=db.transaction("products","readwrite"),store=tx.objectStore("products"),cur=store.openCursor();
      cur.onsuccess=()=>{const row=cur.result;if(!row)return;if(row.value.name==="在庫競合商品")row.update({...row.value,stock:3,updatedAt:Date.now()});else row.continue();};
      tx.oncomplete=()=>{db.close();resolve();};tx.onabort=()=>{db.close();reject(tx.error);};
    };
  }));
  await modal.getByRole("button",{name:"反映する"}).click();
  await expect(modal.getByRole("alert")).toContainText("在庫が不足しています");
  await expect(count).toHaveText("1");
  await modal.getByLabel("数量（点）").fill("3");
  await modal.getByRole("button",{name:"反映する"}).click();
  await expect(count).toHaveText("3");
  await expect(page.getByLabel("合計金額（円）")).toHaveValue("900");
});
